# AgentDo

AgentDo is a guided rebuild of a custom-agent assistant for documents, Gmail, and Google Calendar. The product requirements and target architecture are in [PRD.md](PRD.md) and [ARCHITECTURE.md](ARCHITECTURE.md). [Implementation progress](IMPLEMENTATION_PROGRESS.md) records what the current code actually supports.

## Current application

The current code provides a basic React interface, an Express health endpoint, production asset serving, and a PostgreSQL connection check. Agent workflows, Google integrations, document retrieval, and Demo Mode are still being rebuilt.

Use Node.js 24 and npm. From the repository root:

```powershell
npm ci
npm run dev:backend
```

In a second terminal:

```powershell
npm run dev:frontend
```

Vite serves the development interface and proxies `/healthz` to Express on port 3000. To serve a production frontend build from Express:

```powershell
npm run build
npm start
```

Open `http://localhost:3000` for the production build. The development Vite URL is printed by `npm run dev:frontend`.

## Checks

```powershell
npm run check:syntax
npm run build
```

For a read-only database connection check, put the existing development connection settings in ignored `.env.local`, then run:

```powershell
npm run check:database
```

This check runs only `SELECT 1`. The pool keeps certificate verification enabled for remote PostgreSQL connections and uses the public CA certificate in `backend/certs/`. The SQL migrations in `db/migrations/` are preserved but the rebuilt migration runner is not available yet. Do not apply migrations to production as part of this check.

Keep credentials and `.env.local` out of Git. The previous implementation is recoverable from the local `codex/restart-checkpoint` branch; that checkpoint is not pushed to GitHub.