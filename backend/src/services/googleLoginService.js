import { createHash, randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { googleHttpsAgent } from '../integrations/google/googleHttpsAgent.js';
import {
  createOAuthAttempt,
  consumeOAuthAttempt,
} from '../repositories/oauthAttemptsRepository.js';
import { verifyGoogleLoginIdToken } from '../integrations/google/verifyIdentity.js';
import {
  establishLiveSession,
  LiveAccountNotAllowedError,
} from './liveSignInService.js';
import { openValue, sealValue } from '../utils/sealedValue.js';

const attemptLifetimeMs = 10 * 60 * 1000;
const randomValuePattern = /^[A-Za-z0-9_-]{43}$/;
const transientNetworkCodes = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'TimeoutError',
  'UND_ERR_CONNECT_TIMEOUT',
]);
// Shared HTTPS transport settings for Google OAuth requests.
const oauthHttpsAgent = googleHttpsAgent;

export class LoginRejectedError extends Error {
  constructor(message, reason = 'login_failed') {
    super(message);
    this.reason = reason;
  }
}

// Detect pre-response transport errors that are safe to retry once.
function isTransientTransportError(error) {
  if (!error || error.response || error.status) {
    return false;
  }
  const code = error.code ?? error.cause?.code ?? null;
  return Boolean(code && transientNetworkCodes.has(code));
}

// Record a non-PII diagnostic warning when Google sign-in is rejected.
function logRejectedLogin(reason, error) {
  const oauthError =
    typeof error?.response?.data?.error === 'string' &&
    /^[a-z0-9_]{1,64}$/i.test(error.response.data.error)
      ? error.response.data.error
      : null;

  console.warn('[auth] Google login rejected.', {
    reason,
    status: error?.status ?? error?.response?.status ?? null,
    code: error?.code ?? error?.cause?.code ?? null,
    oauthError,
    errorName: error?.name ?? null,
  });
}

// Exchange an authorization code for an ID token, retrying once on a cold transport error.
async function exchangeCodeForIdToken(client, params) {
  try {
    const response = await client.getToken(params);
    return response.tokens.id_token;
  } catch (firstError) {
    if (!isTransientTransportError(firstError)) {
      throw firstError;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    const retryResponse = await client.getToken(params);
    return retryResponse.tokens.id_token;
  }
}

// Hash a one-time OAuth value before matching it in the database.
function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

// Configure the identity-only OAuth client and its callback URL.
function loginClient(env) {
  if (
    !env.APP_BASE_URL ||
    !env.GOOGLE_LOGIN_CLIENT_ID ||
    !env.GOOGLE_LOGIN_CLIENT_SECRET ||
    !env.OAUTH_STATE_SECRET ||
    Buffer.byteLength(env.OAUTH_STATE_SECRET) < 32
  ) {
    throw new Error('Google login configuration is incomplete.');
  }

  const baseUrl = new URL(env.APP_BASE_URL);
  const localHosts = ['localhost', '127.0.0.1', '[::1]'];
  if (
    baseUrl.protocol !== 'https:' &&
    (env.NODE_ENV === 'production' || !localHosts.includes(baseUrl.hostname))
  ) {
    throw new Error('Google login requires HTTPS outside local development.');
  }

  const redirectUri = new URL('/auth/google/login/callback', baseUrl).toString();
  const client = new OAuth2Client({
    clientId: env.GOOGLE_LOGIN_CLIENT_ID,
    clientSecret: env.GOOGLE_LOGIN_CLIENT_SECRET,
    redirectUri,
    transporterOptions: { agent: oauthHttpsAgent },
  });

  return { client, redirectUri };
}

// Start Google sign-in with a browser-bound, one-time PKCE attempt.
export async function beginGoogleLogin(
  db,
  env = process.env,
  { selectAccount = false, createLoginClient = loginClient } = {},
) {
  const { client } = createLoginClient(env);
  const { codeVerifier, codeChallenge } =
    await client.generateCodeVerifierAsync();

  const state = randomBytes(32).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');
  const browserSecret = randomBytes(32).toString('base64url');

  await createOAuthAttempt(db, {
    stateHash: hash(state),
    service: 'login',
    sessionId: null,
    browserHash: hash(browserSecret),
    sealedVerifier: sealValue(codeVerifier, env.OAUTH_STATE_SECRET),
    nonce,
    expiresAt: new Date(Date.now() + attemptLifetimeMs),
  });

  const authParams = {
    scope: ['openid', 'email', 'profile'],
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  };

  if (selectAccount) {
    authParams.prompt = 'select_account';
  }

  const url = client.generateAuthUrl(authParams);

  return { url, browserSecret };
}

// Exchange a one-time callback for a verified Live session.
export async function finishGoogleLogin(
  db,
  { code, state, browserSecret },
  env = process.env,
  {
    createLoginClient = loginClient,
    verifyIdToken = verifyGoogleLoginIdToken,
  } = {},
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
    logRejectedLogin('attempt_invalid', { code: 'INVALID_CALLBACK_PARAMS' });
    throw new LoginRejectedError('Google login attempt is invalid.', 'attempt_invalid');
  }

  const { client, redirectUri } = createLoginClient(env);
  const attempt = await consumeOAuthAttempt(db, {
    stateHash: hash(state),
    service: 'login',
    sessionId: null,
    browserHash: hash(browserSecret),
  });

  if (!attempt) {
    logRejectedLogin('attempt_invalid', { code: 'ATTEMPT_NOT_FOUND_OR_EXPIRED' });
    throw new LoginRejectedError('Google login attempt is invalid.', 'attempt_invalid');
  }

  let codeVerifier;

  try {
    codeVerifier = openValue(attempt.sealed_verifier, env.OAUTH_STATE_SECRET);
  } catch (error) {
    logRejectedLogin('attempt_invalid', error);
    throw new LoginRejectedError('Google login attempt is invalid.', 'attempt_invalid');
  }

  let idToken;

  try {
    idToken = await exchangeCodeForIdToken(client, {
      code,
      codeVerifier,
      redirect_uri: redirectUri,
    });
  } catch (error) {
    logRejectedLogin('token_exchange', error);
    throw new LoginRejectedError('Google login could not be completed.', 'token_exchange');
  }

  let identity;

  try {
    identity = await verifyIdToken(idToken, attempt.nonce, env);
  } catch (error) {
    logRejectedLogin('identity_check', error);
    throw new LoginRejectedError('Google identity could not be verified.', 'identity_check');
  }

  try {
    return await establishLiveSession(db, identity, undefined, env);
  } catch (error) {
    if (error instanceof LiveAccountNotAllowedError) {
      logRejectedLogin('not_allowlisted', error);
      throw new LoginRejectedError(
        'Google account is not allowed for Live Mode.',
        'not_allowlisted',
      );
    }

    throw error;
  }
}
