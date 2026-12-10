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
    `SELECT ${agentColumns}, ARRAY(
       SELECT ad.document_id FROM agentdo.agent_documents ad
       WHERE ad.workspace_id = agents.workspace_id AND ad.agent_id = agents.id
       ORDER BY ad.document_id
     ) AS "documentIds"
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
    `SELECT ${agentColumns}, ARRAY(
       SELECT ad.document_id FROM agentdo.agent_documents ad
       WHERE ad.workspace_id = agents.workspace_id AND ad.agent_id = agents.id
       ORDER BY ad.document_id
     ) AS "documentIds"
     FROM agentdo.agents
     WHERE workspace_id = $1 AND id = $2`,
    [workspaceId, agentId],
  );

  return result.rows[0] ?? null;
}

// Store an agent and its five explicit permission choices.
export async function createAgent(db, workspaceId, agent) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO agentdo.agents
         (workspace_id, name, instructions, gmail_read, gmail_send,
          calendar_read, calendar_create, document_search)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING ${agentColumns}`,
      [workspaceId, agent.name, agent.instructions, agent.gmailRead,
        agent.gmailSend, agent.calendarRead, agent.calendarCreate,
        agent.documentSearch],
    );

    await saveAssignments(client, workspaceId, result.rows[0].id, agent.documentIds);
    const saved = await findAgent(client, workspaceId, result.rows[0].id);
    await client.query('COMMIT');
    return saved;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Replace settings only when the agent belongs to this workspace.
export async function updateAgent(db, workspaceId, agentId, agent) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE agentdo.agents
       SET name = $3, instructions = $4, gmail_read = $5,
           gmail_send = $6, calendar_read = $7,
           calendar_create = $8, document_search = $9
       WHERE workspace_id = $1 AND id = $2
       RETURNING ${agentColumns}`,
      [workspaceId, agentId, agent.name, agent.instructions, agent.gmailRead,
        agent.gmailSend, agent.calendarRead, agent.calendarCreate,
        agent.documentSearch],
    );

    if (!result.rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }
    await saveAssignments(client, workspaceId, agentId, agent.documentIds);
    const saved = await findAgent(client, workspaceId, agentId);
    await client.query('COMMIT');
    return saved;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Replace only documents proven to belong to the same workspace.
async function saveAssignments(client, workspaceId, agentId, documentIds = []) {
  if (documentIds.length) {
    const documents = await client.query(
      `SELECT id FROM agentdo.documents
       WHERE workspace_id = $1 AND id = ANY($2::uuid[]) AND status <> 'deleting'
       FOR SHARE`,
      [workspaceId, documentIds],
    );
    if (documents.rowCount !== documentIds.length) {
      throw new Error('One or more documents are unavailable.');
    }
  }
  await client.query(
    `DELETE FROM agentdo.agent_documents
     WHERE workspace_id = $1 AND agent_id = $2`,
    [workspaceId, agentId],
  );
  for (const documentId of documentIds) {
    await client.query(
      `INSERT INTO agentdo.agent_documents (workspace_id, agent_id, document_id)
       VALUES ($1, $2, $3)`,
      [workspaceId, agentId, documentId],
    );
  }
}
