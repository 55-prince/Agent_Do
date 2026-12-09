import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import {
  createOAuthAttempt,
  consumeOAuthAttempt,
} from '../repositories/oauthAttemptsRepository.js';
import { verifyGoogleLoginIdToken } from '../integrations/google/verifyIdentity.js';
import {
  establishLiveSession,
  LiveAccountNotAllowedError,
} from './liveSignInService.js';

const attemptLifetimeMs = 10 * 60 * 1000;
const randomValuePattern = /^[A-Za-z0-9_-]{43}$/;

export class LoginRejectedError extends Error {}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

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
  const client = new OAuth2Client(
    env.GOOGLE_LOGIN_CLIENT_ID,
    env.GOOGLE_LOGIN_CLIENT_SECRET,
    redirectUri,
  );

  return { client, redirectUri };
}

function sealVerifier(verifier, secret) {
  const key = createHash('sha256').update(secret).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(verifier, 'utf8'),
    cipher.final(),
  ]);

  return [
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

function openVerifier(sealed, secret) {
  try {
    const [ivText, tagText, encryptedText] = sealed.split('.');
    const key = createHash('sha256').update(secret).digest();
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivText, 'base64url'),
    );

    decipher.setAuthTag(Buffer.from(tagText, 'base64url'));

    return Buffer.concat([
      decipher.update(Buffer.from(encryptedText, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new LoginRejectedError('Google login attempt is invalid.');
  }
}

export async function beginGoogleLogin(db, env = process.env) {
  const { client } = loginClient(env);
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
    sealedVerifier: sealVerifier(codeVerifier, env.OAUTH_STATE_SECRET),
    nonce,
    expiresAt: new Date(Date.now() + attemptLifetimeMs),
  });

  const url = client.generateAuthUrl({
    scope: ['openid', 'email', 'profile'],
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return { url, browserSecret };
}

export async function finishGoogleLogin(
  db,
  { code, state, browserSecret },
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
    throw new LoginRejectedError('Google login attempt is invalid.');
  }

  const { client, redirectUri } = loginClient(env);
  const attempt = await consumeOAuthAttempt(db, {
    stateHash: hash(state),
    service: 'login',
    sessionId: null,
    browserHash: hash(browserSecret),
  });

  if (!attempt) {
    throw new LoginRejectedError('Google login attempt is invalid.');
  }

  const codeVerifier = openVerifier(
    attempt.sealed_verifier,
    env.OAUTH_STATE_SECRET,
  );

  let idToken;

  try {
    const response = await client.getToken({
      code,
      codeVerifier,
      redirect_uri: redirectUri,
    });
    idToken = response.tokens.id_token;
  } catch {
    throw new LoginRejectedError('Google login could not be completed.');
  }

  let identity;

  try {
    identity = await verifyGoogleLoginIdToken(idToken, attempt.nonce, env);
  } catch {
    throw new LoginRejectedError('Google identity could not be verified.');
  }

  try {
    return await establishLiveSession(db, identity, undefined, env);
  } catch (error) {
    if (error instanceof LiveAccountNotAllowedError) {
      throw new LoginRejectedError('Google account is not allowed for Live Mode.');
    }

    throw error;
  }
}
