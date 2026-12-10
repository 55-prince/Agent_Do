// Read connection status without selecting stored Google credentials.
export async function listGoogleConnectionStatuses(db, workspaceId) {
  const result = await db.query(
    `SELECT service, status, scopes,
            processing_consent_at IS NOT NULL AS "processingConsent"
     FROM agentdo.google_connections
     WHERE workspace_id = $1 AND mode = 'live'`,
    [workspaceId],
  );

  return result.rows;
}

// Read the selected tool's grant version for a verified workspace.
export async function getGoogleConnectionGrantVersion(db, workspaceId, service) {
  const result = await db.query(
    `SELECT grant_version
     FROM agentdo.google_connections
     WHERE workspace_id = $1 AND mode = 'live' AND service = $2`,
    [workspaceId, service],
  );

  return result.rows[0]?.grant_version ?? 0;
}

// Save one grant only while its session and Google identity still match.
export async function saveGoogleConnection(db, connection) {
  // Lock the session row so logout and credential storage have a clear order.
  const result = await db.query(
    `WITH active_session AS MATERIALIZED (
       SELECT w.id AS workspace_id, u.google_sub
       FROM agentdo.sessions AS s
       JOIN agentdo.workspaces AS w ON w.id = s.workspace_id
       JOIN agentdo.users AS u ON u.id = w.user_id
       WHERE s.id = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > now()
         AND w.mode = 'live'
         AND w.retired_at IS NULL
       FOR UPDATE OF s
     )
     INSERT INTO agentdo.google_connections AS existing
       (workspace_id, mode, service, google_sub, scopes,
        sealed_refresh_token, sealed_access_token, expires_at,
        status, processing_consent_at)
     SELECT active_session.workspace_id, 'live', $2, $3, $4, $5, $6, $7,
            'connected', NULL
     FROM active_session
     WHERE active_session.google_sub = $3
       AND COALESCE(
         (SELECT grant_version
          FROM agentdo.google_connections
          WHERE workspace_id = active_session.workspace_id AND service = $2),
         0
       ) = $8
     ON CONFLICT (workspace_id, service)
     DO UPDATE SET
       google_sub = EXCLUDED.google_sub,
       scopes = EXCLUDED.scopes,
       sealed_refresh_token = EXCLUDED.sealed_refresh_token,
       sealed_access_token = EXCLUDED.sealed_access_token,
       expires_at = EXCLUDED.expires_at,
       status = 'connected',
       processing_consent_at = NULL,
       grant_version = existing.grant_version + 1
     WHERE existing.grant_version = $8
     RETURNING service, status, scopes`,
    [
      connection.sessionId,
      connection.service,
      connection.googleSub,
      connection.scopes,
      connection.sealedRefreshToken,
      connection.sealedAccessToken,
      connection.expiresAt,
      connection.expectedGrantVersion,
    ],
  );

  return result.rows[0] ?? null;
}

// Remove one tool's credentials and advance its grant version atomically.
export async function disconnectGoogleConnection(db, sessionId, service) {
  const result = await db.query(
    `WITH active_session AS MATERIALIZED (
       SELECT w.id AS workspace_id, u.google_sub
       FROM agentdo.sessions AS s
       JOIN agentdo.workspaces AS w ON w.id = s.workspace_id
       JOIN agentdo.users AS u ON u.id = w.user_id
       WHERE s.id = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > now()
         AND w.mode = 'live'
         AND w.retired_at IS NULL
       FOR UPDATE OF s
     )
     INSERT INTO agentdo.google_connections AS existing
       (workspace_id, mode, service, google_sub, scopes,
        status, processing_consent_at)
     SELECT workspace_id, 'live', $2, google_sub, '{}'::text[],
            'disconnected', NULL
     FROM active_session
     WHERE true
     ON CONFLICT (workspace_id, service)
     DO UPDATE SET
       scopes = '{}'::text[],
       sealed_refresh_token = NULL,
       sealed_access_token = NULL,
       expires_at = NULL,
       status = 'disconnected',
       processing_consent_at = NULL,
       grant_version = existing.grant_version + 1
     RETURNING service, status, scopes`,
    [sessionId, service],
  );

  return result.rows[0] ?? null;
}

// Record or withdraw explicit processing consent for one connected tool.
export async function setGoogleProcessingConsent(db, sessionId, service, approved) {
  const result = await db.query(
    `WITH active_session AS MATERIALIZED (
       SELECT workspace.id AS workspace_id, owner.google_sub
       FROM agentdo.sessions AS session
       JOIN agentdo.workspaces AS workspace ON workspace.id = session.workspace_id
       JOIN agentdo.users AS owner ON owner.id = workspace.user_id
       WHERE session.id = $1
         AND session.revoked_at IS NULL
         AND session.expires_at > now()
         AND workspace.mode = 'live'
         AND workspace.retired_at IS NULL
       FOR UPDATE OF session
     )
     UPDATE agentdo.google_connections AS connection
     SET processing_consent_at = CASE WHEN $3 THEN now() ELSE NULL END,
         grant_version = CASE
           WHEN (connection.processing_consent_at IS NOT NULL) IS DISTINCT FROM $3
             THEN connection.grant_version + 1
           ELSE connection.grant_version
         END
     FROM active_session
     WHERE connection.workspace_id = active_session.workspace_id
       AND connection.mode = 'live'
       AND connection.service = $2
       AND connection.status = 'connected'
       AND connection.google_sub = active_session.google_sub
     RETURNING connection.service,
               connection.processing_consent_at IS NOT NULL AS "processingConsent"`,
    [sessionId, service, approved],
  );

  return result.rows[0] ?? null;
}

// Retrieve encrypted credentials only from an eligible, consented Live connection.
export async function findUsableGoogleConnection(db, workspaceId, service) {
  const result = await db.query(
    `SELECT connection.google_sub, connection.scopes,
            connection.sealed_refresh_token, connection.sealed_access_token,
            connection.expires_at, connection.grant_version
     FROM agentdo.google_connections AS connection
     JOIN agentdo.workspaces AS workspace ON workspace.id = connection.workspace_id
     JOIN agentdo.users AS owner ON owner.id = workspace.user_id
     WHERE connection.workspace_id = $1
       AND connection.service = $2
       AND connection.mode = 'live'
       AND connection.status = 'connected'
       AND connection.processing_consent_at IS NOT NULL
       AND workspace.mode = 'live'
       AND workspace.retired_at IS NULL
       AND owner.google_sub = connection.google_sub`,
    [workspaceId, service],
  );

  return result.rows[0] ?? null;
}

// Save a refreshed token only if the same connected grant is still current.
export async function saveRefreshedGoogleTokens(db, input) {
  const result = await db.query(
    `UPDATE agentdo.google_connections
     SET sealed_access_token = $4,
         expires_at = $5,
         sealed_refresh_token = COALESCE($6, sealed_refresh_token)
     WHERE workspace_id = $1
       AND service = $2
       AND mode = 'live'
       AND status = 'connected'
       AND processing_consent_at IS NOT NULL
       AND grant_version = $3
       AND google_sub = $7
       AND sealed_refresh_token = $8
       AND sealed_access_token IS NOT DISTINCT FROM $9
     RETURNING grant_version`,
    [
      input.workspaceId,
      input.service,
      input.grantVersion,
      input.sealedAccessToken,
      input.expiresAt,
      input.sealedRefreshToken,
      input.googleSub,
      input.previousSealedRefreshToken,
      input.previousSealedAccessToken,
    ],
  );

  return result.rows[0] ?? null;
}

// Require reconnection only when Google definitively invalidates this grant.
export async function markGoogleConnectionForReconnect(db, input) {
  const result = await db.query(
    `UPDATE agentdo.google_connections
     SET status = 'reconnect',
         scopes = '{}'::text[],
         sealed_refresh_token = NULL,
         sealed_access_token = NULL,
         expires_at = NULL,
         processing_consent_at = NULL,
         grant_version = grant_version + 1
     WHERE workspace_id = $1
       AND service = $2
       AND mode = 'live'
       AND status = 'connected'
       AND grant_version = $3
       AND sealed_refresh_token = $4
     RETURNING service, status`,
    [input.workspaceId, input.service, input.grantVersion, input.sealedRefreshToken],
  );

  return result.rows[0] ?? null;
}
