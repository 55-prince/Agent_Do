# AgentDo implementation progress

AgentDo is being rebuilt in small, reviewed batches. The earlier implementation is preserved locally on `codex/restart-checkpoint`; its feature and test results do not describe the current application.

## Implemented in the current rebuild

- [x] Node.js 24 npm workspaces for `frontend` and `backend`.
- [x] Basic Express server, health endpoint, and production React asset serving.
- [x] React, Vite, Tailwind CSS, and two basic routes.
- [x] PostgreSQL pool configuration with certificate validation and TLS safeguards.
- [x] Read-only database connection check using the configured development connection.

## Verified

- `npm run check:syntax`: 9 JavaScript files passed.
- `npm run build`: the frontend production build passed.
- `npm run check:database`: `SELECT 1` succeeded against the configured database without changing data.
- Local pool configuration checks passed without making database connections.

## Still to build and verify

- [ ] Database repositories and a migration runner for the existing SQL migrations.
- [ ] Authentication, sessions, Google tool connections, and agent management.
- [ ] AI providers, chat, LangGraph, MCP, approvals, and conversation memory.
- [ ] Document upload, extraction, OCR, embeddings, pgvector retrieval, and citations.
- [ ] Session-isolated Demo Mode, usage limits, security tests, and browser tests.
- [ ] Docker, Render deployment, and real external integration checks.

The protected SQL migrations have not been run by the rebuilt application. Existing cloud data and resources have not been reset or changed.