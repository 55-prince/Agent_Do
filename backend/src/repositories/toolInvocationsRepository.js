// Reserve one tool call before invocation so the same graph step cannot repeat it.
export async function reserveToolCall(db, workspaceId, runId, iteration, index, call) {
  const result = await db.query(
    `INSERT INTO agentdo.tool_invocations
       (workspace_id, run_id, iteration, call_index, name, arguments, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'running')
     ON CONFLICT (workspace_id, run_id, iteration, call_index) DO NOTHING
     RETURNING id`,
    [workspaceId, runId, iteration, index, call.name, call.arguments],
  );
  return result.rows[0]?.id ?? null;
}

// Persist the safe tool result and provider call metadata for continuation.
export async function finishToolCall(db, workspaceId, id, call, content, sources = []) {
  await db.query(
    `UPDATE agentdo.tool_invocations
     SET status = 'completed', result = $3, sources = $4
     WHERE workspace_id = $1 AND id = $2 AND status = 'running'`,
    [workspaceId, id, { toolCallId: call.id, providerMetadata: call.providerMetadata, content },
      JSON.stringify(sources)],
  );
}

// Mark a tool invocation failed without making it eligible for automatic replay.
export async function failToolCall(db, workspaceId, id) {
  await db.query(
    `UPDATE agentdo.tool_invocations SET status = 'failed'
     WHERE workspace_id = $1 AND id = $2 AND status = 'running'`,
    [workspaceId, id],
  );
}
