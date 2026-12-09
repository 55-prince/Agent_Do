const workspaceColumns =
  'id, mode, user_id, time_zone, policy_version, retired_at, created_at';

export async function findActiveWorkspaceById(db, workspaceId) {
  const result = await db.query(
    `SELECT ${workspaceColumns}
     FROM agentdo.workspaces
     WHERE id = $1 AND retired_at IS NULL`,
    [workspaceId],
  );

  return result.rows[0] ?? null;
}

export async function getOrCreateLiveWorkspace(db, userId) {
  const inserted = await db.query(
    `INSERT INTO agentdo.workspaces (mode, user_id)
     VALUES ('live', $1)
     ON CONFLICT (user_id) DO NOTHING
     RETURNING ${workspaceColumns}`,
    [userId],
  );

  if (inserted.rows[0]) {
    return inserted.rows[0];
  }

  const existing = await db.query(
    `SELECT ${workspaceColumns}
     FROM agentdo.workspaces
     WHERE user_id = $1 AND mode = 'live' AND retired_at IS NULL`,
    [userId],
  );

  return existing.rows[0] ?? null;
}

export async function createDemoWorkspace(db, timeZone) {
  const result = await db.query(
    `INSERT INTO agentdo.workspaces (mode, time_zone)
     VALUES ('demo', $1)
     RETURNING ${workspaceColumns}`,
    [timeZone],
  );

  return result.rows[0];
}
