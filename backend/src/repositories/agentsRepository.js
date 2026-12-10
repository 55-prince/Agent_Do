const agentColumns = `
  id, name, instructions,
  gmail_read AS "gmailRead",
  gmail_send AS "gmailSend",
  calendar_read AS "calendarRead",
  calendar_create AS "calendarCreate",
  document_search AS "documentSearch",
  created_at AS "createdAt"
`;

// List agents owned by the authenticated workspace.
export async function listAgents(db, workspaceId) {
  const result = await db.query(
    `SELECT ${agentColumns}
     FROM agentdo.agents
     WHERE workspace_id = $1
     ORDER BY created_at DESC, id DESC`,
    [workspaceId],
  );

  return result.rows;
}

// Find one agent only within the authenticated workspace.
export async function findAgent(db, workspaceId, agentId) {
  const result = await db.query(
    `SELECT ${agentColumns}
     FROM agentdo.agents
     WHERE workspace_id = $1 AND id = $2`,
    [workspaceId, agentId],
  );

  return result.rows[0] ?? null;
}

// Store an agent and its five explicit permission choices.
export async function createAgent(db, workspaceId, agent) {
  const result = await db.query(
    `INSERT INTO agentdo.agents
       (workspace_id, name, instructions, gmail_read, gmail_send,
        calendar_read, calendar_create, document_search)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${agentColumns}`,
    [
      workspaceId,
      agent.name,
      agent.instructions,
      agent.gmailRead,
      agent.gmailSend,
      agent.calendarRead,
      agent.calendarCreate,
      agent.documentSearch,
    ],
  );

  return result.rows[0];
}

// Replace settings only when the agent belongs to this workspace.
export async function updateAgent(db, workspaceId, agentId, agent) {
  const result = await db.query(
    `UPDATE agentdo.agents
     SET name = $3, instructions = $4, gmail_read = $5,
         gmail_send = $6, calendar_read = $7,
         calendar_create = $8, document_search = $9
     WHERE workspace_id = $1 AND id = $2
     RETURNING ${agentColumns}`,
    [
      workspaceId,
      agentId,
      agent.name,
      agent.instructions,
      agent.gmailRead,
      agent.gmailSend,
      agent.calendarRead,
      agent.calendarCreate,
      agent.documentSearch,
    ],
  );

  return result.rows[0] ?? null;
}
