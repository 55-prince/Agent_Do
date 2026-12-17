# AgentDo

AgentDo is a custom-agent assistant for assigned documents, Gmail, and Google Calendar. One agent serves each chat. Reads run through MCP tools; sending mail and booking meetings require inline human-approval cards. Anonymous Demo Mode uses isolated fictional data and simulated writes. [Requirements](PRD.md), [architecture](ARCHITECTURE.md), and [actual progress](IMPLEMENTATION_PROGRESS.md) provide more detail.

**Live Deployment:** [https://agentdo.onrender.com/](https://agentdo.onrender.com/) (Render free tier may take ~30–50 seconds to wake on cold start)

## Reviewer guide

Reviewer Google credentials are shared privately. No password, API key, or OAuth secret belongs in this repository.

### Demo Mode: no Google account needed

1. Open [https://agentdo.onrender.com/](https://agentdo.onrender.com/) (or the local frontend URL) and select **Try Demo Mode**.
2. Use the default multi-tool agent and the fictional prompt buttons on **Chat**. Demo starts with fictional emails, Calendar events, and sample documents.
3. Review the inline approval cards. Approved email sends and bookings update only the private Demo workspace; no Google write occurs.
4. Use **Reset Demo** in the workspace card to restore the sample data. Reset ends the previous Demo session and starts a fresh one.

### Live Mode: dedicated Google test account

1. Select **Sign in with Google** and use the approved test-account credentials supplied privately. This signs in with identity scopes only. The account must be in `LIVE_TEST_EMAIL_ALLOWLIST` and, while Google OAuth is in Testing mode, on the Google consent screen's test-user list.
2. Open **Integrations** or **Account & Usage**. Select **Connect Gmail** and **Connect Google Calendar** separately and complete each Google permission screen. One failed connection does not block the other.
3. For each connected service you want AI to process, tick its consent checkbox and select **Allow AI processing**. A Google connection, AI processing consent, agent permission, and approval of a proposed write are four separate decisions. Live private data also needs a verified, model-specific entry in `AI_PROVIDER_DATA_POLICIES_JSON`.
4. Open **Documents**. Drop or choose a PDF or Markdown file and select **Upload document**. Wait for its processing status; unreadable PDF pages are listed. Uploaded files remain private and unavailable to agents until assigned.
5. Open **My Agents** and select **Create agent**. Enter a name and instructions. Enable only the needed switches: **Read Gmail**, **Propose email**, **Read Calendar**, **Propose bookings**, and **Search documents**. All start disabled. When document search is enabled, choose files in **Assigned documents** using search or Select all/Deselect all, then select **Save agent**. Edit the agent later to change permissions or assignments.
6. Select **Start chat** on that agent, or open **Chat** and choose it for a new conversation. One agent stays fixed for the conversation. Ask it to search mail, inspect availability, and answer from assigned files; document answers include filename and page or section citations.
7. Review the full email or Calendar approval card before **Approve** or **Reject**. A confirmed booking may produce a separate confirmation-email card, which requires another approval. If an action is **Unconfirmed**, verify its outcome in Google before attempting a new action.
8. **Account & Usage** shows remaining daily allowances. **Disconnect** removes only AgentDo's saved access for the selected Google service; it does not revoke the grant in Google Account settings. **Sign out** ends the AgentDo session.

If Google blocks reviewer access or requires device verification, use Demo Mode for the complete simulated workflow. Never share the Live test-account password through README, source control, or public issue comments.

## Key Features

- **Custom Agents & Scoped Tools:** Create agents with per-tool toggles (`gmailRead`, `gmailSend`, `calendarRead`, `calendarCreate`, `documentSearch`), custom instructions, and explicitly assigned PDF/Markdown documents.
- **Workspace & Chat UX:** Optimistic prompt rendering, prompt-derived conversation titles, three-dot conversation menu (`Rename` / `Delete`), compact sidebar quota card, draggable sidebar/chat width slider (`210px–420px`), SSE keepalive + instant Stop cancellation, and Markdown/table rendering with linked document citations.
- **Human-in-the-Loop Approvals:** Calendar bookings and Gmail sends produce immutable, payload-hashed approval cards anchored directly inline with the turn (`runId`) that proposed them, displaying execution outcomes clearly at the top of each card.
- **Live Mode & Demo Mode:** Live Mode uses Google identity sign-in (`LIVE_TEST_EMAIL_ALLOWLIST`), separate per-service Gmail/Calendar OAuth & explicit AI-processing consent, and displays signed-in Name/Email on `/account`. Demo Mode seeds 40 fictional emails, 15 relative events, and 3 documents for safe testing without touching Google.

## Screenshots

All screenshots below were captured directly from the deployed Render service ([https://agentdo.onrender.com/](https://agentdo.onrender.com/)) across the signed-out landing screen and anonymous Demo Mode walkthrough (fictional data and simulated external writes; the landing preview card shows illustrative UI text).

| Landing & Demo Entry | Demo Workspace Welcome |
| --- | --- |
| ![AgentDo desktop landing page](docs/screenshots/landing-desktop.png) | ![AgentDo Demo workspace welcome screen](docs/screenshots/demo-welcome.png) |
| Signed-out home screen with **Try Demo Mode** and **Sign in with Google** | Anonymous Demo launcher (`/chats?new=1`) with fictional quick-try prompts |

| Pending Calendar Booking Proposal | Confirmed Booking & Dependent Email Card |
| --- | --- |
| ![Pending Calendar booking approval card](docs/screenshots/chat-approval-pending.png) | ![Confirmed Calendar booking and dependent email proposal](docs/screenshots/chat-approval-confirmed.png) |
| FreeBusy check + inline `HUMAN APPROVAL REQUIRED` Calendar card | Approved booking (`Successful`) triggering a separate Email confirmation card |

| Grounded Document Q&A with Citations | Scoped Agents & Tool Permissions |
| --- | --- |
| ![Grounded document answer with citation pill](docs/screenshots/document-citations.png) | ![My Agents page with tool toggles and assigned documents](docs/screenshots/my-agents.png) |
| Document answer with inline `[1]` citation pill (`Consulting Agreement.md`) | Custom agent configuration (`/agents`) with per-tool switches and assigned files |

| Document Library & Upload | Account & Daily Usage Allowances |
| --- | --- |
| ![Documents library and upload view](docs/screenshots/documents-library.png) | ![Account and daily usage limits](docs/screenshots/account-usage.png) |
| Document upload and searchable library (`/documents`) | Demo workspace status and remaining daily chat/PDF quotas (`/account`) |

## Technology stack

| Layer | Technology |
| --- | --- |
| Frontend | JavaScript ES modules, React and JSX, Vite, Tailwind CSS, React Router, Redux Toolkit, React Redux |
| Backend | Node.js 24, Express, Zod, Server-Sent Events |
| Agent and tools | LangGraph JavaScript, official MCP SDK over a private signed loopback route |
| AI | Gemini, Groq, OpenRouter free-model fallback; Gemini embeddings when policy permits |
| Data | Supabase PostgreSQL, `pg`, pgvector, PostgreSQL text search, private Supabase Storage |
| Documents | PDF.js text extraction and Markdown chunking; unreadable PDF pages are reported |
| Deployment | One Docker image on Render, with cloud-hosted Supabase persistence |
| Verification | Node.js test runner, syntax checker, Vite build, focused Demo integration script |

## Architecture

```mermaid
flowchart LR
  Browser[React + Redux] --> Express[Express API]
  Express --> DB[(Supabase PostgreSQL + pgvector)]
  Express --> Storage[(Private Supabase Storage)]
  Express --> Graph[LangGraph]
  Graph --> AI[Gemini / Groq / OpenRouter]
  Graph --> MCP[Private loopback MCP]
  MCP --> Google[Gmail + Calendar REST]
  MCP --> DB
```

`frontend/src/main.jsx` starts React and `frontend/src/App.jsx` defines pages. `backend/src/index.js` starts Express; `backend/src/app.js` mounts APIs and serves the built frontend. One Docker container runs the app. Supabase persists all records and original files independently of that container.

### Browser request

```mermaid
sequenceDiagram
  participant Browser
  participant API as Express route
  participant Session as PostgreSQL session
  participant Service
  Browser->>API: Cookie + request
  API->>Session: Verify session and workspace
  API->>Service: Validated input
  Service->>Session: Scoped query or transaction
  Service-->>Browser: JSON or SSE events
```

Mutations check Origin and CSRF. The HttpOnly cookie carries the session; Redux holds only display state and the CSRF token, never Google credentials or raw session tokens.

### LangGraph and MCP

```mermaid
flowchart LR
  Chat[Chat request] --> Reserve[Reserve usage + run]
  Reserve --> Graph[LangGraph reason step]
  Graph --> Model[Eligible AI provider]
  Model --> Graph
  Graph -->|Tool call| Client[MCP client]
  Client -->|Signed short-lived scope| Server[Loopback MCP server]
  Server --> Check[Recheck session + permissions]
  Check --> Tool[Read or save proposal]
  Tool --> Graph
  Graph --> Save[Save transcript + stream SSE]
```

The scope binds the session, workspace, chat, agent, and run. Tool arguments use Zod validation. Tool results are untrusted data. The model cannot call the approved-write execution path.

### AI fallback

```mermaid
flowchart LR
  Class[Classify content] --> Eligible{Eligible provider?}
  Eligible -->|No| Stop[Safe error]
  Eligible -->|Yes| Gemini[Gemini free]
  Gemini -->|Temporary failure before output| Groq[Groq free allowance]
  Groq -->|Temporary failure before output| Router[OpenRouter free router]
  Gemini -->|Success| Answer[Answer]
  Groq -->|Success| Answer
  Router -->|Success| Answer
```

Only exact server-authored Demo prompts with the unchanged sample agent and fictional history qualify as fictional. Arbitrary user text is private. Live private content requires an explicitly verified policy entry (`verified: true`, `allowPrivate: true`, matching `model`) in `AI_PROVIDER_DATA_POLICIES_JSON` for each enabled provider (`gemini`, `groq`, `openrouter`) and otherwise fails closed. Each provider also supports optional backup free API keys (`GROQ_API_KEY_2`, `GROQ_API_KEY_3`, `GEMINI_API_KEY_2`, `OPENROUTER_API_KEY_2`, etc.) with per-key cooldowns so `HTTP 429` rate limits immediately fail over to the next backup key or eligible provider. Fallback stops after visible output or an action proposal. The application restricts model IDs to reviewed free defaults and rejects paid-usage configuration.

### Live and Demo

```mermaid
flowchart TB
  Choice[Choose mode] --> Live[Google sign-in]
  Choice --> Demo[Anonymous Demo session]
  Live --> Grants[Separate Gmail / Calendar grants]
  Demo --> Fiction[Private fictional workspace]
  Grants --> Common[Shared agent + MCP + approval flow]
  Fiction --> Common
  Common -->|Live approved write| Google[Google REST]
  Common -->|Demo approved write| DemoDB[Demo tables]
```

Demo seeds 40 emails, 15 relative-date events, three documents, and a multi-tool agent. Reset restores sample data and rotates the session. Demo never calls Gmail or Calendar APIs. Google Disconnect removes only the selected local grant; it does not revoke Google's authorization.

### Approval and recovery

```mermaid
flowchart LR
  Proposal[Immutable saved proposal] --> Card[Approval card]
  Card -->|Reject| None[No write]
  Card -->|Approve| Claim[Atomic claim + lookup ID]
  Claim --> Recheck[Permission, grant, availability]
  Recheck --> Dispatch[One Google or Demo write]
  Dispatch -->|Confirmed booking| Email[Separate email approval]
  Dispatch -->|Timeout| Lookup[Find event ID or Message-ID]
  Lookup -->|Still uncertain| Stop[Unconfirmed; stop]
```

Duplicate clicks cannot claim a second execution. Calendar checks FreeBusy and uses the same persisted ID for a limited safe retry. Gmail checks Sent by Message-ID and never automatically resends an uncertain email. A confirmation email proposal follows only a confirmed booking.

### Document upload and retrieval

```mermaid
flowchart LR
  Upload[PDF or Markdown] --> Storage[Private original]
  Upload --> Extract[PDF.js pages / Markdown sections]
  Extract --> Chunks[Overlapping chunks]
  Chunks --> Embed[Eligible Gemini embeddings]
  Embed --> Vector[(pgvector)]
  Chunks --> Text[(PostgreSQL text search)]
  Search[MCP document_search] --> Filter[Workspace + agent assignments]
  Filter --> Vector
  Filter --> Text
  Vector --> Fuse[Reciprocal Rank Fusion]
  Text --> Fuse
  Fuse --> Cite[Filename + page/section citations]
```

Unreadable PDF pages are reported and skipped. The current image does not include OCR; scanned-only PDFs may fail. When both `pgvector` embeddings (`gemini-embedding-001` or `gemini-embedding-2`) and PostgreSQL full-text search are available, retrieval runs both in parallel and merges results using Reciprocal Rank Fusion (`1 / (60 + rank)`), with text search seamlessly serving un-embedded or fallback queries. Deleted or unassigned documents are removed from future retrieval and model context.

### Conversation memory

```mermaid
flowchart LR
  Full[Full PostgreSQL transcript] --> Recent[Newest 10 turns]
  Full --> Older[Older authorized turns]
  Older --> Summary[Bounded rolling summary]
  Recent --> Check[Recheck source access]
  Summary --> Check
  Check --> Prompt[Model context]
  Check -->|Revoked| Exclude[Exclude turns / invalidate summary]
```

Approvals and execution states remain separate from conversational memory. If summary generation fails, authorized recent turns continue to work.

### Data and file storage

```mermaid
flowchart LR
  Repos[Express repositories] --> PG[(Supabase PostgreSQL)]
  PG --> Sessions[Sessions / users / workspaces]
  PG --> Work[Agents / chats / actions / usage]
  PG --> Docs[Documents / chunks / vectors]
  PG --> Demo[Demo emails / events]
  Repos --> Bucket[(Private Supabase Storage)]
  Docs -. Storage key .-> Bucket
```

## Local setup

1. Install Node.js 24 and run `npm ci` at the repository root.
2. Copy `.env.example` to ignored `.env.local`. Populate development Supabase, private Storage, cryptographic secrets, three Google OAuth clients, and eligible free AI keys. The template lists every setting. Do not put secrets in frontend variables or Git.
3. Use a private Storage bucket matching `SUPABASE_DOCUMENT_BUCKET`. `npm run db:migrate` previews `db/migrations/001_initial.sql` and `002_action_privacy.sql`. Apply only to an explicitly approved development database with the runner's confirmation; do not reapply migrations blindly.
4. Register `{APP_BASE_URL}/auth/google/login/callback` for identity and `{APP_BASE_URL}/auth/google/connections/gmail/callback` and `/calendar/callback` for the separate tool clients. For local development, `APP_BASE_URL=http://localhost:3000`; Vite on port 5173 proxies `/auth`, `/api`, and `/healthz`. In Render use the HTTPS public origin and update all redirect URIs. Google OAuth Testing mode allows approved test accounts only.
5. Start `npm run dev:backend` and `npm run dev:frontend` in separate terminals and open Vite's URL, normally `http://localhost:5173`. For production-style local serving, run `npm run build`, then `node --env-file=.env.local backend/src/index.js` from the root and open `http://localhost:3000`. `npm start` is for environments such as Render that already supply environment variables.

`DATABASE_SSL=true` keeps certificate verification enabled for Supabase; Docker includes `backend/certs/prod-ca-2021.crt`. Google processing consent is separate for Gmail and Calendar and separate from each write approval. Private Live AI processing requires an explicitly verified policy in `AI_PROVIDER_DATA_POLICIES_JSON`.

### Environment configuration

Copy [.env.example](.env.example) to `.env.local` for local work. Supply secrets in the Render dashboard for deployment. The template contains all names and sample non-secret defaults; keep real values out of Git and frontend code.

| Variables | Purpose |
| --- | --- |
| `NODE_ENV`, `PORT`, `APP_BASE_URL`, `TRUST_PROXY` | Runtime mode, Express port, public app origin used for OAuth callbacks, and Render proxy trust. Production uses an HTTPS `APP_BASE_URL`. |
| `DATABASE_URL`, `DATABASE_SSL` | Supabase PostgreSQL connection and verified TLS. The public CA file is packaged at `backend/certs/prod-ca-2021.crt`. |
| `DATABASE_MIGRATION_URL`, `DATABASE_MIGRATION_CONFIRM` | Separate, explicitly approved migration access and confirmation; ordinary startup does not apply migrations. |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_DOCUMENT_BUCKET` | Supabase project, server-only Storage credential, and private original-document bucket. |
| `GOOGLE_LOGIN_CLIENT_ID`, `GOOGLE_LOGIN_CLIENT_SECRET` | Identity-only Google OAuth client. |
| `GOOGLE_GMAIL_CLIENT_ID`, `GOOGLE_GMAIL_CLIENT_SECRET` | Separate Gmail OAuth client used only after **Connect Gmail**. |
| `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` | Separate Calendar OAuth client used only after **Connect Google Calendar**. |
| `LIVE_TEST_EMAIL_ALLOWLIST`, `GOOGLE_REQUEST_TIMEOUT_MS` | Approved Live test accounts and bounded Google requests. |
| `OAUTH_STATE_SECRET`, `OAUTH_TOKEN_ENCRYPTION_KEY`, `MCP_SIGNING_SECRET`, `DEMO_ABUSE_HMAC_KEY` | Independent server-only signing, encryption, internal MCP authorization, and Demo abuse-protection secrets. |
| `SESSION_TTL_SECONDS`, `DEMO_SESSION_TTL_SECONDS`, `MCP_TOKEN_TTL_SECONDS` | Live session, Demo session, and short-lived MCP authorization lifetimes. |
| `AI_PRIMARY_PROVIDER`, `AI_FALLBACK_PROVIDERS` | Provider order, normally Gemini, Groq, OpenRouter. |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, optional numbered backup keys | Server-only free-provider credentials. No paid usage is enabled. |
| `GEMINI_CHAT_MODEL`, `GROQ_CHAT_MODEL`, `OPENROUTER_CHAT_MODEL`, `GEMINI_EMBEDDING_MODEL`, `GEMINI_EMBEDDING_DIMENSIONS` | Reviewed free chat models and the separate embedding model/dimension. |
| `AI_PROVIDER_DATA_POLICIES_JSON`, `AI_ALLOW_PAID_USAGE` | Per-model privacy eligibility for private data; paid usage stays `false`. Unknown or disallowed data fail closed. |
| `AI_MAX_RETRIES`, `AI_REQUEST_TIMEOUT_MS`, `AI_PROVIDER_COOLDOWN_SECONDS`, `AI_STEP_DEADLINE_MS` | Bounded AI retries, timeouts, and provider cooldown. |
| `AI_GLOBAL_DAILY_REQUEST_LIMIT`, `AI_GLOBAL_DAILY_TOKEN_LIMIT`, `LIVE_CHAT_DAILY_LIMIT`, `DEMO_CHAT_DAILY_LIMIT`, `LIVE_REQUESTS_PER_MINUTE`, `DEMO_REQUESTS_PER_MINUTE`, `MAX_TOOL_CALLS_PER_REQUEST`, `MAX_AGENT_ITERATIONS`, `DEMO_CREATIONS_PER_DAY`, `OAUTH_STARTS_PER_DAY` | Persistent application, workspace, request, tool, and OAuth safety limits. |
| `LIVE_PDF_DAILY_PAGE_LIMIT`, `DEMO_PDF_DAILY_PAGE_LIMIT`, `LIVE_PDF_MAX_BYTES`, `DEMO_PDF_MAX_BYTES`, `MARKDOWN_MAX_BYTES` | Upload and processing limits. |
| `MCP_DIAGNOSTIC_TOOL_ENABLED` | Optional internal diagnostic read tool; leave disabled for ordinary deployment. |

`MCP_PORT`, `GOOGLE_CONTENT_RETENTION_SECONDS`, `AI_GLOBAL_DAILY_COST_LIMIT`, and `OCR_*` appear in the template but are not active controls in this build. MCP uses the private `/internal/mcp` route; this Docker image has no OCR runtime. Do not rely on those placeholder settings to enforce retention, cost, or OCR behavior.

### Exact Google callback URLs

Register these three redirect URIs with their respective OAuth clients. Replace the origin with the HTTPS Render service URL for production; keep the paths unchanged.

| Client | Local callback | Production callback |
| --- | --- | --- |
| Identity | `http://localhost:3000/auth/google/login/callback` | `https://<your-render-host>/auth/google/login/callback` |
| Gmail | `http://localhost:3000/auth/google/connections/gmail/callback` | `https://<your-render-host>/auth/google/connections/gmail/callback` |
| Calendar | `http://localhost:3000/auth/google/connections/calendar/callback` | `https://<your-render-host>/auth/google/connections/calendar/callback` |

## Verification

```powershell
npm run check:syntax
node --test tests/*.test.js
npm run build
npm run check:database
```

`npm run check:syntax` checks JavaScript syntax across the workspace; `node --test tests/*.test.js` runs the mocked and local test suite; `npm run build` bundles the Vite React frontend; and `npm run check:database` runs a read-only `SELECT 1`. On an approved development Supabase project with eligible free AI keys, the isolated fictional workflow can be run with:

```powershell
$env:RUN_DEMO_INTEGRATION='1'
node --env-file=.env.local tests/demoIntegration.js
```

It creates its own Demo session, runs sample prompts through real AI and MCP, approves simulated writes, checks citations and persistence, and resets its workspace. It never sends real Gmail or creates real Google events. See [progress](IMPLEMENTATION_PROGRESS.md) for actual results and limitations.

### Final audit results (December 10, 2026)

| Check | Result |
| --- | --- |
| `npm run check:syntax` | Passed: 99 JavaScript files. |
| `node --test tests/*.test.js` | Passed: 47 tests, 0 failed, 0 skipped. These checks use mocks or local fixtures; they are not proof of a live Google or Supabase workflow. |
| `npm run build` | Passed: 382 Vite modules. Vite emitted a nonfatal React Router `use client` directive warning. |
| In-process Express HTTP smoke | Passed: `/healthz` and built frontend routes returned 200; unknown `/api` route returned 404; `X-Powered-By` was absent. Session authentication could not be checked because the database was unreachable from this shell. |
| `npm run check:database` | Blocked: Supabase hostname resolution returned `ENOTFOUND` in this environment. No database writes were made. |
| Docker image build | Not run: Docker Desktop's Linux engine was unavailable. |
| Real AI, Google, and end-to-end Demo calls | Not rerun in this audit. Earlier development observations are recorded in [implementation progress](IMPLEMENTATION_PROGRESS.md); deployed Render behavior is still unverified. |

**Current limits:** This image supports text extraction and reports unreadable PDF pages; it does not run OCR. Live Google access is limited by the OAuth test-user list and Live allowlist while the Google app is in Testing mode. Private content requires explicit verified AI-provider policy configuration. Free Render resources and provider quotas can interrupt or delay requests; verify these on the deployed service.

## API endpoints

| Area | Routes |
| --- | --- |
| Identity | `GET /auth/google/login`, `GET /auth/google/login/callback` |
| Tool OAuth | `POST /auth/google/connections/:service/start`, `GET /auth/google/connections/:service/callback` |
| Session | `GET /api/session` (auth, mode, CSRF, Live user name/email), `GET /api/session/usage`, `POST /api/session/logout` |
| Google connections | `GET /api/google/connections`, `PUT /api/google/connections/:service/consent`, `DELETE /api/google/connections/:service` |
| Agents | `GET /api/agents`, `GET /api/agents/:id`, `POST /api/agents`, `PUT /api/agents/:id` |
| Chats | `GET /api/chats`, `GET /api/chats/:id`, `POST /api/chats`, `PATCH /api/chats/:id`, `DELETE /api/chats/:id`, `POST /api/chats/:id/messages` (SSE) |
| Actions | `GET /api/actions/chats/:chatId`, `POST /api/actions/:id/approve`, `/recover`, `/reject` |
| Documents | `GET /api/documents`, `GET /api/documents/:id/file`, `POST /api/documents`, `POST /api/documents/:id/retry`, `DELETE /api/documents/:id` |
| Demo | `POST /api/demo/start`, `GET /api/demo/prompts`, `POST /api/demo/reset` |
| Internal | `POST /internal/mcp` (loopback and signed scope), `GET /healthz` |

Redux holds `auth`, `agents`, `connections`, `chats`, and `documents` in `frontend/src/store/`. Approval cards are loaded with the active chat. Session changes clear workspace-specific state; temporary form inputs use React state.

## Docker and Render

`Dockerfile` builds Vite and runs Express under Node.js 24 in one image. `.dockerignore` excludes `.env.local`, credentials, Git history, build output, and local dependencies. `render.yaml` defines one free Docker web service with `/healthz`, trusted proxy, database TLS, and paid AI disabled. Supabase persists data independently of Render.

1. In the existing Supabase project, confirm the two SQL migrations are applied and the private document bucket exists. Use the migration runner only for a new, explicitly approved development database; do not reapply migrations to existing data.
2. Connect this repository to Render and create the Docker web service using `render.yaml` or the same Dockerfile settings. Keep the service on the approved free plan.
3. Populate the server-only variables described above in **Render → Service → Environment**. Set `APP_BASE_URL` to the service's final HTTPS origin, `DATABASE_SSL=true`, `TRUST_PROXY=1`, and `AI_ALLOW_PAID_USAGE=false`. Do not upload `.env.local` or put secrets in frontend variables.
4. In the existing Google Cloud project(s), register the three HTTPS callback URLs from the table above on the correct identity, Gmail, and Calendar OAuth clients. Add reviewer accounts to the OAuth test-user list and `LIVE_TEST_EMAIL_ALLOWLIST` while in Testing mode.
5. Deploy and check `/healthz`, then use **Try Demo Mode** to verify a fictional prompt, citation, simulated approval, page reload, and reset. Use approved Google test accounts for Live reads and consent. Confirm any real send or booking only with a dedicated test recipient and explicit approval.

The Docker image and deployed Render workflow were not verified in this audit because Docker Desktop's Linux engine and Supabase DNS were unavailable from the execution environment. Verify Docker build, Render health, private Storage, free AI requests, and OAuth callbacks before submitting the deployment URL.
