export async function createSession(
  db,
  { workspaceId, tokenHash, csrfToken, expiresAt },
) {
  const result = await db.query(
    `INSERT INTO agentdo.sessions
       (workspace_id, token_hash, csrf_token, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id, workspace_id, expires_at`,
    [workspaceId, tokenHash, csrfToken, expiresAt],
  );

  return result.rows[0];
}

export async function findActiveSessionByTokenHash(db, tokenHash) {
  const result = await db.query(
    `SELECT s.id, s.workspace_id, s.csrf_token, s.expires_at,
            w.mode, w.user_id, w.policy_version,
            u.name AS user_name, u.email AS user_email
     FROM agentdo.sessions AS s
     JOIN agentdo.workspaces AS w ON w.id = s.workspace_id
     LEFT JOIN agentdo.users AS u ON u.id = w.user_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > now()
       AND w.retired_at IS NULL`,
    [tokenHash],
  );

  return result.rows[0] ?? null;
}

export async function revokeSession(db, workspaceId, sessionId) {
  const result = await db.query(
    `UPDATE agentdo.sessions
     SET revoked_at = now()
     WHERE id = $1 AND workspace_id = $2 AND revoked_at IS NULL`,
    [sessionId, workspaceId],
  );

  return result.rowCount === 1;
}
