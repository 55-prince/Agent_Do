import { createHash, randomBytes } from 'node:crypto';
import { toolOAuthClient } from '../integrations/google/toolOAuthClient.js';
import {
  createOAuthAttempt,
  consumeOAuthAttempt,
} from '../repositories/oauthAttemptsRepository.js';
import {
  getGoogleConnectionGrantVersion,
  saveGoogleConnection,
} from '../repositories/googleConnectionsRepository.js';
import { openValue, sealValue } from '../utils/sealedValue.js';

const attemptLifetimeMs = 10 * 60 * 1000;
const randomValuePattern = /^[A-Za-z0-9_-]{43}$/;
const allowedIssuers = new Set([
  'accounts.google.com',
  'https://accounts.google.com',
]);

const allowedIdentityScopes = new Set([
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
]);

export class ConnectionRejectedError extends Error {}

// Hash OAuth state and browser-binding values before database lookup.
function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

// Verify that Google's signed ID token belongs to this OAuth client and attempt.
async function verifyToolIdentity(client, idToken, clientId, nonce) {
  let claims;

  try {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: clientId,
    });
    claims = ticket.getPayload();
  } catch {
    throw new ConnectionRejectedError('Google identity could not be verified.');
  }

  if (
    !claims ||
    !allowedIssuers.has(claims.iss) ||
    claims.aud !== clientId ||
    claims.nonce !== nonce ||
    !claims.sub
  ) {
    throw new ConnectionRejectedError('Google identity could not be verified.');
  }

  return claims.sub;
}

// Ensure Google granted this tool's scopes without other service permissions.
function checkGrantedScopes(grantedScopes, settings) {
  const allowedScopes = new Set([
    ...settings.scopes,
    ...allowedIdentityScopes,
  ]);

  if (
    !Array.isArray(grantedScopes) ||
    !settings.apiScopes.every((scope) => grantedScopes.includes(scope)) ||
    grantedScopes.some((scope) => !allowedScopes.has(scope))
  ) {
    throw new ConnectionRejectedError('Google did not grant the requested permissions.');
  }
}

// Create a session-bound, one-time request for one Google tool.
export async function beginGoogleConnection(
  db,
  { service, sessionId, workspaceId },
  env = process.env,
) {
  const settings = toolOAuthClient(service, env);
  const { codeVerifier, codeChallenge } =
    await settings.client.generateCodeVerifierAsync();

  const state = randomBytes(32).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');
  const browserSecret = randomBytes(32).toString('base64url');
  const expectedGrantVersion = await getGoogleConnectionGrantVersion(
    db,
    workspaceId,
    service,
  );

  await createOAuthAttempt(db, {
    stateHash: hash(state),
    service,
    sessionId,
    browserHash: hash(browserSecret),
    sealedVerifier: sealValue(
      JSON.stringify({ codeVerifier, expectedGrantVersion }),
      env.OAUTH_STATE_SECRET,
    ),
    nonce,
    expiresAt: new Date(Date.now() + attemptLifetimeMs),
  });

  const url = settings.client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: false,
    scope: settings.scopes,
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return { url, browserSecret };
}

// Consume one callback and save its grant only for the current signed-in user.
export async function finishGoogleConnection(
  db,
  { service, sessionId, code, state, browserSecret },
  env = process.env,
) {
  if (
    typeof code !== 'string' ||
    !code ||
    code.length > 2048 ||
    typeof state !== 'string' ||
    !randomValuePattern.test(state) ||
    typeof browserSecret !== 'string' ||
    !randomValuePattern.test(browserSecret)
  ) {
    throw new ConnectionRejectedError('Google connection attempt is invalid.');
  }

  const settings = toolOAuthClient(service, env);
  const attempt = await consumeOAuthAttempt(db, {
    stateHash: hash(state),
    service,
    sessionId,
    browserHash: hash(browserSecret),
  });

  if (!attempt) {
    throw new ConnectionRejectedError('Google connection attempt expired or was already used.');
  }

  let attemptDetails;

  try {
    attemptDetails = JSON.parse(
      openValue(attempt.sealed_verifier, env.OAUTH_STATE_SECRET),
    );

    if (
      typeof attemptDetails.codeVerifier !== 'string' ||
      !Number.isInteger(attemptDetails.expectedGrantVersion) ||
      attemptDetails.expectedGrantVersion < 0
    ) {
      throw new Error('Invalid OAuth attempt details.');
    }
  } catch {
    throw new ConnectionRejectedError('Google connection attempt is invalid.');
  }

  let tokens;
  let tokenInfo;

  try {
    const response = await settings.client.getToken({
      code,
      codeVerifier: attemptDetails.codeVerifier,
      redirect_uri: settings.redirectUri,
    });
    tokens = response.tokens;

    if (!tokens.access_token || !tokens.refresh_token || !tokens.id_token) {
      throw new Error('Incomplete Google token response.');
    }

    tokenInfo = await settings.client.getTokenInfo(tokens.access_token);
  } catch {
    throw new ConnectionRejectedError('Google authorization could not be completed.');
  }

  const googleSub = await verifyToolIdentity(
    settings.client,
    tokens.id_token,
    settings.clientId,
    attempt.nonce,
  );

  if (
    tokenInfo.aud !== settings.clientId ||
    (tokenInfo.sub && tokenInfo.sub !== googleSub)
  ) {
    throw new ConnectionRejectedError('Google token does not match this account.');
  }

  checkGrantedScopes(tokenInfo.scopes, settings);

  const connection = await saveGoogleConnection(db, {
    sessionId,
    service,
    googleSub,
    expectedGrantVersion: attemptDetails.expectedGrantVersion,
    scopes: tokenInfo.scopes,
    sealedRefreshToken: sealValue(
      tokens.refresh_token,
      env.OAUTH_TOKEN_ENCRYPTION_KEY,
    ),
    sealedAccessToken: sealValue(
      tokens.access_token,
      env.OAUTH_TOKEN_ENCRYPTION_KEY,
    ),
    expiresAt: Number.isFinite(tokens.expiry_date)
      ? new Date(tokens.expiry_date)
      : null,
  });

  if (!connection) {
    throw new ConnectionRejectedError('Your session or Google account changed.');
  }

  return connection;
}
