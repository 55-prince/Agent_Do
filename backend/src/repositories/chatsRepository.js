// Derive a concise readable conversation title from the first prompt.
function summarizeChatTitle(content, fallback = 'New conversation') {
  const normalized = String(content ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return fallback;
  const capitalized = /^[a-z]/.test(normalized)
    ? normalized[0].toUpperCase() + normalized.slice(1)
    : normalized;
  if (capitalized.length <= 52) return capitalized;
  const slice = capitalized.slice(0, 52);
  const lastSpace = slice.lastIndexOf(' ');
  const cutoff = lastSpace >= 24 ? slice.slice(0, lastSpace) : slice;
  return `${cutoff.trimEnd()}…`;
}

// Resolve a non-generic title even for older chats whose title defaulted to agent name.
function resolvedChatTitle(row) {
  if (!row) return null;
  const generic = !row.title || row.title === row.agentName || row.title === 'New conversation';
  const title = generic && row.firstPrompt
    ? summarizeChatTitle(row.firstPrompt, row.title)
    : row.title;
  const { firstPrompt: _ignored, ...rest } = row;
  return { ...rest, title };
}

// List conversations owned by one workspace.
export async function listChats(db, workspaceId) {
  const result = await db.query(
    `SELECT c.id, c.agent_id AS "agentId", c.title, c.created_at AS "createdAt",
            a.name AS "agentName", first_user.content AS "firstPrompt"
     FROM agentdo.chats c JOIN agentdo.agents a
       ON a.workspace_id = c.workspace_id AND a.id = c.agent_id
     LEFT JOIN LATERAL (
       SELECT m.content
       FROM agentdo.messages m
       WHERE m.workspace_id = c.workspace_id AND m.chat_id = c.id
         AND m.role = 'user' AND m.purged_at IS NULL
       ORDER BY m.sequence ASC LIMIT 1
     ) first_user ON true
     WHERE c.workspace_id = $1 ORDER BY c.created_at DESC, c.id DESC`,
    [workspaceId],
  );
  return result.rows.map(resolvedChatTitle);
}

// Create a conversation only for an agent in the same workspace.
export async function createChat(db, workspaceId, agentId) {
  const result = await db.query(
    `WITH inserted AS (
       INSERT INTO agentdo.chats (workspace_id, agent_id, title)
       SELECT workspace_id, id, 'New conversation' FROM agentdo.agents
       WHERE workspace_id = $1 AND id = $2
       RETURNING id, workspace_id, agent_id, title, created_at
     )
     SELECT i.id, i.agent_id AS "agentId", i.title,
            i.created_at AS "createdAt", a.name AS "agentName"
     FROM inserted i
     JOIN agentdo.agents a
       ON a.workspace_id = i.workspace_id AND a.id = i.agent_id`,
    [workspaceId, agentId],
  );
  return result.rows[0] ?? null;
}

// Load a chat and its current agent instructions without crossing workspaces.
export async function findChat(db, workspaceId, chatId) {
  const result = await db.query(
    `SELECT c.id, c.agent_id AS "agentId", c.title, c.created_at AS "createdAt",
            a.name AS "agentName", a.instructions, first_user.content AS "firstPrompt"
     FROM agentdo.chats c JOIN agentdo.agents a
       ON a.workspace_id = c.workspace_id AND a.id = c.agent_id
     LEFT JOIN LATERAL (
       SELECT m.content
       FROM agentdo.messages m
       WHERE m.workspace_id = c.workspace_id AND m.chat_id = c.id
         AND m.role = 'user' AND m.purged_at IS NULL
       ORDER BY m.sequence ASC LIMIT 1
     ) first_user ON true
     WHERE c.workspace_id = $1 AND c.id = $2`,
    [workspaceId, chatId],
  );
  return resolvedChatTitle(result.rows[0] ?? null);
}

// Rename one conversation owned by the verified workspace.
export async function renameChat(db, workspaceId, chatId, title) {
  const result = await db.query(
    `UPDATE agentdo.chats SET title = $3
     WHERE workspace_id = $1 AND id = $2
     RETURNING id`,
    [workspaceId, chatId, title],
  );
  if (!result.rowCount) return null;
  return findChat(db, workspaceId, chatId);
}

// Delete one conversation and its cascaded history after clearing prerequisite links.
export async function deleteChat(db, workspaceId, chatId) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE agentdo.actions SET prerequisite_id = NULL
       WHERE workspace_id = $1 AND chat_id = $2 AND prerequisite_id IS NOT NULL`,
      [workspaceId, chatId],
    );
    const result = await client.query(
      `DELETE FROM agentdo.chats
       WHERE workspace_id = $1 AND id = $2
       RETURNING id`,
      [workspaceId, chatId],
    );
    await client.query('COMMIT');
    return result.rowCount === 1;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Return the complete visible transcript in sequence order.
export async function listMessages(db, workspaceId, chatId) {
  const result = await db.query(
    `SELECT id, run_id AS "runId", sequence, role, content, citations, created_at AS "createdAt"
     FROM agentdo.messages WHERE workspace_id = $1 AND chat_id = $2
       AND purged_at IS NULL ORDER BY sequence`,
    [workspaceId, chatId],
  );
  return result.rows;
}

// Reserve one run and its usage in one transaction before contacting an AI provider.
export async function beginChatRun(db, { workspaceId, chatId, requestId, content, mode, sessionId,
  dataClass = 'private' }) {
  const client = await db.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const chat = await client.query(
      `SELECT id, next_sequence FROM agentdo.chats
       WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspaceId, chatId],
    );
    if (!chat.rowCount) return { status: 'missing' };

    const prior = await client.query(
      `SELECT state FROM agentdo.chat_runs
       WHERE workspace_id = $1 AND chat_id = $2 AND client_request_id = $3`,
      [workspaceId, chatId, requestId],
    );
    if (prior.rowCount) return { status: 'duplicate', state: prior.rows[0].state };
    await client.query(
      `UPDATE agentdo.chat_runs SET state = 'failed', error = 'Generation interrupted.'
       WHERE workspace_id = $1 AND chat_id = $2 AND state = 'running'
         AND lease_until < now()`,
      [workspaceId, chatId],
    );

    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    const minute = new Date(Math.floor(Date.now() / 60000) * 60000);
    const subject = mode === 'demo' ? `demo:${sessionId}` : `live:${workspaceId}`;
    const limits = mode === 'demo'
      ? [Number(process.env.DEMO_CHAT_DAILY_LIMIT ?? 25),
        Number(process.env.DEMO_REQUESTS_PER_MINUTE ?? 5)]
      : [Number(process.env.LIVE_CHAT_DAILY_LIMIT ?? 50),
        Number(process.env.LIVE_REQUESTS_PER_MINUTE ?? 10)];
    const entries = [
      [subject, 'chat_daily', day, limits[0]],
      [subject, 'chat_minute', minute, limits[1]],
      ['application', 'ai_daily', day, Number(process.env.AI_GLOBAL_DAILY_REQUEST_LIMIT ?? 1000)],
    ];
    for (const [owner, metric, window, limit] of entries) {
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid chat limit.');
      const reserved = await client.query(
        `INSERT INTO agentdo.usage_buckets (subject, metric, window_start, consumed)
         VALUES ($1, $2, $3, 1)
         ON CONFLICT (subject, metric, window_start)
         DO UPDATE SET consumed = agentdo.usage_buckets.consumed + 1
         WHERE agentdo.usage_buckets.consumed < $4 RETURNING consumed`,
        [owner, metric, window, limit],
      );
      if (!reserved.rowCount) return { status: 'limited' };
    }

    const run = await client.query(
      `INSERT INTO agentdo.chat_runs
         (workspace_id, chat_id, client_request_id, state, lease_until)
       VALUES ($1, $2, $3, 'running', now() + interval '90 seconds') RETURNING id`,
      [workspaceId, chatId, requestId],
    );
    await client.query(
      `INSERT INTO agentdo.messages
         (workspace_id, chat_id, run_id, sequence, role, content, data_class)
       VALUES ($1, $2, $3, $4, 'user', $5, $6)`,
      [workspaceId, chatId, run.rows[0].id, chat.rows[0].next_sequence,
        content, dataClass],
    );
    await client.query(
      `UPDATE agentdo.chats
       SET next_sequence = next_sequence + 1,
           title = CASE WHEN next_sequence = 1 THEN $3 ELSE title END
       WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, chatId, summarizeChatTitle(content)],
    );
    await client.query('COMMIT');
    committed = true;
    return { status: 'started', runId: run.rows[0].id };
  } catch (error) {
    if (error.code === '23505') return { status: 'busy' };
    throw error;
  } finally {
    // A returned early result or failed constraint must not retain reservations.
    try {
      if (!committed) await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  }
}

// Read at most ten recent turns for the current generation.
export async function recentMessages(db, workspaceId, chatId) {
  const result = await db.query(
    `SELECT sequence, role, content, sources, data_class AS "dataClass" FROM (
       SELECT m.sequence, m.role, m.content, m.sources, m.data_class FROM agentdo.messages m
       JOIN agentdo.chats c ON c.workspace_id = m.workspace_id AND c.id = m.chat_id
       WHERE m.workspace_id = $1 AND m.chat_id = $2 AND m.purged_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(m.sources) source
           WHERE source->>'type' = 'document' AND NOT EXISTS (
             SELECT 1 FROM agentdo.agent_documents ad
             JOIN agentdo.documents d ON d.workspace_id = ad.workspace_id
               AND d.id = ad.document_id AND d.status IN ('completed', 'partial')
             JOIN agentdo.agents a ON a.workspace_id = ad.workspace_id
               AND a.id = ad.agent_id AND a.document_search
             WHERE ad.workspace_id = m.workspace_id AND ad.agent_id = c.agent_id
               AND ad.document_id::text = source->>'documentId'
           )
         )
       ORDER BY m.sequence DESC LIMIT 100
     ) recent ORDER BY sequence`,
    [workspaceId, chatId],
  );
  return result.rows;
}

// Save a completed response only while this run still owns the active state.
export async function completeChatRun(db, workspaceId, chatId, runId, content,
  citations = [], sources = [], dataClass = 'private') {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const chat = await client.query(
      `SELECT next_sequence FROM agentdo.chats
       WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspaceId, chatId],
    );
    const run = await client.query(
      `UPDATE agentdo.chat_runs SET state = 'completed'
       WHERE workspace_id = $1 AND chat_id = $2 AND id = $3 AND state = 'running'
       RETURNING id`,
      [workspaceId, chatId, runId],
    );
    if (!chat.rowCount || !run.rowCount) throw new Error('Chat run is no longer active.');
    await client.query(
      `INSERT INTO agentdo.messages
         (workspace_id, chat_id, run_id, sequence, role, content, citations, sources, data_class)
       VALUES ($1, $2, $3, $4, 'assistant', $5, $6, $7, $8)`,
      [workspaceId, chatId, runId, chat.rows[0].next_sequence, content,
        JSON.stringify(citations), JSON.stringify(sources), dataClass],
    );
    await client.query(
      `UPDATE agentdo.chats
       SET next_sequence = next_sequence + 1,
           title = CASE WHEN next_sequence = 1 THEN $3 ELSE title END
       WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, chatId, summarizeChatTitle(content)],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Mark an interrupted generation failed with a sanitized non-PII diagnostic reason.
export async function failChatRun(db, workspaceId, runId, reason = 'Generation interrupted.') {
  const safeReason = String(reason || 'Generation interrupted.').trim().slice(0, 300) ||
    'Generation interrupted.';
  await db.query(
    `UPDATE agentdo.chat_runs SET state = 'failed', error = $3
     WHERE workspace_id = $1 AND id = $2 AND state = 'running'`,
    [workspaceId, runId, safeReason],
  );
}
