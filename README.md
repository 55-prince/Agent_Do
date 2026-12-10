# AgentDo

AgentDo is a custom-agent assistant for assigned documents, Gmail, and Google Calendar. One agent serves each chat. Reads run through MCP tools; sending mail and booking meetings require inline human-approval cards. Anonymous Demo Mode uses isolated fictional data and simulated writes. [Requirements](PRD.md), [architecture](ARCHITECTURE.md), and [actual progress](IMPLEMENTATION_PROGRESS.md) provide more detail.

## Key Features

- **Custom Agents & Scoped Tools:** Create agents with per-tool toggles (`gmailRead`, `gmailSend`, `calendarRead`, `calendarCreate`, `documentSearch`), custom instructions, and explicitly assigned PDF/Markdown documents.
- **Workspace & Chat UX:** Optimistic prompt rendering, prompt-derived conversation titles, three-dot conversation menu (`Rename` / `Delete`), compact sidebar quota card, draggable sidebar/chat width slider (`210px–420px`), SSE keepalive + instant Stop cancellation, and Markdown/table rendering with linked document citations.
- **Human-in-the-Loop Approvals:** Calendar bookings and Gmail sends produce immutable, payload-hashed approval cards anchored directly inline with the turn (`runId`) that proposed them, displaying execution outcomes clearly at the top of each card.
- **Live Mode & Demo Mode:** Live Mode uses Google identity sign-in (`LIVE_TEST_EMAIL_ALLOWLIST`), separate per-service Gmail/Calendar OAuth & explicit AI-processing consent, and displays signed-in Name/Email on `/account`. Demo Mode seeds 40 fictional emails, 15 relative events, and 3 documents for safe testing without touching Google.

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

Only exact server-authored Demo prompts with the unchanged sample agent and fictional history qualify as fictional. Arbitrary user text is private. Live private content requires an explicitly verified provider policy and otherwise fails closed. Fallback stops after visible output or an action proposal. The application restricts model IDs to reviewed free defaults and rejects paid-usage configuration.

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
  Vector --> Cite[Filename + page/section citations]
  Text --> Cite
```

Unreadable PDF pages are reported and skipped. The current image does not include OCR; scanned-only PDFs may fail. Text search is the retrieval fallback. Deleted or unassigned documents are removed from future retrieval and model context.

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
5. Start `npm run dev:backend` and `npm run dev:frontend` in separate terminals and open Vite's URL. For production-style local serving, run `npm run build`, `npm start`, and open `http://localhost:3000`.

`DATABASE_SSL=true` keeps certificate verification enabled for Supabase; Docker includes `backend/certs/prod-ca-2021.crt`. Google processing consent is separate for Gmail and Calendar and separate from each write approval. Private Live AI processing requires an explicitly verified policy in `AI_PROVIDER_DATA_POLICIES_JSON`.

## Verification

```powershell
npm run check:syntax
node --test tests/*.test.js
npm run build
npm run check:database
```

`npm run check:syntax` checks JavaScript syntax across the workspace; `node --test tests/*.test.js` runs the unit test suite (`chatUi`, `googleLogin`, `documents`, `demoMemory`, and `usage`); `npm run build` bundles the Vite React frontend; and `npm run check:database` runs a read-only `SELECT 1`. On an approved development Supabase project with eligible free AI keys, the isolated fictional workflow can be run with:

```powershell
$env:RUN_DEMO_INTEGRATION='1'
node --env-file=.env.local tests/demoIntegration.js
```

It creates its own Demo session, runs sample prompts through real AI and MCP, approves simulated writes, checks citations and persistence, and resets its workspace. It never sends real Gmail or creates real Google events. See [progress](IMPLEMENTATION_PROGRESS.md) for actual results and limitations.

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

`Dockerfile` builds Vite and runs Express under Node.js 24 in one image. `.dockerignore` excludes `.env.local`, credentials, Git history, build output, and local dependencies. `render.yaml` defines one free Docker web service with `/healthz`, trusted proxy, database TLS, and paid AI disabled. Set all remaining `.env.example` secrets in the Render dashboard; set `APP_BASE_URL` to the HTTPS Render origin and update the three Google callbacks. Supabase persists data independently of Render. Render's free plan has resource and sleep limits; test PDF processing and request timing after deployment. Deployment and real Google writes remain unverified.
