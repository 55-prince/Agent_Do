// Load a rolling summary with the workspace's current permission version.
export async function getSummary(db, workspaceId, chatId) {
  const result = await db.query(
    `SELECT s.content, s.through_sequence AS "throughSequence", s.sources,
            s.data_class AS "dataClass", s.policy_version AS "policyVersion",
            w.policy_version AS "currentPolicyVersion"
     FROM agentdo.chat_summaries s
     JOIN agentdo.workspaces w ON w.id = s.workspace_id
     WHERE s.workspace_id = $1 AND s.chat_id = $2`,
    [workspaceId, chatId],
  );
  return result.rows[0] ?? null;
}

// Read older turns that have not yet been included in a rolling summary.
export async function getOlderTurns(db, workspaceId, chatId, after, before) {
  const result = await db.query(
    `SELECT sequence, role, content, sources, data_class AS "dataClass"
     FROM agentdo.messages
     WHERE workspace_id = $1 AND chat_id = $2 AND purged_at IS NULL
       AND sequence > $3 AND sequence < $4
     ORDER BY sequence LIMIT 30`,
    [workspaceId, chatId, after, before],
  );
  return result.rows;
}

// Save a shorter summary only when it advances the conversation window.
export async function saveSummary(db, workspaceId, chatId, summary) {
  await db.query(
    `INSERT INTO agentdo.chat_summaries
       (workspace_id, chat_id, content, through_sequence, sources, data_class, policy_version)
     SELECT $1, $2, $3, $4, $5, $6, policy_version
     FROM agentdo.workspaces WHERE id = $1
     ON CONFLICT (workspace_id, chat_id) DO UPDATE
     SET content = EXCLUDED.content, through_sequence = EXCLUDED.through_sequence,
         sources = EXCLUDED.sources, data_class = EXCLUDED.data_class,
         policy_version = EXCLUDED.policy_version, updated_at = now()
     WHERE agentdo.chat_summaries.through_sequence < EXCLUDED.through_sequence
        OR agentdo.chat_summaries.policy_version <> EXCLUDED.policy_version`,
    [workspaceId, chatId, summary.content, summary.throughSequence,
      JSON.stringify(summary.sources), summary.dataClass],
  );
}

// Check one source against the agent's current document or Google grant.
export async function sourceAllowed(db, workspaceId, agentId, source) {
  if (source.type === 'document') {
    const result = await db.query(
      `SELECT 1 FROM agentdo.agent_documents ad
       JOIN agentdo.documents d ON d.workspace_id = ad.workspace_id
         AND d.id = ad.document_id AND d.status IN ('completed', 'partial')
       JOIN agentdo.agents a ON a.workspace_id = ad.workspace_id
         AND a.id = ad.agent_id AND a.document_search
       WHERE ad.workspace_id = $1 AND ad.agent_id = $2
         AND ad.document_id = $3::uuid`,
      [workspaceId, agentId, source.documentId],
    );
    return result.rowCount > 0;
  }
  if (source.type === 'gmail' || source.type === 'calendar') {
    if (!['read', 'write'].includes(source.permission) ||
        !Number.isInteger(source.grantVersion)) return false;
    const result = await db.query(
      `SELECT 1 FROM agentdo.google_connections g
       JOIN agentdo.agents a ON a.workspace_id = g.workspace_id AND a.id = $2
       WHERE g.workspace_id = $1 AND g.service = $3 AND g.mode = 'live'
         AND g.status = 'connected' AND g.processing_consent_at IS NOT NULL
         AND g.grant_version = $4
         AND CASE
           WHEN $3 = 'gmail' AND $5 = 'read' THEN a.gmail_read
           WHEN $3 = 'gmail' AND $5 = 'write' THEN a.gmail_send
           WHEN $3 = 'calendar' AND $5 = 'read' THEN a.calendar_read
           ELSE a.calendar_create END`,
      [workspaceId, agentId, source.type, source.grantVersion, source.permission],
    );
    return result.rowCount > 0;
  }
  return source.type === 'demo';
}
