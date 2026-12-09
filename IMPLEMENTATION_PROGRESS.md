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

## Still to build and verify

- [ ] Google OAuth login redirects and callback, cookie delivery, registration of session middleware on real routes, and application-level database integration.
- [ ] Authentication, sessions, Google tool connections, and agent management.
- [ ] AI providers, chat, LangGraph, MCP, approvals, and conversation memory.
- [ ] Document upload, extraction, OCR, embeddings, pgvector retrieval, and citations.
- [ ] Session-isolated Demo Mode, usage limits, security tests, and browser tests.
- [ ] Docker, Render deployment, and real external integration checks.

Both protected SQL migrations were already recorded as applied in the configured database. The rebuilt runner did not execute them. Existing cloud data and resources have not been reset or changed.

## Important decisions

- The guided rebuild uses separate `frontend` and `backend` npm workspaces, native JavaScript ES modules, and React JSX.
- The PostgreSQL check uses the existing environment configuration and public CA certificate. It runs only `SELECT 1`; it does not apply migrations or change data.
- Future implementation batches require a proposal and approval before work begins. Routine fixes within an approved batch can be completed without another approval.

## Next proposed batch

Propose the actual Google sign-in OAuth start and callback flow using one-time database state, PKCE, nonce, and browser binding. Mount only reviewed routes, set the session cookie without exposing its token in JSON, and verify the flow with a dedicated fictional test account. Apply future SQL migrations only after separate explicit approval.
