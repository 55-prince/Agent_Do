export async function createOAuthAttempt(
  db,
  { stateHash, service, sessionId, browserHash, sealedVerifier, nonce, expiresAt },
) {
  await db.query(
    `DELETE FROM agentdo.oauth_attempts
     WHERE state_hash IN (
       SELECT state_hash FROM agentdo.oauth_attempts
       WHERE expires_at < now() ORDER BY expires_at LIMIT 100
     )`,
  );
  await db.query(
    `INSERT INTO agentdo.oauth_attempts
       (state_hash, service, session_id, browser_hash,
        sealed_verifier, nonce, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [stateHash, service, sessionId, browserHash, sealedVerifier, nonce, expiresAt],
  );
}

export async function consumeOAuthAttempt(
  db,
  { stateHash, service, sessionId, browserHash },
) {
  const result = await db.query(
    `DELETE FROM agentdo.oauth_attempts
     WHERE state_hash = $1
       AND service = $2
       AND session_id IS NOT DISTINCT FROM $3::uuid
       AND browser_hash = $4
       AND expires_at > now()
     RETURNING session_id, sealed_verifier, nonce`,
    [stateHash, service, sessionId, browserHash],
  );

  return result.rows[0] ?? null;
}
