import { toolOAuthClient } from '../integrations/google/toolOAuthClient.js';
import { retryTransientGoogle } from '../integrations/google/googleHttpsAgent.js';
import {
  findUsableGoogleConnection,
  markGoogleConnectionForReconnect,
  saveRefreshedGoogleTokens,
} from '../repositories/googleConnectionsRepository.js';
import { openValue, sealValue } from '../utils/sealedValue.js';

const refreshBeforeExpiryMs = 60_000;
const identityScopes = new Set([
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
]);

export class GoogleConnectionUnavailableError extends Error {}

// Reject a refreshed token that belongs to another account or has different scopes.
function validateRefreshedToken(tokenInfo, settings, googleSub) {
  const allowedScopes = new Set([...settings.scopes, ...identityScopes]);

  if (
    tokenInfo.aud !== settings.clientId ||
    (tokenInfo.sub && tokenInfo.sub !== googleSub) ||
    !Array.isArray(tokenInfo.scopes) ||
    !settings.apiScopes.every((scope) => tokenInfo.scopes.includes(scope)) ||
    tokenInfo.scopes.some((scope) => !allowedScopes.has(scope))
  ) {
    throw new GoogleConnectionUnavailableError(
      'Google permissions changed. Reconnect this tool.',
    );
  }
}

// Prepare an access-token-only client for one consented Live connection.
export async function prepareGoogleApiClient(
  db,
  { workspaceId, mode, service },
  env = process.env,
) {
  if (mode !== 'live') {
    throw new GoogleConnectionUnavailableError('Live account required.');
  }

  const settings = toolOAuthClient(service, env);
  const connection = await findUsableGoogleConnection(db, workspaceId, service);

  if (
    !connection ||
    !connection.sealed_refresh_token ||
    !Array.isArray(connection.scopes) ||
    !settings.apiScopes.every((scope) => connection.scopes.includes(scope))
  ) {
    throw new GoogleConnectionUnavailableError(
      'Connect this tool and approve private-data processing before using it.',
    );
  }

  let refreshToken;
  let accessToken;

  try {
    refreshToken = openValue(
      connection.sealed_refresh_token,
      env.OAUTH_TOKEN_ENCRYPTION_KEY,
    );
    accessToken = connection.sealed_access_token
      ? openValue(connection.sealed_access_token, env.OAUTH_TOKEN_ENCRYPTION_KEY)
      : null;
  } catch {
    throw new GoogleConnectionUnavailableError(
      'Stored Google credentials are unavailable. Reconnect this tool.',
    );
  }

  const expiryTime = connection.expires_at?.getTime() ?? 0;

  if (accessToken && expiryTime > Date.now() + refreshBeforeExpiryMs) {
    settings.client.setCredentials({ access_token: accessToken });
    return { client: settings.client, grantVersion: connection.grant_version };
  }

  settings.client.setCredentials({ refresh_token: refreshToken });
  let credentials;
  let tokenInfo;

  try {
    const result = await retryTransientGoogle(() => settings.client.refreshAccessToken());
    credentials = result.credentials;

    if (!credentials.access_token || !Number.isFinite(credentials.expiry_date)) {
      throw new Error('Incomplete Google refresh response.');
    }

    tokenInfo = await retryTransientGoogle(() =>
      settings.client.getTokenInfo(credentials.access_token),
    );
  } catch (error) {
    if (error.response?.data?.error === 'invalid_grant') {
      await markGoogleConnectionForReconnect(db, {
        workspaceId,
        service,
        grantVersion: connection.grant_version,
        sealedRefreshToken: connection.sealed_refresh_token,
      });
    }

    throw new GoogleConnectionUnavailableError(
      'Google access could not be refreshed. Try again or reconnect.',
    );
  }

  validateRefreshedToken(tokenInfo, settings, connection.google_sub);

  const saved = await saveRefreshedGoogleTokens(db, {
    workspaceId,
    service,
    grantVersion: connection.grant_version,
    googleSub: connection.google_sub,
    previousSealedRefreshToken: connection.sealed_refresh_token,
    previousSealedAccessToken: connection.sealed_access_token,
    sealedAccessToken: sealValue(
      credentials.access_token,
      env.OAUTH_TOKEN_ENCRYPTION_KEY,
    ),
    sealedRefreshToken: credentials.refresh_token &&
      credentials.refresh_token !== refreshToken
      ? sealValue(credentials.refresh_token, env.OAUTH_TOKEN_ENCRYPTION_KEY)
      : null,
    expiresAt: new Date(credentials.expiry_date),
  });

  if (!saved) {
    const latest = await findUsableGoogleConnection(db, workspaceId, service);
    if (latest && latest.grant_version === connection.grant_version &&
        latest.sealed_access_token &&
        (latest.expires_at?.getTime() ?? 0) > Date.now() + refreshBeforeExpiryMs) {
      try {
        const latestToken = openValue(
          latest.sealed_access_token,
          env.OAUTH_TOKEN_ENCRYPTION_KEY,
        );
        const apiClient = toolOAuthClient(service, env).client;
        apiClient.setCredentials({ access_token: latestToken });
        return { client: apiClient, grantVersion: latest.grant_version };
      } catch {
        // Fall through to unavailable error if the concurrently refreshed token cannot open.
      }
    }
    throw new GoogleConnectionUnavailableError(
      'Google connection changed during refresh. Try again.',
    );
  }

  // The returned client cannot refresh outside the database compare-and-set path.
  const apiClient = toolOAuthClient(service, env).client;
  apiClient.setCredentials({ access_token: credentials.access_token });

  return { client: apiClient, grantVersion: saved.grant_version };
}
