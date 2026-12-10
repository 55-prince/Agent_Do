import { createHash, randomBytes, randomUUID } from 'node:crypto';

const requiredScopes = {
  gmail: 'https://www.googleapis.com/auth/gmail.send',
  calendar: 'https://www.googleapis.com/auth/calendar.events',
};

// Hash JSON consistently even after PostgreSQL reorders JSONB keys.
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) =>
      `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// Bind the action type, payload and dependent draft to one immutable proposal.
export function actionPayloadHash(type, payload, followUp = null) {
  return createHash('sha256')
    .update(stableJson({ type, payload, followUp })).digest('hex');
}

// Format the booked time in its approved time zone for a confirmation draft.
export function confirmationPayload(action) {
  const meeting = action.payload;
  const format = new Intl.DateTimeFormat('en', {
    timeZone: meeting.timeZone, dateStyle: 'full', timeStyle: 'short',
  });
  return {
    to: action.follow_up.to,
    subject: action.follow_up.subject,
    body: `Your meeting "${meeting.title}" is confirmed for ` +
      `${format.format(new Date(meeting.startsAt))} to ` +
      `${format.format(new Date(meeting.endsAt))} (${meeting.timeZone}).`,
  };
}

// Save an immutable pending action only while the verified run and Google grant remain valid.
export async function createPendingAction(db, toolContext, service, type, permission, payload) {
  const { confirmationEmail, ...calendarPayload } = payload;
  const savedPayload = type === 'calendar.create' ? calendarPayload : payload;
  const followUp = type === 'calendar.create' ? confirmationEmail ?? null : null;
  const payloadHash = actionPayloadHash(type, savedPayload, followUp);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const demo = toolContext.mode === 'demo';
    const context = await client.query(demo
      ? `SELECT a.gmail_send, a.calendar_create, NULL::integer AS grant_version
       FROM agentdo.chat_runs r
       JOIN agentdo.chats c ON c.workspace_id = r.workspace_id AND c.id = r.chat_id
       JOIN agentdo.sessions s ON s.workspace_id = r.workspace_id AND s.id = $2
       JOIN agentdo.workspaces w ON w.id = r.workspace_id AND w.mode = 'demo'
         AND w.retired_at IS NULL
       JOIN agentdo.agents a ON a.workspace_id = c.workspace_id AND a.id = c.agent_id
       WHERE r.workspace_id = $1 AND r.id = $3 AND r.state = 'running'
         AND c.id = $4 AND c.agent_id = $5
         AND s.revoked_at IS NULL AND s.expires_at > now()
       FOR UPDATE OF r, s, a`
      : `SELECT a.gmail_send, a.calendar_create, g.grant_version, g.scopes
       FROM agentdo.chat_runs r
       JOIN agentdo.chats c ON c.workspace_id = r.workspace_id AND c.id = r.chat_id
       JOIN agentdo.sessions s ON s.workspace_id = r.workspace_id AND s.id = $2
       JOIN agentdo.workspaces w ON w.id = r.workspace_id AND w.mode = 'live'
         AND w.retired_at IS NULL
       JOIN agentdo.agents a ON a.workspace_id = c.workspace_id AND a.id = c.agent_id
       JOIN agentdo.google_connections g ON g.workspace_id = c.workspace_id
         AND g.service = $6 AND g.mode = 'live'
       WHERE r.workspace_id = $1 AND r.id = $3 AND r.state = 'running'
         AND c.id = $4 AND c.agent_id = $5
         AND s.revoked_at IS NULL AND s.expires_at > now()
         AND g.status = 'connected' AND g.processing_consent_at IS NOT NULL
       FOR UPDATE OF r, s, a, g`,
      [toolContext.workspaceId, toolContext.sessionId, toolContext.runId,
        toolContext.chatId, toolContext.agentId, ...(!demo ? [service] : [])],
    );
    const grant = context.rows[0];
    if (!grant?.[permission] || (followUp && !grant.gmail_send) ||
        (!demo && !grant.scopes.includes(requiredScopes[service]))) {
      throw new Error('Action proposal is not permitted.');
    }

    const prior = await client.query(
      `SELECT a.id, a.type, a.status, a.payload_digest AS "payloadHash"
       FROM agentdo.actions a JOIN agentdo.workflows w
         ON w.workspace_id = a.workspace_id AND w.id = a.workflow_id
       WHERE w.workspace_id = $1 AND w.run_id = $2 ORDER BY a.created_at LIMIT 1`,
      [toolContext.workspaceId, toolContext.runId],
    );
    if (prior.rows[0]) {
      if (prior.rows[0].status !== 'pending' ||
          prior.rows[0].type !== type || prior.rows[0].payloadHash !== payloadHash) {
        throw new Error('A different action was already proposed in this run.');
      }
      await client.query('COMMIT');
      return prior.rows[0].id;
    }

    const workflow = await client.query(
      `INSERT INTO agentdo.workflows (workspace_id, chat_id, run_id)
       VALUES ($1, $2, $3) RETURNING id`,
      [toolContext.workspaceId, toolContext.chatId, toolContext.runId],
    );
    const action = await client.query(
      `INSERT INTO agentdo.actions
         (workspace_id, chat_id, agent_id, workflow_id, type, payload,
          payload_digest, follow_up, grant_version, status, data_class)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10) RETURNING id`,
      [toolContext.workspaceId, toolContext.chatId, toolContext.agentId,
        workflow.rows[0].id, type, JSON.stringify(savedPayload), payloadHash,
        followUp ? JSON.stringify(followUp) : null, grant.grant_version,
        demo && toolContext.dataClass === 'fictional' ? 'fictional' : 'private'],
    );
    await client.query('COMMIT');
    return action.rows[0].id;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// List saved action cards for one workspace and chat.
export async function listChatActions(db, workspaceId, chatId) {
  const result = await db.query(
    `SELECT a.id, a.chat_id AS "chatId", w.run_id AS "runId", a.type, a.payload,
            a.follow_up AS "followUp", a.status, a.result, a.outcome,
            a.prerequisite_id AS "prerequisiteId", a.created_at AS "createdAt"
     FROM agentdo.actions a
     LEFT JOIN agentdo.workflows w
       ON w.workspace_id = a.workspace_id AND w.id = a.workflow_id
     WHERE a.workspace_id = $1 AND a.chat_id = $2
     ORDER BY a.created_at, a.step, a.id`,
    [workspaceId, chatId],
  );
  return result.rows;
}

// Reject a pending action without contacting Google.
export async function rejectAction(db, workspaceId, actionId) {
  const result = await db.query(
    `UPDATE agentdo.actions SET status = 'rejected', updated_at = now()
     WHERE workspace_id = $1 AND id = $2 AND status = 'pending'
     RETURNING id, status`,
    [workspaceId, actionId],
  );
  return result.rows[0] ?? null;
}

// Atomically claim a pending action or a stale execution for reconciliation.
export async function claimAction(db, auth, actionId, recoverOnly = false) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const demo = auth.mode === 'demo';
    const result = await client.query(demo
      ? `SELECT ac.*, ag.gmail_send, ag.calendar_create,
              prerequisite.status AS prerequisite_status
       FROM agentdo.actions ac
       JOIN agentdo.sessions s ON s.workspace_id = ac.workspace_id AND s.id = $2
       JOIN agentdo.workspaces w ON w.id = ac.workspace_id AND w.mode = 'demo'
         AND w.retired_at IS NULL
       JOIN agentdo.agents ag ON ag.workspace_id = ac.workspace_id AND ag.id = ac.agent_id
       LEFT JOIN agentdo.actions prerequisite
         ON prerequisite.workspace_id = ac.workspace_id AND prerequisite.id = ac.prerequisite_id
       WHERE ac.workspace_id = $1 AND ac.id = $3
         AND s.revoked_at IS NULL AND s.expires_at > now()
       FOR UPDATE OF ac, s, ag`
      : `SELECT ac.*, ag.gmail_send, ag.calendar_create,
              g.status AS connection_status, g.scopes,
              g.processing_consent_at, g.grant_version AS current_grant,
              prerequisite.status AS prerequisite_status
       FROM agentdo.actions ac
       JOIN agentdo.sessions s ON s.workspace_id = ac.workspace_id AND s.id = $2
       JOIN agentdo.workspaces w ON w.id = ac.workspace_id AND w.mode = 'live'
         AND w.retired_at IS NULL
       JOIN agentdo.agents ag ON ag.workspace_id = ac.workspace_id AND ag.id = ac.agent_id
       JOIN agentdo.google_connections g ON g.workspace_id = ac.workspace_id
         AND g.service = CASE ac.type WHEN 'gmail.send' THEN 'gmail' ELSE 'calendar' END
       LEFT JOIN agentdo.actions prerequisite
         ON prerequisite.workspace_id = ac.workspace_id AND prerequisite.id = ac.prerequisite_id
       WHERE ac.workspace_id = $1 AND ac.id = $3
         AND s.revoked_at IS NULL AND s.expires_at > now()
       FOR UPDATE OF ac, s, ag, g`,
      [auth.workspaceId, auth.sessionId, actionId],
    );
    const action = result.rows[0];
    if (!action) {
      await client.query('ROLLBACK');
      return null;
    }
    if (recoverOnly && action.status === 'pending') {
      await client.query('COMMIT');
      return { status: 'pending', claimed: false };
    }
    if (action.status !== 'pending' &&
        !(action.status === 'executing' && action.lease_until < new Date())) {
      await client.query('COMMIT');
      return { status: action.status, claimed: false };
    }

    const service = action.type === 'gmail.send' ? 'gmail' : 'calendar';
    const permission = service === 'gmail' ? action.gmail_send : action.calendar_create;
    const allowed = permission &&
      (!action.prerequisite_id || action.prerequisite_status === 'successful') &&
      (demo || (action.connection_status === 'connected' &&
        action.processing_consent_at && action.current_grant === action.grant_version &&
        action.scopes?.includes(requiredScopes[service])));
    if (!allowed && action.status === 'pending') {
      throw new Error('Approval is no longer valid. Reconnect or review this action.');
    }
    if (actionPayloadHash(action.type, action.payload, action.follow_up) !==
        action.payload_digest) {
      throw new Error('Saved action payload failed integrity validation.');
    }

    const recovering = action.status === 'executing';
    const lookupId = recovering ? action.lookup_id : service === 'calendar'
      ? demo ? randomUUID() : randomBytes(16).toString('hex')
      : `<${randomUUID()}@agentdo.invalid>`;
    const leaseId = randomUUID();
    const claimed = await client.query(
      `UPDATE agentdo.actions
       SET status = 'executing', lookup_id = $3, lease_id = $4,
           lease_until = now() + interval '2 minutes',
           approval_session_id = COALESCE(approval_session_id, $5),
           approved_at = COALESCE(approved_at, now()),
           attempts = CASE WHEN status = 'pending' THEN 1 ELSE attempts END,
           updated_at = now()
       WHERE workspace_id = $1 AND id = $2 RETURNING *`,
      [auth.workspaceId, actionId, lookupId, leaseId, auth.sessionId],
    );
    await client.query('COMMIT');
    return { ...claimed.rows[0], claimed: true, leaseId,
      recovering, canRetry: Boolean(allowed) };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Mark the provider-dispatch boundary only while permission and grant remain valid.
export async function markActionDispatched(db, action) {
  const result = await db.query(
    `UPDATE agentdo.actions ac SET dispatch_at = now(), updated_at = now()
     FROM agentdo.google_connections g, agentdo.agents ag, agentdo.sessions s
     WHERE ac.workspace_id = $1 AND ac.id = $2 AND ac.lease_id = $3
       AND ac.status = 'executing' AND ac.dispatch_at IS NULL
       AND g.workspace_id = ac.workspace_id
       AND g.service = CASE ac.type WHEN 'gmail.send' THEN 'gmail' ELSE 'calendar' END
       AND g.status = 'connected' AND g.processing_consent_at IS NOT NULL
       AND g.grant_version = ac.grant_version
       AND g.scopes @> ARRAY[CASE ac.type
         WHEN 'gmail.send' THEN 'https://www.googleapis.com/auth/gmail.send'
         ELSE 'https://www.googleapis.com/auth/calendar.events' END]::text[]
       AND ag.workspace_id = ac.workspace_id AND ag.id = ac.agent_id
       AND CASE ac.type WHEN 'gmail.send' THEN ag.gmail_send ELSE ag.calendar_create END
       AND s.workspace_id = ac.workspace_id AND s.id = ac.approval_session_id
       AND s.revoked_at IS NULL AND s.expires_at > now()
     RETURNING ac.id`,
    [action.workspace_id, action.id, action.leaseId],
  );
  return result.rowCount === 1;
}

// Reserve the single permitted same-ID Calendar retry under the current lease.
export async function reserveCalendarRetry(db, action) {
  const result = await db.query(
    `UPDATE agentdo.actions AS ac SET attempts = 2, updated_at = now()
     FROM agentdo.google_connections g, agentdo.agents ag, agentdo.sessions s
     WHERE ac.workspace_id = $1 AND ac.id = $2 AND ac.lease_id = $3
       AND ac.status = 'executing' AND ac.type = 'calendar.create'
       AND ac.dispatch_at IS NOT NULL AND ac.attempts = 1
       AND g.workspace_id = ac.workspace_id
       AND g.service = 'calendar' AND g.status = 'connected'
       AND g.processing_consent_at IS NOT NULL
       AND g.grant_version = ac.grant_version
       AND g.scopes @> ARRAY['https://www.googleapis.com/auth/calendar.events']::text[]
       AND ag.workspace_id = ac.workspace_id
       AND ag.id = ac.agent_id AND ag.calendar_create
       AND s.workspace_id = ac.workspace_id
       AND s.id = ac.approval_session_id
       AND s.revoked_at IS NULL AND s.expires_at > now()
     RETURNING ac.id`,
    [action.workspace_id, action.id, action.leaseId],
  );
  return result.rowCount === 1;
}

// Commit a terminal result and any dependent email proposal in one transaction.
export async function finishAction(db, action, status, result, outcome) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const saved = await client.query(
      `UPDATE agentdo.actions
       SET status = $4, result = $5, outcome = $6,
           provider_id = $7,
           lease_id = NULL, lease_until = NULL, updated_at = now()
       WHERE workspace_id = $1 AND id = $2 AND lease_id = $3 AND status = 'executing'
       RETURNING *`,
      [action.workspace_id, action.id, action.leaseId, status,
        JSON.stringify(result), outcome, result.providerId ?? null],
    );
    const completed = saved.rows[0];
    if (!completed) throw new Error('Action execution lease was lost.');

    if (status === 'successful' && completed.type === 'calendar.create' &&
        completed.follow_up) {
      const gmail = await client.query(
        `SELECT g.grant_version FROM agentdo.google_connections g
         JOIN agentdo.agents ag ON ag.workspace_id = g.workspace_id AND ag.id = $2
         WHERE g.workspace_id = $1 AND g.service = 'gmail' AND g.status = 'connected'
           AND g.processing_consent_at IS NOT NULL AND ag.gmail_send
           AND g.scopes @> ARRAY['https://www.googleapis.com/auth/gmail.send']::text[]`,
        [action.workspace_id, completed.agent_id],
      );
      if (gmail.rows[0]) {
        const email = confirmationPayload(completed);
        await client.query(
          `INSERT INTO agentdo.actions
             (workspace_id, chat_id, agent_id, workflow_id, step,
              prerequisite_id, type, payload, payload_digest, grant_version,
              status, data_class)
           VALUES ($1, $2, $3, $4, 1, $5, 'gmail.send', $6, $7, $8,
                   'pending', 'private')
           ON CONFLICT (workspace_id, workflow_id, step, revision) DO NOTHING`,
          [action.workspace_id, completed.chat_id, completed.agent_id,
            completed.workflow_id, completed.id,
            JSON.stringify(email),
            actionPayloadHash('gmail.send', email),
            gmail.rows[0].grant_version],
        );
      } else {
        completed.outcome = `${outcome} Gmail confirmation could not be proposed.`;
        await client.query(
          `UPDATE agentdo.actions SET outcome = $3
           WHERE workspace_id = $1 AND id = $2`,
          [action.workspace_id, completed.id, completed.outcome],
        );
      }
    }
    await client.query('COMMIT');
    return { id: completed.id, status, outcome: completed.outcome ?? outcome };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Commit one simulated write and its approval result in the same Demo transaction.
export async function completeDemoAction(db, action) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const workspace = await client.query(
      `SELECT id FROM agentdo.workspaces
       WHERE id = $1 AND mode = 'demo' AND retired_at IS NULL FOR UPDATE`,
      [action.workspace_id],
    );
    if (!workspace.rowCount) throw new Error('Demo workspace is unavailable.');
    const current = await client.query(
      `SELECT ac.*, ag.gmail_send, ag.calendar_create,
              prerequisite.status AS prerequisite_status
       FROM agentdo.actions ac
       JOIN agentdo.sessions s ON s.workspace_id = ac.workspace_id
         AND s.id = ac.approval_session_id AND s.revoked_at IS NULL
         AND s.expires_at > now()
       JOIN agentdo.agents ag ON ag.workspace_id = ac.workspace_id AND ag.id = ac.agent_id
       LEFT JOIN agentdo.actions prerequisite ON prerequisite.workspace_id = ac.workspace_id
         AND prerequisite.id = ac.prerequisite_id
       WHERE ac.workspace_id = $1 AND ac.id = $2 AND ac.lease_id = $3
         AND ac.status = 'executing'
       FOR UPDATE OF ac, s, ag`,
      [action.workspace_id, action.id, action.leaseId],
    );
    const saved = current.rows[0];
    if (!saved || actionPayloadHash(saved.type, saved.payload, saved.follow_up) !==
        saved.payload_digest) {
      throw new Error('Demo approval is no longer valid.');
    }
    const allowed = (saved.type === 'gmail.send' ? saved.gmail_send : saved.calendar_create) &&
      (!saved.prerequisite_id || saved.prerequisite_status === 'successful');
    let status = 'failed';
    let outcome = 'Agent permission changed before the simulated action.';
    let providerId = null;
    if (allowed && saved.type === 'calendar.create') {
      const busy = await client.query(
        `SELECT id FROM agentdo.demo_events
         WHERE workspace_id = $1 AND starts_at < $3 AND ends_at > $2 LIMIT 1`,
        [saved.workspace_id, saved.payload.startsAt, saved.payload.endsAt],
      );
      if (busy.rowCount) {
        outcome = 'Simulated Calendar slot is no longer free.';
      } else {
        const event = await client.query(
          `INSERT INTO agentdo.demo_events
             (id, workspace_id, action_id, title, starts_at, ends_at,
              time_zone, attendees, fictional)
           VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (workspace_id, action_id) DO NOTHING RETURNING id`,
          [saved.lookup_id, saved.workspace_id, saved.id, saved.payload.title,
            saved.payload.startsAt, saved.payload.endsAt,
            saved.payload.timeZone, saved.payload.attendees,
            saved.data_class === 'fictional'],
        );
        if (!event.rowCount) throw new Error('Demo event execution was already recorded.');
        status = 'successful';
        outcome = 'Simulated Calendar event created.';
        providerId = event.rows[0].id;
      }
    }
    if (allowed && saved.type === 'gmail.send') {
      const email = await client.query(
        `INSERT INTO agentdo.demo_emails
           (workspace_id, action_id, thread_id, sender, recipients,
            subject, body, sent_at, labels, fictional)
         VALUES ($1, $2, $3, 'founder@example.com', $4, $5, $6,
                 now(), ARRAY['SENT']::text[], $7)
         ON CONFLICT (workspace_id, action_id) DO NOTHING RETURNING id`,
        [saved.workspace_id, saved.id, `sent-${saved.id}`, [saved.payload.to],
          saved.payload.subject, saved.payload.body,
          saved.data_class === 'fictional'],
      );
      if (!email.rowCount) throw new Error('Demo email execution was already recorded.');
      status = 'successful';
      outcome = 'Simulated email added to Sent.';
      providerId = email.rows[0].id;
    }
    await client.query(
      `UPDATE agentdo.actions
       SET status = $4, outcome = $5, provider_id = $6,
           result = $7, dispatch_at = now(), lease_id = NULL,
           lease_until = NULL, updated_at = now()
       WHERE workspace_id = $1 AND id = $2 AND lease_id = $3`,
      [saved.workspace_id, saved.id, action.leaseId, status, outcome,
        providerId, JSON.stringify({ simulated: true, providerId })],
    );
    if (status === 'successful' && saved.type === 'calendar.create' &&
        saved.follow_up && saved.gmail_send) {
      const email = confirmationPayload(saved);
      await client.query(
        `INSERT INTO agentdo.actions
           (workspace_id, chat_id, agent_id, workflow_id, step,
            prerequisite_id, type, payload, payload_digest, status, data_class)
         VALUES ($1, $2, $3, $4, 1, $5, 'gmail.send', $6, $7, 'pending', $8)
         ON CONFLICT (workspace_id, workflow_id, step, revision) DO NOTHING`,
        [saved.workspace_id, saved.chat_id, saved.agent_id, saved.workflow_id,
          saved.id, JSON.stringify(email), actionPayloadHash('gmail.send', email),
          saved.data_class],
      );
    }
    await client.query('COMMIT');
    return { id: saved.id, status, outcome };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
