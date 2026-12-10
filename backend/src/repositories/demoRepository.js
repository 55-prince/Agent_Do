import { demoAgentInstructions, demoAgentName, demoEmails, demoEvents } from '../../../fixtures/demo/demoData.js';

// Atomically limit repeat Demo starts and the total anonymous sessions per day.
export async function reserveDemoCreation(client, visitorHash, limit) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('Demo creation limit is invalid.');
  }
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  for (const [subject, maximum] of [[`demo-visitor:${visitorHash}`, limit],
    ['application', 200]]) {
    const result = await client.query(
      `INSERT INTO agentdo.usage_buckets (subject, metric, window_start, consumed)
       VALUES ($1, 'demo_creation', $2, 1)
       ON CONFLICT (subject, metric, window_start)
       DO UPDATE SET consumed = agentdo.usage_buckets.consumed + 1
       WHERE agentdo.usage_buckets.consumed < $3 RETURNING consumed`,
      [subject, day, maximum],
    );
    if (!result.rowCount) return false;
  }
  return true;
}

// Insert a default agent, forty emails and fifteen events in one Demo workspace.
export async function seedDemoData(client, workspaceId, start) {
  const agent = await client.query(
    `INSERT INTO agentdo.agents
       (workspace_id, name, instructions, gmail_read, gmail_send,
        calendar_read, calendar_create, document_search)
     VALUES ($1, $2, $3, true, true, true, true, true) RETURNING id`,
    [workspaceId, demoAgentName, demoAgentInstructions],
  );
  for (const email of demoEmails(start)) {
    await client.query(
      `INSERT INTO agentdo.demo_emails
         (workspace_id, fixture_id, thread_id, sender, recipients,
          subject, body, sent_at, labels, fictional)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true)`,
      [workspaceId, email.fixtureId, email.threadId, email.sender,
        email.recipients, email.subject, email.body, email.sentAt, email.labels],
    );
  }
  for (const event of demoEvents(start)) {
    await client.query(
      `INSERT INTO agentdo.demo_events
         (workspace_id, fixture_id, title, starts_at, ends_at,
          time_zone, attendees, fictional)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true)`,
      [workspaceId, event.fixtureId, event.title, event.startsAt,
        event.endsAt, event.timeZone, event.attendees],
    );
  }
  return agent.rows[0].id;
}

// Clear one Demo workspace after its private originals have been removed.
export async function clearDemoData(client, workspaceId) {
  const workspace = await client.query(
    `SELECT id FROM agentdo.workspaces
     WHERE id = $1 AND mode = 'demo' AND retired_at IS NULL FOR UPDATE`,
    [workspaceId],
  );
  if (!workspace.rowCount) throw new Error('Demo workspace is unavailable.');
  await client.query('DELETE FROM agentdo.demo_emails WHERE workspace_id = $1', [workspaceId]);
  await client.query('DELETE FROM agentdo.demo_events WHERE workspace_id = $1', [workspaceId]);
  await client.query('DELETE FROM agentdo.chats WHERE workspace_id = $1', [workspaceId]);
  await client.query('DELETE FROM agentdo.agents WHERE workspace_id = $1', [workspaceId]);
  await client.query(
    `UPDATE agentdo.workspaces SET policy_version = policy_version + 1
     WHERE id = $1 AND mode = 'demo' AND retired_at IS NULL`,
    [workspaceId],
  );
}
