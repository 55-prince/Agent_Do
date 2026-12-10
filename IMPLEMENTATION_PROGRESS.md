# AgentDo implementation progress

AgentDo is being rebuilt in small, reviewed batches. The earlier implementation is preserved locally on `codex/restart-checkpoint`; its feature and test results do not describe the current application.

## Implemented in the current rebuild

- [x] Node.js 24 npm workspaces for `frontend` and `backend`.
- [x] Basic Express server, health endpoint, and production React asset serving.
- [x] React, Vite, Tailwind CSS, and two basic routes.
- [x] PostgreSQL pool configuration with certificate validation and TLS safeguards.
- [x] Read-only database connection check using the configured development connection.
- [x] Migration runner with an offline plan, checksum ledger, advisory lock, and per-file transactions. Applying migrations requires a separate command and approval.
- [x] Foundation repositories for Google users, Live and Demo workspaces, sessions, and one-time OAuth attempts.
- [x] Internal session and Live sign-in services with random cookie-token material, hashed token storage, CSRF generation, bounded lifetime, Live allowlist gate, and transactional user/workspace/session creation.
- [x] Google login ID-token verifier, production-secure session cookie formatting, and HTTP session, CSRF, and origin middleware. These are not yet mounted on login routes.
- [x] Google login redirect and callback routes with one-time state, nonce, PKCE, browser binding, encrypted verifier storage, safe failure redirects, and production HTTPS enforcement. Gmail and Calendar grants remain separate.
- [x] Current-session and logout APIs, Google login entry point, Redux authentication state, and protected Account navigation. Session tokens remain in HttpOnly cookies; Redux holds only display state and the CSRF value needed for guarded requests.
- [x] Workspace-scoped agent list, detail, create, and full-update API with Zod validation for five permission switches, an 8,000-character instruction limit, no-store responses, and existing session, Origin, and CSRF guards.
- [x] Protected frontend Agents page with a local-state create/edit form, five off-by-default permission switches, Redux agent data, safe API errors, expired-session handling, and guards against duplicate or stale requests.

## Verified

- `npm run check:syntax`: 9 JavaScript files passed.
- `npm run build`: the frontend production build passed.
- `npm run check:database`: `SELECT 1` succeeded against the configured database without changing data.
- Local pool configuration checks passed without making database connections.
- `npm run db:migrate`: offline plan verified after the migration-runner batch; no database connection or SQL execution.
- `node scripts/migrate.js --apply` with empty migration settings: rejected before connecting, as intended.
- Read-only Supabase inspection found the migration ledger, `agentdo.users`, and pgvector. Both recorded migration checksums match the current SQL files; no migration is pending.
- `npm run check:syntax`: 14 JavaScript files passed after the repository batch; all four repository modules imported and exported successfully.
- `npm run check:syntax`: 16 JavaScript files passed after the service batch. Local controlled-client checks passed for token format, hashing, CSRF separation, invalid lifetimes, session lookup and revocation, allowlist rejection, transaction commit, rollback-error preservation, and connection release. No Supabase write was made.
- `npm run check:syntax`: 19 JavaScript files passed after the Google boundary batch. Controlled local checks passed for Google claim and nonce validation, sanitized verification errors, production cookie flags, session-derived workspace ownership, CSRF rejection, and origin rejection. `google-auth-library@11.4.0` installed; npm reported zero vulnerabilities. No real Google login or Supabase write was performed.
- `npm run check:syntax`: 22 JavaScript files passed after the login-flow batch. Controlled local checks passed for redirect scopes, state hashes, PKCE exchange, nonce, browser binding, one-time consumption, session transaction, and cookie flags. An HTTP check confirmed rejected consent clears the browser cookie and sends `no-store` and `no-referrer` headers. No real Google login or Supabase write was performed.
- `npm run check:syntax`: 27 JavaScript files passed after the session UI batch.
- `npm run build`: Vite 8.4.2 compiled 109 modules. Rolldown reported a nonblocking `use client` directive warning from React Router.
- Local mocked Express checks passed for session lookup, safe JSON, logout revocation, duplicate protection at the Redux request boundary, CSRF, trusted Vite origin, untrusted-origin rejection, no-store responses, and expired cookies. No Supabase write was made.
- Local Redux checks passed for session load, API error and retry states, duplicate in-flight logout prevention, and state clearing after logout. An in-process production route check returned React HTML for `/account` and 404 for an unknown API route.
- At the end of the session UI implementation batch, browser refresh, cross-process Vite proxy, and real Google sign-in had not yet been verified. The later checks below supersede that earlier limitation.
- After identity OAuth configuration, presence-only checks confirmed `GOOGLE_LOGIN_CLIENT_ID`, `GOOGLE_LOGIN_CLIENT_SECRET`, `OAUTH_STATE_SECRET`, `LIVE_TEST_EMAIL_ALLOWLIST`, and `DATABASE_URL`. `APP_BASE_URL=http://localhost:3000` generated `http://localhost:3000/auth/google/login/callback`; no secret values were displayed.
- Real local Express and Vite servers started. Direct Express and proxied Vite `/healthz` returned 200; `/account` returned the React HTML from both. `/api/session` without a cookie returned 401 through both. An unknown Express API route returned 404; `X-Powered-By` was absent.
- Through the real Vite proxy, logout requests without a session returned 403 for a hostile or missing Origin and 401 for the trusted local Origin. No session was revoked by these requests.
- The user completed real Google sign-in and sign-out and reported both working. In the browser after logout, directly visiting `/account` returned to Home. A read-only Supabase aggregate for configured test accounts found 3 revoked sessions and 0 active sessions, consistent with successful database revocation. This does not identify which individual browser action created each row.
- The user confirmed that refreshing `/account` while signed in preserved the Live session. This was user-observed browser verification, not an automated browser assertion. Production-style Express serving was verified locally; a deployed Render production login has not been tested.
- `npm install zod@4.6.7 --workspace backend --save-exact`: one package added, 160 audited, zero reported vulnerabilities. `npm run check:syntax`: 30 JavaScript files passed.
- Local mocked HTTP verification passed 15 checks for list, detail, create, update, foreign-workspace 404 responses, invalid IDs, invalid permission values, malformed JSON, denied Origins and CSRF, unauthenticated writes, and no-store headers. After increasing the JSON body limit to 32 KB to accommodate non-ASCII instructions, four focused checks passed for 8,000-character POST and PUT requests, the 8,001-character rejection, and an oversized-body 413. A separate 14-check controller verification covered all five missing or non-boolean permission switches, extra fields, name validation, and the 8,000/8,001-character boundary. No Supabase write or migration was executed.
- `npm run check:syntax`: 32 JavaScript files passed after the frontend agent batch. `npm run build`: Vite 8.4.2 transformed 113 modules and built successfully; the existing React Router `use client` bundling warning remained nonblocking.
- Nine mocked Redux/API checks passed for agent loading, create and edit responses, duplicate-save suppression, logout clearing, session switching, stale list responses, expired-session clearing, and non-JSON errors. A separate mocked check confirmed that opening a fresh form clears the prior save error.
- In a browser against a temporary local mock server, the built Agents page showed a load error and successful retry, empty state, required-name validation, five disabled-by-default switches, creation and editing feedback, persisted switch values after refresh, and the approval/document-access explanations. A production-style check against the real Express app returned the React page for `/agents`, 401 and no-store for an unauthenticated `/api/agents`, and 404 for an unknown API path. The browser test used synthetic in-memory data; no agent create or edit request was sent to Supabase.
- Two additional mocked guards passed: an old request's 401 could not expire a newer session, and agent loads and saves were blocked while logout was pending. After these changes, `npm run check:syntax` again passed 32 files and `npm run build` again passed 113 transformed modules.
- A focused mocked race check passed for a failed save during a pending list request: the stale list response was ignored and loading did not remain stuck. Final `npm run check:syntax` and `npm run build` passed again after this adjustment.

## Still to build and verify

- [x] Confirm that the Account page remains signed in after a browser refresh during an active Live session (user-observed).
- [ ] Manually verify agent creation and editing with an approved test account against the development Supabase database. Document assignments, Gmail and Calendar connections, and later product features remain to build.
- [ ] AI providers, chat, LangGraph, MCP, approvals, and conversation memory.
- [ ] Document upload, extraction, OCR, embeddings, pgvector retrieval, and citations.
- [ ] Session-isolated Demo Mode, usage limits, security tests, and browser tests.
- [ ] Docker, Render deployment, and real external integration checks.

Both protected SQL migrations were already recorded as applied in the configured database. The rebuilt runner did not execute them. Existing cloud data and resources have not been reset or changed.

## Important decisions

- The guided rebuild uses separate `frontend` and `backend` npm workspaces, native JavaScript ES modules, and React JSX.
- The PostgreSQL check uses the existing environment configuration and public CA certificate. It runs only `SELECT 1`; it does not apply migrations or change data.
- Future implementation batches require a proposal and approval before work begins. Routine fixes within an approved batch can be completed without another approval.
- Before public deployment, add OAuth start rate limiting, expired-attempt cleanup, and graceful shutdown of the shared PostgreSQL pool. The development Vite proxy now forwards `/healthz`, `/auth`, and `/api` to Express. Its local origin is permitted only during development with a local `APP_BASE_URL`.
- Frontend navigation checks whether a session exists for display purposes; Express remains the authority for data access and logout. The production HTML fallback is limited to known routes, so missing API paths keep 404 responses.
- The existing `APP_BASE_URL` produces the expected login callback path, and the configured OAuth state secret passed a basic length/diversity check without exposing its value. The identity OAuth client ID and secret are now present locally. The user-reported real login indicates that Google accepted the configured callback; the exact Google Cloud settings were not inspected independently.
- Agent instructions use an application-level 8,000-character cap and a 32 KB JSON body limit so valid non-ASCII instructions fit; the existing PostgreSQL `text` column remains unchanged. Agent SQL always uses the workspace ID from the verified server-side session. Later tool execution must reload current agent permissions so editing or revoking a switch takes effect immediately.
- The agent form keeps unsaved values in React state. Redux holds only the current workspace's saved agent list and request status; it clears on logout or session change and ignores late responses from older requests. Tool write switches describe actions that still require human approval, and document search still requires explicit document assignment.

## Next proposed batch

Propose independent Gmail and Google Calendar account connections, including separate OAuth credentials, status, and revocation behavior, for review before implementation. Apply future SQL migrations only after separate explicit approval.
