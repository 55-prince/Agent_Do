import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  beginGoogleLogin,
  finishGoogleLogin,
  LoginRejectedError,
} from '../backend/src/services/googleLoginService.js';
import { googleLoginController } from '../backend/src/controllers/googleLoginController.js';
import { retryTransientGoogle } from '../backend/src/integrations/google/googleHttpsAgent.js';

const testEnv = {
  APP_BASE_URL: 'http://localhost:3000',
  GOOGLE_LOGIN_CLIENT_ID: 'client-id.apps.googleusercontent.com',
  GOOGLE_LOGIN_CLIENT_SECRET: 'client-secret',
  OAUTH_STATE_SECRET: '0123456789abcdef0123456789abcdef',
  LIVE_TEST_EMAIL_ALLOWLIST: 'allowed@example.com',
};

function createFakeOAuthDb() {
  const attempts = new Map();

  const runQuery = async (sql, params = []) => {
    if (sql.includes('INSERT INTO agentdo.oauth_attempts')) {
      const [
        stateHash,
        service,
        sessionId,
        browserHash,
        sealedVerifier,
        nonce,
        expiresAt,
      ] = params;
      attempts.set(stateHash, {
        service,
        sessionId,
        browserHash,
        sealed_verifier: sealedVerifier,
        nonce,
        expiresAt,
      });
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('DELETE FROM agentdo.oauth_attempts') && sql.includes('RETURNING')) {
      const [stateHash, service, sessionId, browserHash] = params;
      const attempt = attempts.get(stateHash);
      if (
        !attempt ||
        attempt.service !== service ||
        attempt.sessionId !== sessionId ||
        attempt.browserHash !== browserHash ||
        attempt.expiresAt <= new Date()
      ) {
        return { rows: [], rowCount: 0 };
      }
      attempts.delete(stateHash);
      return { rows: [attempt], rowCount: 1 };
    }

    if (sql.includes('INSERT INTO agentdo.users')) {
      return {
        rows: [{ id: 'user-1', google_sub: params[0], email: params[1], name: params[2] }],
        rowCount: 1,
      };
    }

    if (sql.includes('INSERT INTO agentdo.workspaces')) {
      return {
        rows: [{ id: 'ws-1', mode: 'live', user_id: params[0] }],
        rowCount: 1,
      };
    }

    if (sql.includes('INSERT INTO agentdo.sessions')) {
      return {
        rows: [{ id: 'sess-1', workspace_id: params[0], expires_at: params[3] }],
        rowCount: 1,
      };
    }

    return { rows: [], rowCount: 0 };
  };

  return {
    attempts,
    query: runQuery,
    async connect() {
      return {
        query: runQuery,
        release() {},
      };
    },
  };
}

function createFakeClient(getTokenImpl) {
  return {
    async generateCodeVerifierAsync() {
      return { codeVerifier: 'test-code-verifier', codeChallenge: 'test-challenge' };
    },
    generateAuthUrl(params) {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      for (const [k, v] of Object.entries(params)) {
        url.searchParams.set(k, Array.isArray(v) ? v.join(' ') : String(v));
      }
      return url.toString();
    },
    getToken: getTokenImpl,
  };
}

function suppressWarnings(t) {
  const original = console.warn;
  console.warn = () => {};
  t.after(() => {
    console.warn = original;
  });
}

test('beginGoogleLogin omits prompt by default and sets select_account when requested', async () => {
  const db = createFakeOAuthDb();

  const standard = await beginGoogleLogin(db, testEnv);
  assert.equal(new URL(standard.url).searchParams.get('prompt'), null);

  const chooser = await beginGoogleLogin(db, testEnv, { selectAccount: true });
  assert.equal(new URL(chooser.url).searchParams.get('prompt'), 'select_account');
});

test('finishGoogleLogin retries once on transient transport error and issues a live session', async (t) => {
  suppressWarnings(t);
  const db = createFakeOAuthDb();
  let calls = 0;

  const client = createFakeClient(async () => {
    calls += 1;
    if (calls === 1) {
      throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    }
    return { tokens: { id_token: 'mock-id-token' } };
  });

  const started = await beginGoogleLogin(db, testEnv, {
    createLoginClient: () => ({ client, redirectUri: 'http://localhost:3000/auth/google/login/callback' }),
  });
  const state = new URL(started.url).searchParams.get('state');
  const attempt = db.attempts.get(createHash('sha256').update(state).digest('hex'));
  assert.ok(attempt);

  const result = await finishGoogleLogin(
    db,
    { code: 'auth-code-1', state, browserSecret: started.browserSecret },
    testEnv,
    {
      createLoginClient: () => ({ client, redirectUri: 'http://localhost:3000/auth/google/login/callback' }),
      verifyIdToken: async (_token, expectedNonce) => {
        assert.equal(expectedNonce, attempt.nonce);
        return {
          googleSub: 'google-sub-1',
          email: 'allowed@example.com',
          emailVerified: true,
          name: 'Allowed User',
        };
      },
    },
  );

  assert.equal(calls, 2);
  assert.equal(result.user.email, 'allowed@example.com');
  assert.equal(result.workspace.mode, 'live');
  assert.ok(result.session.token);
});

test('finishGoogleLogin maps failure branches to safe diagnostic reasons', async (t) => {
  suppressWarnings(t);

  await assert.rejects(
    () => finishGoogleLogin(createFakeOAuthDb(), { code: '', state: 'bad', browserSecret: '' }, testEnv),
    (err) => err instanceof LoginRejectedError && err.reason === 'attempt_invalid',
  );

  const dbNoRetry = createFakeOAuthDb();
  let tokenCalls = 0;
  const failingClient = createFakeClient(async () => {
    tokenCalls += 1;
    throw Object.assign(new Error('invalid_grant'), {
      status: 400,
      response: { status: 400, data: { error: 'invalid_grant' } },
    });
  });

  const startedA = await beginGoogleLogin(dbNoRetry, testEnv, {
    createLoginClient: () => ({ client: failingClient, redirectUri: 'http://localhost:3000/auth/google/login/callback' }),
  });
  const stateA = new URL(startedA.url).searchParams.get('state');

  await assert.rejects(
    () =>
      finishGoogleLogin(
        dbNoRetry,
        { code: 'bad-code', state: stateA, browserSecret: startedA.browserSecret },
        testEnv,
        {
          createLoginClient: () => ({ client: failingClient, redirectUri: 'http://localhost:3000/auth/google/login/callback' }),
        },
      ),
    (err) => err instanceof LoginRejectedError && err.reason === 'token_exchange',
  );
  assert.equal(tokenCalls, 1);

  const dbAllowlist = createFakeOAuthDb();
  const okClient = createFakeClient(async () => ({ tokens: { id_token: 'mock-id-token' } }));
  const startedB = await beginGoogleLogin(dbAllowlist, testEnv, {
    createLoginClient: () => ({ client: okClient, redirectUri: 'http://localhost:3000/auth/google/login/callback' }),
  });
  const stateB = new URL(startedB.url).searchParams.get('state');

  await assert.rejects(
    () =>
      finishGoogleLogin(
        dbAllowlist,
        { code: 'good-code', state: stateB, browserSecret: startedB.browserSecret },
        testEnv,
        {
          createLoginClient: () => ({ client: okClient, redirectUri: 'http://localhost:3000/auth/google/login/callback' }),
          verifyIdToken: async () => ({
            googleSub: 'sub-other',
            email: 'other@example.com',
            emailVerified: true,
            name: 'Other User',
          }),
        },
      ),
    (err) => err instanceof LoginRejectedError && err.reason === 'not_allowlisted',
  );
});

test('googleLoginController callback redirects provider errors with safe reason codes', async (t) => {
  suppressWarnings(t);
  const controller = googleLoginController(() => createFakeOAuthDb());
  const headers = {};
  let redirectedTo = null;

  await controller.callback(
    {
      headers: {},
      query: { error: 'access_denied' },
    },
    {
      setHeader(name, value) {
        headers[name] = value;
      },
      redirect(url) {
        redirectedTo = url;
      },
    },
    (err) => {
      throw err;
    },
  );

  assert.ok(String(headers['Set-Cookie']).includes('Max-Age=0'));
  assert.equal(redirectedTo, '/?login=failed&reason=oauth_denied');
});

test('retryTransientGoogle retries once on cold socket error without retrying HTTP 4xx', async () => {
  let transientAttempts = 0;
  const recovered = await retryTransientGoogle(async () => {
    transientAttempts += 1;
    if (transientAttempts === 1) {
      throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    }
    return 'ok';
  }, 5);
  assert.equal(recovered, 'ok');
  assert.equal(transientAttempts, 2);

  let httpAttempts = 0;
  await assert.rejects(
    () => retryTransientGoogle(async () => {
      httpAttempts += 1;
      throw Object.assign(new Error('unauthorized'), { response: { status: 401 } });
    }, 5),
    /unauthorized/,
  );
  assert.equal(httpAttempts, 1);
});
