# AgentDo — MVP Architecture

**Status** — Approved. [PRD.md](PRD.md) governs product scope. The product owner explicitly approved migrating the application, tests, and tooling to JavaScript ES modules.

## 1. System layout

AgentDo is one deployable JavaScript ES module application. Express serves the React production build and the browser API on the same HTTPS origin. A private loopback listener in the same process serves MCP. Supabase supplies PostgreSQL and private object storage. Google and the AI providers are outbound integrations.

```mermaid
flowchart LR
    Browser[React browser UI] -->|Same-origin HTTPS| App
    subgraph Deploy[One Render container]
        App[Express UI and API]
        Graph[LangGraph runner]
        AI[AI adapter and fallback policy]
        MCP[Private MCP listener]
        Worker[Document and approval processing]
        App --> Graph
        App --> Worker
        Graph --> AI
        Graph -->|Streamable HTTP| MCP
        Worker -->|Approved execution| MCP
    end
    App --> DB[(Supabase PostgreSQL and pgvector)]
    Graph --> DB
    MCP --> DB
    Worker --> DB
    App --> Storage[Private Supabase Storage]
    Worker --> Storage
    App --> OAuth[Google OAuth]
    MCP -->|Live only| Google[Gmail and Calendar REST]
    AI --> Models[Gemini, Groq, OpenRouter]
    Worker -->|Eligible embedding requests| Embeddings[Gemini embeddings]
```

1. The browser sends a same-origin request with its session cookie. Express resolves the workspace, validates the request, checks usage, and persists the user turn before starting LangGraph. It streams draft text and progress as server-sent events. The saved turn, action records, and document statuses are the source of truth when the browser reconnects.
2. LangGraph loads authorized conversation context and supplies the selected model with the current agent’s permitted tool schemas. It invokes reads and action proposals through MCP, stores normalized tool results, and either returns a grounded answer or pauses the workflow at a saved approval card.
3. The user approves or rejects on a separate authenticated endpoint. The approval handler atomically records the choice. The execution path uses a separate MCP authorization purpose to perform an approved write. A dependent step resumes from its persisted prerequisite and requires a fresh card.
4. One in-process worker loop claims durable approval and document work from PostgreSQL. It starts with the web process, recovers stale work on restart, and uses bounded concurrency. Approval rows and document rows serve as the work records, so there is no separate queue service. Summary generation happens when a chat needs it.

### Public and private routes

| Route group | Interaction |
| --- | --- |
| `/auth/google/login` and `/auth/google/login/callback` | Begin and complete product sign-in. |
| `/api/connections/:service` and `/auth/google/:service/callback` | Read tool status, start consent, finish the matched callback, or disconnect the selected tool. |
| `/api/demo` and `/api/demo/reset` | Create a demo session or rotate the current session after reset confirmation. |
| `/api/agents` and `/api/documents` | Manage agents, permissions and assignments, upload or retry documents, and authorize citation previews and deletion. |
| `/api/chats` and `/api/chats/:chatId/runs` | Create or reopen a chat, submit a deduplicated turn, and stream generation or progress. Read persisted status after reconnect. |
| `/api/actions/:actionId` and `/api/actions/:actionId/decision` | Read status or submit an authenticated approval or rejection. Status reconciliation performs read-only provider calls. |
| `/api/usage` and `/healthz` | Return the current workspace allowances to its session and expose a minimal host readiness check. |
| Loopback `/mcp` | Negotiate the MCP connection, discover tools, and invoke authorized calls using internal tokens. |

## 2. Stack and repository layout

| Layer | Selected technology and dependencies |
| --- | --- |
| Browser | React JSX, Vite, Tailwind CSS, Redux Toolkit and React Redux for shared state, browser `fetch` and SSE |
| Application | Node.js 24 LTS, native JavaScript ES modules, Express with routes, controllers, services, repositories, middleware and configuration modules, Zod runtime validation, Helmet, Multer with strict multipart limits |
| Orchestration | `@langchain/langgraph` for explicit graph nodes and transitions, with durable run state in the application database |
| MCP | Official TypeScript SDK v2 using `@modelcontextprotocol/client`, `@modelcontextprotocol/server`, and `@modelcontextprotocol/node` for stateless Streamable HTTP |
| Authentication and authorization | `google-auth-library` for OAuth and OIDC, `jose` for internal tokens, Node `crypto` for session secrets and AES-GCM token encryption |
| Data | Supabase PostgreSQL with pgvector and native full-text search, `pg` and the `pgvector` adapter, versioned SQL migrations, `@supabase/supabase-js` for private Storage operations |
| Google operations | Node `fetch` with explicit timeouts for Gmail and Calendar REST, Nodemailer’s MIME composer to build email bytes without a mail transport |
| AI | `@google/genai` for Gemini chat and embeddings, Node `fetch` for Groq and OpenRouter’s OpenAI-compatible interfaces, `eventsource-parser` for their SSE streams |
| Documents | `pdfjs-dist` for PDF text and page counts, UTF-8 Markdown ingestion, optional Poppler `pdftoppm` and Tesseract OCR in the container |
| Verification | Vitest, Supertest, Playwright, and a dedicated test PostgreSQL database with pgvector |
| Delivery | One Docker image and Render web service, managed Supabase, npm with a committed lockfile |

Pin and verify compatible package versions during implementation. Model IDs and their free-tier availability are deployment configuration and must pass live capability checks. [Node release status](https://nodejs.org/en/about/previous-releases) · [LangGraph JS overview](https://docs.langchain.com/oss/javascript/langgraph/overview) · [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)

### Database client

**Use `node-postgres` (`pg`) for this MVP.** Approval claims, usage reservations, and tenant-filtered vector searches are central to the project. Parameterized SQL keeps their predicates, constraints, and locking visible. Keep SQL in feature repositories and run each transaction on one checked-out client. Version plain SQL migrations and validate returned records at the use boundary. Do not introduce an ORM. [node-postgres transactions](https://node-postgres.com/features/transactions)

### Repository structure

```text
Agent_Do/
  AGENTS.md
  PRD.md
  ARCHITECTURE.md
  IMPLEMENTATION_PROGRESS.md
  README.md
  .env.example
  package.json
  package-lock.json
  Dockerfile
  render.yaml
  frontend/
    package.json
    index.html
    vite.config.js
    public/
    src/
      main.jsx
      App.jsx
      assets/
      components/
      pages/
      store/slices/
      hooks/
      services/
      utils/
      styles/
  backend/
    package.json
    certs/prod-ca-2021.crt
    src/
      index.js
      app.js
      config/
      controllers/
      routes/
      middleware/
      services/
      repositories/
      integrations/
      mcp/
      workers/
      utils/
  shared/
    contracts/
  db/
    migrations/
  fixtures/
    demo/
  scripts/
    check-syntax.js
    check-database.js
  tests/
    integration/
    e2e/
    support/
```

Use one root npm workspace with separate `frontend/package.json` and `backend/package.json`; create target folders only as their approved features need them. Keep React component state local and use Redux Toolkit for shared authentication, agents, conversations, documents, approvals, and connection state when implemented. Use explicit `.js` paths for relative backend imports and share browser-safe Zod contracts. Vite transforms `.jsx` and builds the frontend into `frontend/dist`. Express serves that build in production. Keep integration and browser tests in `tests/` when introduced.

Current root commands are `npm run dev:frontend`, `npm run dev:backend`, `npm run build`, `npm start`, `npm run check:syntax`, and the read-only `npm run check:database`. The backend development script loads the existing ignored `.env.local`; production receives environment settings from Render. The database uses the configured Supabase PostgreSQL URL, verifies TLS certificates with the public CA in `backend/certs/`, and keeps credentials server-side. The migration runner and deployment files are planned, not yet implemented in the guided rebuild.

## 3. PostgreSQL schema and isolation

Use UUID primary keys, `timestamptz` for instants, and checked enums or text fields for states. A Live workspace belongs to one user. Each Demo workspace belongs to one anonymous session. The workspace is the ownership boundary for all content, including documents, messages, actions, and fixture copies.

```mermaid
erDiagram
    users o|--o| workspaces : owns
    workspaces ||--o{ sessions : authorizes
    workspaces ||--o{ google_connections : connects
    workspaces ||--o{ agents : contains
    workspaces ||--o{ documents : owns
    agents ||--o{ agent_documents : grants
    documents ||--o{ agent_documents : assigned
    documents ||--o{ document_chunks : contains
    agents ||--o{ chats : powers
    chats ||--o{ chat_runs : executes
    chats ||--o{ messages : stores
    chats ||--o| chat_summaries : summarizes
    chat_runs ||--o{ tool_invocations : records
    chats ||--o{ workflows : tracks
    workflows ||--o{ actions : orders
    workspaces ||--o{ demo_emails : isolates
    workspaces ||--o{ demo_events : isolates
```

| Table | Columns and relationships that matter |
| --- | --- |
| `users` | Google `sub` unique, verified email and display name, timestamps. `sub` is the login identity. |
| `workspaces` | `mode` (`live` or `demo`), `user_id` unique for Live and empty for Demo, lifecycle state, `policy_version`, time zone. Reset retires the old demo workspace. |
| `sessions`, `oauth_attempts` | Sessions hold token hash, workspace, expiry, and revocation time. OAuth attempts hold a browser-bound, one-time state, flow provider, session where applicable, sealed PKCE verifier, nonce, and expiry. |
| `google_connections` | Unique `(workspace_id, service)` on Live workspaces only. Google subject, granted scopes, encrypted credentials, access expiry, connection status, and grant version. The version changes when access is replaced, reduced, or revoked. |
| `agents`, `agent_documents` | Agent name, instructions, and five permission flags. Assignment joins `(workspace_id, agent_id)` and `(workspace_id, document_id)` with a unique assignment key. |
| `chats`, `chat_runs` | Chat references its fixed agent. Runs store a unique `(chat_id, client_request_id)`, state, graph progress, iteration and tool budgets, and lease. Use a partial uniqueness constraint to prevent overlapping active generation in the same chat. Waiting for approval holds no generation lease. |
| `messages`, `tool_invocations` | Ordered messages with unique `(chat_id, sequence)`, role, content, citations, and optional run reference. Tool rows use a unique `(run_id, step, tool_call_index)` and hold tool name, normalized arguments and result, state, and timestamps. Persist only the content needed by the user-facing flow. |
| `chat_summaries`, `context_sources` | One current summary per chat with summarized-through sequence and validity. Source rows link a message, tool invocation, or summary to a document or a Google service and grant version. Keep a source’s invalidation marker if its underlying data is physically deleted. Store supporting references separately from text. |
| `workflows`, `actions` | Workflow records chat, run, and current step. Actions record workspace, chat, agent, type, normalized immutable payload and digest, status, prerequisite action, connection or demo scope, approval timestamps, execution lease and attempt marker, lookup identifiers, and result. Unique `(workflow_id, step, revision)` preserves proposal history. A partial unique index allows at most one Pending or Executing action per workflow. |
| `documents`, `document_chunks` | Documents store owner workspace, private storage key, kind, filename, size, status, page counts, skipped pages, lease and processing generation, and embedding model ID. Chunks store page or heading reference, ordinal, extraction method and quality, text, compatible vector, and full-text representation. Cascade assignments and chunks when the document is deleted. |
| `demo_emails`, `demo_events` | Only Demo workspaces. Store seeded and created rows, labels and thread IDs for email, and event times, time zone, and availability state for Calendar. Unique `(workspace_id, action_id)` for writes and a stable fixture ID for seeds. |
| `usage_buckets`, `usage_reservations` | Durable counters keyed by subject, metric, and UTC window. Reservations store a unique operation key, reserved amount, settlement, and expiry where applicable. Subjects cover workspace, anonymous abuse key, and app-wide usage. |

Use composite `(workspace_id, id)` keys and foreign keys for relationships between scoped rows. Use checks or composite mode keys to restrict Google connections to Live and fixtures to Demo. Every scoped query receives workspace identity from server context and includes it in its predicates. PostgreSQL constraints reject cross-workspace relationships even if a caller passes mixed IDs. Index workspace and parent foreign keys, action status and lease, document status and lease, message sequence, normalized demo availability windows, and full-text search. Use JSONB for action shapes, provider results, citations, and page details that vary by type. Keep ownership, statuses, dates, and concurrency keys in typed columns.

Use a private application schema excluded from Supabase’s browser-facing Data API. Separate the migration role from a least-privileged application role. The browser uses the Express API for database and file access. The runtime uses a small TLS connection pool, with the Supabase session pooler where the host needs IPv4. Run migrations through the direct connection when available or a compatible session connection. Record migration checksums and run the migration sequence explicitly before deploying a release. [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres)

## 4. Identity, permissions, and Google integrations

### Google sign-in and independent connections

Use separate Google OAuth clients in separate Google Cloud projects for identity, Gmail, and Calendar. This keeps the grants independently revocable even when they belong to the same Google account. Google can combine grants across client IDs in a single project. Separate projects mean three OAuth client configurations, consent setups, and staging callback registrations. They add configuration and no running application services. [Google cross-client identity](https://developers.google.com/identity/protocols/oauth2/cross-client-identity) · [Google OAuth authorization and revocation](https://developers.google.com/identity/protocols/oauth2/web-server)

- The login client requests `openid`, `email`, and `profile`. The server verifies issuer, audience, nonce, subject, and verified email. Admit only configured Live test accounts for the initial release. Persist the product session and discard identity-flow tokens after sign-in. Use the verified Google subject as the account key.
- Connect starts a server-side authorization-code flow for the selected tool with PKCE, short-lived one-time state bound to the browser and current session, and an allowlisted callback. Request offline access as needed. Bind the connected OAuth subject to the signed-in account. The callback exchanges the code server-side, validates the granted scopes, and updates only the selected connection. Partial grants enable only the operations covered by the returned scopes.
- Encrypt refresh tokens and any persisted access tokens using AES-256-GCM with a unique nonce and associated workspace and service data. Refresh on the server, serialize refresh per connection, and distinguish transient Google errors from confirmed revocation. Grant failures disable the affected operations and show a reconnect control. Disconnect invalidates the local grant and associated memory immediately, attempts upstream revocation, and removes local credentials regardless of the upstream result.
- Use the Google OAuth Testing audience and explicitly add permitted accounts to the integration projects. Document consent warnings, reconnect behavior, and verification requirements. Limit initial Live use to dedicated accounts with fictional, non-sensitive demonstration data. [Google OAuth best practices](https://developers.google.com/identity/protocols/oauth2/resources/best-practices) · [Google app audience](https://support.google.com/cloud/answer/15549945?hl=en)

### Permission and REST mapping

The UI exposes separate boolean controls. The backend filters discovery and rechecks the active agent, ownership, and applicable Google scopes immediately before operation. An OAuth scope may allow more than AgentDo exposes. The server exposes only the operations below.

| Agent permission | MCP tools and Live implementation | Google authorization |
| --- | --- | --- |
| `gmail.read` | Search through `users.messages.list` using `q`, fetch matching messages or threads, and give the model the needed excerpts. | `gmail.readonly` |
| `gmail.send` | Propose an email. The approved execution tool sends a validated MIME message through `users.messages.send`. | `gmail.send`. The executor needs `gmail.readonly` for a Sent lookup after uncertainty. |
| `calendar.read` | List bounded event windows with `events.list` and query availability via `freeBusy.query`. | `calendar.events.readonly` and `calendar.events.freebusy` for the corresponding operations |
| `calendar.create` | Propose a booking. The approved execution tool rechecks availability and calls `events.insert`. Use the connected account’s primary Calendar as the MVP booking target. | `calendar.events.owned` for the primary Calendar and `calendar.events.freebusy` for the required preflight |
| Document search | Query authorized chunks and return citation IDs. | Application document ownership and current agent assignments |

Use the full `https://www.googleapis.com/auth/` prefix for Google tool scopes. For bookings, resolve absolute times and time zone before approval, show the calendar and guests, and include any configured notification behavior in the approved payload. If availability cannot be verified, leave the booking unexecuted. The executor’s availability check, event lookup, and Sent lookup are checks on the specific approved operation. They do not give agents with disabled read permissions arbitrary searches or reveal unrelated data. Cap date ranges and result sizes before sending data to the model. [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) · [Gmail message search](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list) · [Calendar scopes](https://developers.google.com/workspace/calendar/api/auth) · [Calendar availability](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query)

### Migration boundary

Keep REST calls behind mail and calendar interfaces so AgentDo’s own MCP server, authorization, and approvals can remain in place when the upstream connector changes. Before broader external rollout and before Google’s announced **February 1, 2027** requirement applies, validate Google’s official Workspace MCP or CLI route, OAuth verification, data handling, and how approved writes can be reconciled. Google’s current Calendar MCP create schema does not expose a caller-supplied event ID. Do not assume the REST retry contract transfers to that interface. [Google Workspace rollout](https://developers.google.com/workspace/guides/quota-usage-tiers) · [Calendar MCP create schema](https://developers.google.com/workspace/calendar/api/v3/reference/mcp/tools_list/create_event) · [Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools/)

## 5. LangGraph and private MCP communication

Keep the graph small. Load authorized context, request a model step, validate the normalized result, invoke permitted reads or persist an action proposal, then answer or wait. Store graph progress explicitly in `chat_runs`, `tool_invocations`, and `workflows`. A resumed graph starts at the saved transition with saved tool results and remaining budgets. Durable effects are determined by application rows and never by replay of graph or model output.

1. Mount `/mcp` on an HTTP listener bound to `127.0.0.1`. The public Express listener has no route or proxy to it. Keep the internal host and token out of browser responses and logs.
2. The orchestrator mints a short-lived signed token with a private audience, workspace, authenticated session, agent, run, purpose, and expiry. MCP checks the signature and reloads session, agent, workspace, and permissions from PostgreSQL for each protected operation.
3. Use the SDK’s actual initialization, `tools/list`, and `tools/call` over stateless Streamable HTTP. Expose read and proposal tools to the graph. For each call, validate arguments with Zod and reject user-supplied ownership, mode, credential, or approval claims. The server selects the provider from authenticated workspace state.
4. Write executors are outside model discovery. The worker mints an execution-purpose token bound to a claimed action ID and lease. MCP loads the immutable payload from PostgreSQL and verifies the approval, payload digest, current authorization, dependency, mode, and lease before dispatch. The write tool accepts the action ID without letting the caller supply replacement fields.
5. Persist normalized tool results before the next model request. Key the invocation by the saved run step and call ordinal. A model retry starts from the last persisted boundary, and a completed invocation is read from that record. Incomplete read calls may be abandoned after a crash with a user-visible interruption. External writes follow the recovery rules below.

The browser uses the public API to create runs and consume SSE events. A unique client request ID deduplicates a repeated submission. On reconnect, load the persisted messages and current approval or run status. SSE carries provisional text and progress, while the database determines the final reply and action history. [MCP TypeScript Streamable HTTP](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/http.md)

## 6. Approvals, sequential actions, and recovery

### Durable execution

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Rejected: User rejects
    Pending --> Executing: Approve and claim atomically
    Executing --> Successful: Provider result confirmed
    Executing --> Failed: Definitive failure or preflight blocked
    Executing --> Unconfirmed: Outcome could not be established
    Unconfirmed --> Successful: Later lookup confirms exact action
```

- Validate and canonicalize the proposal before presenting its card. Bind it to workspace, chat, agent, operation, applicable Google connection and grant version, and exact payload digest. Include addresses, subject, and body for email. Include target calendar, title, times, time zone, guests, and notification behavior for a booking. Any material edit creates a new proposal and card.
- The authenticated approval endpoint validates the action and performs a conditional `Pending → Executing` update in a transaction. Record the approver, timestamp, and provider lookup ID in that transaction. Duplicate requests return the stored status. Rejection only transitions Pending and creates no side effect.
- Execution claims a bounded lease. Set the dispatch marker with a guarded update under the current lease immediately before the external request. Only a worker that won that update dispatches. Release database locks before network calls. Use the lease or attempt version to guard any final update. A stale executor cannot claim or dispatch a new attempt after losing authority. After interruption, an action with no dispatch marker may be claimed again after rechecks. A marked action starts in read-only reconciliation, even if the process died before sending the request. Disable automatic HTTP-client retries for writes.
- A workflow step is actionable only with a successful prerequisite. When Calendar success is persisted, create the next eligible continuation once by workflow and step. Resume the graph with the confirmed details and propose the dependent email on a new card. A failed, rejected, or unconfirmed event leaves the dependent email on hold. Repeating an approval or resuming the page never bypasses the prerequisite or the second card.

### Calendar REST

Generate the event ID from a high-entropy UUID encoded using Calendar’s allowed alphabet and persist it before `events.insert`. Check availability for the exact proposed interval before the first attempt and again before any permitted retry. Treat the result as a point-in-time check. Another client can book between FreeBusy and insert.

On timeout, look up the event by ID on the same calendar. Confirm that normalized fields match the approved details. A conflict response, missing event, or mismatched event triggers read-only reconciliation with a small bounded lookup budget. An empty first lookup alone does not prove that the write failed. Permit at most one automatic reattempt when there is affirmative evidence that the original attempt was never submitted or was definitively rejected before mutation for a retryable reason, the ID is absent, and the slot is still available. Reuse the same ID. If the original outcome is still in doubt, mark **Unconfirmed** and stop. A conflict found before the first write is a definite failed preflight. Offering a different time requires a fresh approval. [Calendar event IDs and insert](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert) · [Calendar event lookup](https://developers.google.com/workspace/calendar/api/v3/reference/events/get)

### Gmail REST

Generate a unique RFC 822 `Message-ID` from the approved action ID before dispatch. Send base64url-encoded MIME through `users.messages.send`. On timeout or an interrupted dispatch, use the connected mailbox’s read scope to search Sent by that exact header and verify a match. Use bounded read-only checks to allow for search visibility delays. Test that the chosen send path preserves the custom header in the Live test account. If there is no exact match, no mailbox read grant, or the lookup is unavailable, keep **Unconfirmed**. Disable automatic resend. Ask the user to check Sent before requesting a new send with its own approval and action ID. [Gmail send](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send) · [Gmail message search](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list)

The shared status UI distinguishes confirmed failure from an unknown outcome. Refreshing or checking status can reconcile an action with positive evidence. The app never marks success from a model statement or a matching time slot alone.

## 7. Agent-specific documents and RAG

1. **Upload and reserve.** Authenticate and enforce byte limits as the upload arrives. Validate content as PDF or UTF-8 Markdown before storing it. Inspect PDF page count with bounded parsing, then atomically reserve that count before extraction, OCR, or embeddings. Create the Pending metadata row with an opaque workspace and object key before writing to the private Supabase bucket. Release it for processing only after upload succeeds. Retain enough state to clean up a partially completed upload after restart.
2. **Extract and OCR.** Use PDF.js to extract per page. When useful text is missing or below a configured threshold, render only that page with Poppler and run Tesseract under time and memory limits. Run OCR at low concurrency on temporary files with random names and bounded raster dimensions. Record quality warnings and original page numbers. Keep usable text and list any skipped pages. If all pages are unreadable, mark Failed. The supported deployment fallback disables OCR and keeps text extraction, skipped-page reporting, and the same retrieval interface.
3. **Chunk and index.** Keep chunks within page boundaries for PDFs and retain headings for Markdown. Store text, original filename through its document reference, workspace and document ID, page or heading, extraction method, quality, and chunk order. Index text for full-text search as soon as it is usable. Batch eligible Gemini embedding inputs with a single configured model and dimension. Commit only if the document still exists, its processing generation is current, and its workspace is active. `Partially Completed` reports skipped pages or degraded indexing with the reason. Retry processing safely uses a new processing generation and leaves a coherent visible index.
4. **Search and cite.** Resolve the active agent and apply workspace ownership, current document assignments, document search permission, and searchable status in SQL before ranking. Filter by embedding model and dimension, then order by pgvector cosine distance (`<=>`) and limit the result. Start with exact search. Add a cosine HNSW index only after measuring retrieval performance. If embedding is temporarily unavailable for the request, including when the configured provider is ineligible for its data, use PostgreSQL `tsvector` and `tsquery` search with the same access predicates. Chat generation still requires an eligible model. A permanent model change requires re-indexing. Never compare incompatible vectors. [pgvector operators and indexing](https://github.com/pgvector/pgvector)
5. **Ground the response.** Supply bounded excerpts as untrusted tool data with canonical citation IDs. Constrain document citations to retrieved IDs and validate references server-side. Render the original filename and page or Markdown heading. An authenticated preview/download route verifies current access before serving the file and can link to the PDF page. Report where missing, conflicting, or low-confidence evidence limits an answer.
6. **Revoke or delete.** Assignment changes take effect on subsequent queries and context construction. Tombstone a deleted document before cleanup to block retrieval and previews. In one database transaction remove assignments and chunks and invalidate dependent context. Use the retained storage reference to retry private object deletion if Storage is unavailable, then finalize metadata cleanup. An in-flight worker cannot publish chunks for a deleted or superseded document.

The library shows filename, size, upload date, PDF page totals, processed and OCR counts, skipped page numbers, assigned agents, and status. Users can retry and delete. The agent editor provides a searchable selector with individual assignment, Select All, and Deselect All. New uploads require explicit assignment. Enabled search with no assignments reports that no documents are available.

## 8. Conversation memory and revocation

- Persist ordered messages, normalized tool results, and references. On a new turn, select up to 10 authorized recent turns within the context budget. When older turns move out, update the summary incrementally using the unsummarized range. Store a summary cursor and enforce its token limit. Failed summarization leaves the saved history intact and chat proceeds with authorized recent turns.
- Record dependencies for each tool result, assistant turn, and summary. A generated item inherits the source IDs from the context used to generate it. Before every model request, check current assignments, document state, current agent permissions, and Google grant versions for the sources present. Verify affected Live grant health when using saved Google context. If a grant cannot be verified, omit its contents. Carry the applicable privacy classification forward with derived text.
- Increment the workspace policy version on access changes. Invalidate summaries and exclude whole affected turns when necessary. Rebuild from authorized content within budget or omit the summary until it can be rebuilt. Recheck before publishing an in-flight model result. Revocation stops further use, and a stale response cannot be newly saved or included in future contexts.
- Keep the user-facing transcript and workflow status independently from the model context. Retain only required, normalized Live Google data within the applicable terms. Track retention coverage by source, exclude expired content, and purge Google-derived content on disconnect or a known revocation where required. Preserve unaffected messages and permitted status metadata. When content must be cleared, use a placeholder in the transcript. Keep raw Google response bodies ephemeral and out of logs and evaluation fixtures. The broader Live rollout requires explicit data-handling and retention verification. [Google Workspace user data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) · [Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools/)

## 9. AI adapters and fallback

The adapter contract accepts authorized messages, model capabilities, tool schemas, a token limit, and an abort signal. It emits normalized text fragments, complete tool calls, structured results, finish reasons, and available usage. Summaries use the same interface and provider eligibility checks with smaller output limits. Zod validates completed tool arguments and all security-relevant structured output before application logic uses them.

- Select Gemini, then Groq, then OpenRouter by default. Filter by configured model capabilities, key, tier, data eligibility, and cooldown. Use explicit per-provider models. Never change to a paid model or endpoint automatically when paid usage is disabled.
- Switch on quota exhaustion, temporary throttling, timeouts, or temporary provider failures. Respect `Retry-After`, use bounded exponential backoff with jitter, and avoid blocking on a long retry interval when an eligible fallback exists. Use the configured per-attempt timeout, retry cap, cooldown, and a shared deadline for the model step. Reconsider the primary on a later request after cooldown. A refusal or safety restriction is terminal for that attempt and cannot trigger a provider switch to bypass it.
- Only validated, complete calls from a successful model step are actionable. Buffer tool-call fragments and persist the completed step before dispatch. If a stream fails after emitting provisional text, reset that draft before showing a replacement. Resume a fallback using the same authorized checkpoint and completed tool results. Preserve any pending approval and prevent replay of a tool that already ran. Return a clear unavailable response when the eligible chain is exhausted.
- Use an operator-reviewed policy entry for each configured provider, model, tier, and upstream route. Classify requests using the strictest text or source in the context. Treat unknown user input and uploads as private. In the demonstration flow, identify known fictional seed data by its stored provenance and tell reviewers to use fictional, non-sensitive material in prompts and uploads. Only a route reviewed for that input can receive it. Keep any recognized restricted content out of ineligible requests, and block paths that have no eligible provider. Apply the same rule to embeddings, summaries, and fallback. Disclose eligible AI processing to the user and obtain any required consent before sending Google data for AI processing. [Gemini API terms](https://ai.google.dev/gemini-api/terms) · [Google Workspace user data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy)
- For OpenRouter, pin the intended model and approved upstream providers. Restrict routing with provider allowlists and applicable data collection, retention, and price controls. Disable automatic upstream expansion outside the approved route. Where a zero-cost and privacy-compatible route cannot be verified, skip it. [OpenRouter provider routing](https://openrouter.ai/docs/guides/routing/provider-selection)
- Record provider, model, duration, token counts when available, fallback, sanitized failure category, and cooldown status. Keep prompt contents, model transcripts, OAuth values, and API keys out of operational logs.

## 10. Demo Mode, usage, and security

### Demo lifecycle

Create an anonymous cookie-backed session and private Demo workspace. Copy around 40 emails, 15 events, and sample documents from fictional fixtures. Set dates relative to session start in its displayed time zone. Preprocess sample documents with the same extraction and indexing path and copy compatible fixture chunks into the session. Process reviewer uploads through the same live ingestion path and eligibility checks. The provider resolver supplies only demo adapters to a Demo workspace. Demo writes update the corresponding simulated tables and action status in the same PostgreSQL transaction. They participate in later searches and availability checks.

The UI shows a persistent Demo badge, simulation labels, and a confirmed Reset Demo action. Reset rotates the session into a fresh seeded workspace, invalidates the old session, and retires its data. In-flight jobs check that the workspace remains active before saving results. Clean up retired data and objects through the same bounded in-process cleanup. Keep abuse counters independent of the current demo workspace so reset cannot erase them. Live users can explicitly choose Demo after Google setup fails. The two modes keep separate identities and data.

### Usage controls

| Starting limit | Live user | Demo session |
| --- | ---: | ---: |
| Chat requests per day | 50 | 25 |
| PDF pages processed per day | 100 | 50 |
| PDF file size | 20 MB | 10 MB |
| Requests per minute | 10 | 5 |
| Model-requested tool calls per chat request | 10 | 10 |
| Agent iterations per chat request | 5 | 5 |

- Use UTC day and minute windows and show the next reset in the UI. Measure time window and capacity in PostgreSQL. Authenticate first and apply the per-minute policy to user-initiated work. Status reads and transport reconnects have a bounded request limit and consume no chat allowance. Resuming a run does not buy another agent budget.
- Use guarded updates in one transaction for applicable daily and app-wide buckets. Key reservations by operation, such as a chat run or document processing generation. Inspect page count within strict file and parse limits, then reserve the required pages before OCR or embedding. Return the affected limit and reset time on rejection. For bursts include `Retry-After` where appropriate.
- Reserve API capacity before every outbound AI call, including summaries, embeddings, and fallback attempts. Apply app-wide configurable request and token ceilings. If paid usage is separately approved, require a configured cost ceiling and reserve an upper bound using the allowlisted rate. Where usage is known, settle against actual consumption. For ambiguous responses keep the conservative reservation. Use both a hashed anonymous browser identifier and an HMAC of a trusted proxy-derived IP for demo creation and reset throttles. Never use a new demo workspace as the only abuse key.

### Security controls

- Store opaque hashed session tokens with `HttpOnly`, `Secure`, and `SameSite=Lax` production cookies. Rotate sessions on login and demo reset. Check same-origin and CSRF tokens on state-changing requests. Restrict proxy trust to the hosting configuration. Require HTTPS for the public origin.
- Use server-side workspace identity for every request, ownership-filtered parameterized SQL, and private Storage. Scope previews through authorization and serve uploads with safe content handling. Enforce file MIME and byte limits, safe temporary paths, child-process timeouts, and non-executable content. Render model and Markdown output without raw HTML. Treat all document and Google text as untrusted data and enforce the authority to act outside the model.
- Keep credentials, database roles, and auth signing material server-side. Validate configuration at startup, scrub sensitive error details, and monitor failed privileged calls and tenant-isolation regressions. Credential access is limited to Live Google adapters, with explicit Live workspace and connection checks at dispatch. Exercise Demo Mode with a fail-on-call Google transport in tests.

## 11. Environment configuration

The later `.env.example` will contain these groups. Keys, URLs containing credentials, and all model IDs start blank. Hosted secrets belong in the deployment settings. Names below describe the application contract and can be documented without duplicating host-specific values in source.

| Group | Required configuration |
| --- | --- |
| Runtime | `NODE_ENV`, `PORT`, `APP_BASE_URL`, `MCP_PORT`, `TRUST_PROXY` |
| Data | `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `SUPABASE_URL`, server-only `SUPABASE_SECRET_KEY` for Storage, `SUPABASE_DOCUMENT_BUCKET` |
| Security | `OAUTH_STATE_SECRET`, `OAUTH_TOKEN_ENCRYPTION_KEY`, `MCP_SIGNING_SECRET`, `DEMO_ABUSE_HMAC_KEY`, `SESSION_TTL_SECONDS`, `MCP_TOKEN_TTL_SECONDS` |
| Google | `GOOGLE_LOGIN_CLIENT_ID`, `GOOGLE_LOGIN_CLIENT_SECRET`, `GOOGLE_GMAIL_CLIENT_ID`, `GOOGLE_GMAIL_CLIENT_SECRET`, `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `LIVE_TEST_EMAIL_ALLOWLIST`. Compute exact callback URLs from `APP_BASE_URL` and the fixed login, Gmail, and Calendar callback paths. |
| AI policy and budgets | `AI_PROVIDER_DATA_POLICIES_JSON`, `AI_STEP_DEADLINE_MS`, `AI_GLOBAL_DAILY_REQUEST_LIMIT`, `AI_GLOBAL_DAILY_TOKEN_LIMIT`, `AI_GLOBAL_DAILY_COST_LIMIT` when paid usage is approved |
| Retrieval and memory | `GEMINI_EMBEDDING_DIMENSIONS`, `OCR_ENABLED`, `OCR_LANGUAGE`, `OCR_PAGE_TIMEOUT_MS`, `MARKDOWN_MAX_BYTES`, `CHAT_RECENT_TURNS` (10), `CHAT_CONTEXT_TOKEN_LIMIT`, `CHAT_SUMMARY_TOKEN_LIMIT`, `GOOGLE_CONTENT_RETENTION_SECONDS` within the applicable Live policy |
| Workspace limits | `LIVE_CHAT_DAILY_LIMIT`, `DEMO_CHAT_DAILY_LIMIT`, `LIVE_PDF_DAILY_PAGE_LIMIT`, `DEMO_PDF_DAILY_PAGE_LIMIT`, `LIVE_PDF_MAX_BYTES`, `DEMO_PDF_MAX_BYTES`, `LIVE_REQUESTS_PER_MINUTE`, `DEMO_REQUESTS_PER_MINUTE`, `MAX_TOOL_CALLS_PER_REQUEST`, `MAX_AGENT_ITERATIONS`, `DEMO_CREATIONS_PER_DAY`, `DEMO_SESSION_TTL_SECONDS` |

```dotenv
AI_PRIMARY_PROVIDER=gemini
AI_FALLBACK_PROVIDERS=groq,openrouter

GEMINI_API_KEY=
GEMINI_CHAT_MODEL=
GEMINI_EMBEDDING_MODEL=

GROQ_API_KEY=
GROQ_CHAT_MODEL=

OPENROUTER_API_KEY=
OPENROUTER_CHAT_MODEL=

AI_MAX_RETRIES=2
AI_REQUEST_TIMEOUT_MS=30000
AI_PROVIDER_COOLDOWN_SECONDS=60
AI_ALLOW_PAID_USAGE=false
```

Allow missing provider keys at runtime and skip those adapters. The assignment acceptance check still exercises all three integrations with dedicated keys and compatible models. Report unavailable Live or document capabilities clearly. Mode changes require explicit user choice.

## 12. Deployment and two-day implementation order

Use one Render Docker web service in a region close to Supabase. The planned build stage runs `npm run build` for the frontend workspace. The runtime image copies `frontend/dist`, the backend JavaScript source, the public database CA certificate, shared contracts, fixtures, and SQL migrations. It starts `npm start`, which runs `backend/src/index.js` as a non-root user with a public Express listener on `0.0.0.0:$PORT` and the private MCP listener on loopback. Package Poppler and Tesseract for the OCR path and verify a scanned-PDF smoke test on the chosen instance. Use temporary disk only for processing. Restore all durable state from Supabase, and resume queued work and read-only action reconciliation after restart.

Use the Render free instance for the assignment if it meets the rehearsal, and disclose its cold start and idle behavior. Render Free spins down after 15 idle minutes, so processing can pause while the service sleeps and resume when it starts again. Downgrade OCR to the documented text-only path if the deployed instance cannot run it reliably. Configure the host’s HTTPS URL, three Google redirect URLs, a lightweight readiness check, and the deployment secrets. No paid AI usage is enabled by deployment. An always-on host is a later operational option if the owner wants it. [Render web services](https://render.com/docs/web-services) · [Render Free limitations](https://render.com/docs/free)

| Build sequence after approval | End-to-end evidence |
| --- | --- |
| Day 1 | Apply migrations, deploy the basic app, validate provider models and Google callbacks early, and complete limits, sessions, agent setup, real MCP discovery, a cited document answer, and a Demo read plus approved write. |
| Day 2 | Complete independent Live integrations and recovery, sequential approvals, fallback and memory behavior, then exercise OCR, revocation, concurrency, and isolation. Finish the README, run hosted smoke checks, and record the demo. |

Keep exact vector search, one application process, one worker loop, and the bounded recovery paths for the submission. Test the riskiest paths on the actual deployment before recording. Document Google verification and migration limits, the chosen OCR path, cold starts, and the behavior of **Unconfirmed** actions in the README.

## 13. Testing and acceptance

Use unit tests for policies, validators, provider adapters, and recovery decisions. Use integration tests against real PostgreSQL with pgvector for transactions and isolation, mock external calls to force failures deterministically, and test the real MCP protocol over loopback. Use Playwright for browser flows and reload behavior. Keep the test database, demo data, and dedicated Live accounts isolated from real user data.

| Area | Acceptance evidence |
| --- | --- |
| Identity and permissions | Basic Google sign-in makes document Q&A available. Gmail and Calendar connect, disconnect, and fail independently. Revoked or missing scopes and disabled agent permissions block the affected operations. Unauthorized or mis-scoped MCP requests fail. |
| Approvals and recovery | Repeated and concurrent approvals cause one initial dispatch. Exact payload binding and rejection hold. Force Gmail timeout with a Sent match, without a match, and without read scope. Force Calendar timeout with a matching event, a safe same-ID retry, changed availability, or an unresolved outcome. Force a process interruption and reload. Confirm dependent email appears only after proven booking success. |
| RAG and OCR | Exercise text, scanned, mixed, and unreadable PDFs plus Markdown. Check original page citations, authorized cosine retrieval and full-text fallback, assignment changes, disabled search, cross-user denial, deletion, and cleanup after Storage failure. Verify the deployed OCR fallback behavior. |
| Memory and MCP | Validate history ordering, reopening, bounded recent context and summary, summary recall and incremental update, summary failure, revocation across documents and both Google grants, and isolation. Exercise real `tools/list` and `tools/call` and prove model authorization cannot execute a write. |
| Providers | Verify tool calling, structured output and streaming for all three configured integrations with synthetic requests. Simulate Gemini failure to Groq, Groq failure to OpenRouter, all providers unavailable, missing keys, throttling and cooldown recovery, a failed stream, and a safety refusal. Confirm eligible-only routing, no paid path while disabled, no completed tool replay, and embedding outage with text search. |
| Demo and limits | Verify anonymous access, persistent indicator, private sample/upload data, writes visible after reload, changed availability, rejection, reset, and zero calls to real Google APIs. Load-test concurrent daily and global reservations, per-minute limits, and reset or new-session abuse controls. |
| Hosted submission | A reviewer can open the deployed Demo Mode immediately after service startup. Dedicated Google test accounts prove real reads, send, and booking after explicit approval. The video shows a cited document answer, relevant email, Calendar availability, and sequential approvals. The README explains setup, modes, recovery, and release limits. |

## 14. Approved implementation decisions

The product owner approved `node-postgres`, one Render deployment, separated OAuth grants, and database-backed recovery. The approved JavaScript migration retains the official MCP TypeScript SDK for protocol communication from JavaScript. Model and package pins are verified during implementation, and paid usage requires explicit approval.
