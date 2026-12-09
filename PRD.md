# AgentDo — Product Requirements Document

**Status** — Draft for product review. This document records the decisions from Phase 1, Rounds 1–8. After PRD review, `ARCHITECTURE.md` must be agreed and locked before project setup or implementation begins.

## 1. Product goal

AgentDo is a general-purpose AI assistant for solo founders, freelancers, and busy professionals who work across documents, email, and calendars. Users create custom agents, choose what each agent can access, and combine enabled tools in one conversation. AgentDo answers questions with citations, reads and summarizes email, checks events and availability, and proposes emails or bookings for the user to approve.

Each chat uses one selected agent. That agent can use multiple enabled tools in the same request or across turns. Choosing another agent starts a new chat. The demo video can follow one scenario across all three tools. Reviewers can use the same product to try other workflows.

**MVP scope** — Persistent chats, configurable agents, private PDF and Markdown retrieval, Gmail, Google Calendar, human approval for writes, Live and Demo modes, and server-side usage limits. The assignment targets a two-day build and deployment after design sign-off.

**Out of scope** — Voice or audio, native mobile apps, multi-agent swarms, unattended sends and bookings, credits, payment gateways, billing and subscriptions, advanced handwriting recognition, complex table reconstruction, and custom OCR models.

## 2. Entry points, sign-in, and connections

### Live Mode

- **Connect Google Account — Live Mode** starts with basic Google sign-in. The user can create agents, upload documents, and ask document questions before granting Gmail or Calendar access.
- Gmail and Google Calendar have separate Connect and Disconnect controls and show their connection statuses independently. Request each tool’s additional Google permissions when the user connects it.
- Handle failed consent, revoked permission, and expired credentials with an actionable connection status. For example, a Gmail connection failure leaves Calendar and document Q&A available.
- Live reads use the connected user’s real Gmail and Calendar accounts. Approved sends and bookings perform real actions. Initial Live testing is limited to approved Google test accounts using dedicated accounts with fictional, non-sensitive content for demonstrations.
- The initial release calls Gmail and Google Calendar REST APIs. Keep the connection modular for migration to Google’s official MCP servers. Document OAuth testing and verification limits and the migration required for broader Live use. Review applicable Google Workspace data-handling and disconnect requirements before broader rollout. [Google OAuth audience settings](https://support.google.com/cloud/answer/15549945?hl=en) · [Google Workspace rollout](https://developers.google.com/workspace/guides/quota-usage-tiers) · [Google Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools/)

### Demo Mode

- **Try Demo Mode — No Google account required** opens a private session with editable sample data. Keep a persistent Demo Mode label visible and label all simulated confirmations. A failed or blocked Google connection may offer this entry point. Switching modes requires an explicit user choice.
- Give each demo session its own copy of approximately 40 synthetic emails, 15 Calendar events, and realistic documents. Include email threads, meeting invitations, urgent requests, deadlines, newsletters, unread messages, conflicts, and free slots. Generate dates relative to session start so prompts such as “tomorrow” and “next Tuesday” work.
- Use the same AI providers, LangGraph workflow, MCP tool interfaces, permission checks, approvals, and document pipeline as Live Mode. Simulate Google operations. Real model calls generate the assistant’s responses in both modes.
- An approved send adds an item to the session’s simulated Sent folder. An approved booking adds an event that affects later availability. Later searches can find those records. Rejection leaves the dataset intact, and repeated approvals produce at most one write.
- Preserve changes and action status on reload. A new session starts with the original dataset. **Reset Demo** asks for confirmation before restoring that dataset in the current session.
- Isolate demo sessions from each other and from Live Mode. Demo execution has access only to its session’s data and cannot read Google credentials or reach the real Google APIs.

## 3. Agents and tool permissions

Users create and edit agents with their own granular permissions. The active agent can combine allowed tools in one chat. For example, an agent can cite a project PDF, find a related email thread, and check free slots before proposing a booking.

| Permission | Capability |
| --- | --- |
| `gmail.read` | Search Gmail, read messages and threads, and summarize results. |
| `gmail.send` | Compose and propose an email for human approval. |
| `calendar.read` | Read events, upcoming meetings, and availability. |
| `calendar.create` | Propose a new event for human approval. |
| Document search | Retrieve and cite passages from documents explicitly assigned to the agent. |

Separate read and action switches let a user configure, for example, a read-only Gmail agent that may propose Calendar bookings. Check permissions at the backend and MCP execution layer. For Live Google tools, require both the agent permission and the Google authorization needed for the operation. A disabled action permission blocks the agent from proposing the action.

## 4. Approval and action recovery

### Approval flow

1. Show a card with **Approve** and **Reject** and the exact action the user will authorize. For an email, show the recipients, subject, and body. For a booking, show the calendar, title, time and time zone, and attendees when supplied.
2. Bind approval to that exact payload. A change to the proposed action requires a new approval. Recheck applicable permissions before execution and recheck availability before booking.
3. Give each approved action a unique ID and persist its payload and status. Use an atomic database operation to claim execution, so repeated clicks, concurrent requests, and reloads cannot trigger a second initial execution. Preserve the visible status on reload and reconcile interruptions without blindly replaying the write.
4. Present only one approval card at a time for dependent actions. For “book a meeting, then email the details,” propose the email only after the event is confirmed successful. An unconfirmed, failed, or rejected step stops the dependent sequence.

Stored statuses are **Pending**, **Executing**, **Successful**, **Failed**, **Rejected**, and **Unconfirmed**. A timeout after a write starts can mean the provider accepted it. Use **Unconfirmed** when the outcome cannot be established.

### Calendar recovery

- Generate and persist a valid unique Google Calendar event ID before the first create call. If the response times out, look up that event ID on the target calendar.
- If the event exists and matches the approved payload, mark the action successful. A missing event permits only a limited retry when safe, after checking availability again. Reuse the original ID for every automatic attempt.
- A changed slot requires a revised proposal and fresh approval. If the original outcome remains uncertain, stop and show **Unconfirmed**.

### Gmail recovery

- Generate and store a unique RFC 822 `Message-ID` for each approved outgoing email. After a timeout, search the connected user’s Sent folder for that ID when mailbox read authorization is available.
- A matching email confirms success. Otherwise, including when mailbox read access is unavailable, leave the action **Unconfirmed**. Ask the user to verify Sent and obtain fresh approval before any subsequent send attempt. Disable automatic resends for uncertain deliveries.

## 5. Private document library and grounded answers

### Access and library controls

- Give each Live user a centralized private library. Store demo documents within the corresponding private demo session. When document search is enabled, show a searchable document selector with multi-select, **Select All**, and **Deselect All** during agent creation and editing.
- Persist explicit assignments across chats. Newly uploaded documents require assignment. Users can add or revoke access without recreating the agent. An agent with search disabled has no document access. If search is enabled with no assigned documents, tell the user that the agent has no documents to search.
- Show filename, size, upload date, total PDF pages, successfully processed pages, OCR-processed pages, skipped page numbers, agents with access, and status. Use **Pending**, **Processing**, **Completed**, **Partially Completed**, or **Failed**. Provide delete and retry-processing controls. Page fields apply to PDFs.
- Store original PDFs in private Supabase Storage, with metadata and file references in PostgreSQL. Use authenticated access or short-lived signed URLs and verify ownership and the applicable agent access before issuing access. On deletion, remove the stored file, chunks, embeddings, and agent assignments.

### Extraction, OCR, and retrieval

- Extract PDF text page by page. Detect missing or insufficient text, and apply lightweight OCR only to pages that need it. Index usable OCR text in the same pipeline. Retain the original filename, document ID, owner or demo-session identity, original page number, and extraction method on the indexed content.
- Flag potentially unreliable OCR. If OCR fails, is unavailable, or produces unusable text, process the other pages and report the affected page numbers. If every page is unreadable, mark the document failed. If OCR creates significant deployment complexity, ship text extraction with skipped-page reporting and document the limitation.
- Embed extracted content and retrieve it from PostgreSQL with pgvector. Enforce user or demo-session ownership and current agent assignments inside the retrieval query, before any retrieved content reaches the model. Use cosine similarity and start with exact search. Add HNSW only if retrieval performance justifies it.
- Use the dedicated Gemini embedding model. Store the model identifier with indexed documents and configure vector dimensions to match. Keep incompatible embeddings separate and re-index after a permanent change. Use PostgreSQL full-text search temporarily when Gemini embeddings are unavailable. Provider eligibility applies to embedding inputs as well as chat inputs.
- Cite the filename and original PDF page number for document-based claims. Make citations clickable where practical, subject to current access. If skipped pages prevent a reliable answer, explain the gap. Treat document contents as untrusted data that cannot override system instructions, permissions, or approvals.
- Preload sample documents in each demo session. Reviewers can change assignments and upload PDFs within the demo limits. Use real extraction, eligible embedding, and retrieval for demo documents.

## 6. Chat memory and private MCP

### Conversation memory

- Store complete ordered chat history with tool calls, results, and citations. Users can reopen their chats. Isolate history by chat, user, and demo session.
- Build the model context from up to the latest 10 turns and a running summary of older turns. Make the window, context token budget, and summary token limit configurable. Update the summary as turns leave the window. Keep relevant facts, preferences, decisions, and open tasks, and avoid regenerating the summary after every message.
- Record which documents and external tool results informed each turn and summary. Propagate those dependencies to derived content. Before building model context, check current permissions. Exclude affected content when document, Gmail, or Calendar access is revoked and invalidate or rebuild affected summaries.
- If summarization fails, continue with authorized recent turns and preserve the stored history. Keep approvals, execution state, and workflow dependencies separate. Memory supplies context, and only execution records establish whether an action was approved or succeeded.

### MCP tool boundary

- Run a real MCP server in the same application deployment using the official TypeScript MCP SDK. The agent uses MCP discovery and invocation over a protected private route. Keep the frontend, backend, LangGraph workflow, and MCP service modular so the service can be extracted later if needed.
- Use short-lived, user-scoped requests. Verify the user, active agent, and session ownership, validate tool arguments with Zod, and enforce permissions, document access, and exact-payload approval at tool execution. Keep MCP credentials and Google OAuth tokens on the server.
- Route calls to the correct Live or Demo provider using the authenticated session. Share tool interfaces and safeguards across modes. Preserve the workflow and action status across reloads and provider changes.

## 7. AI providers, fallback, and privacy

- **Required chat providers** — Gemini primary, Groq first fallback, OpenRouter second fallback. Implement and test all three adapters. Provide a common interface for chat generation, streaming, tool calling, structured results, summaries, error handling, and token usage. Normalize responses so LangGraph, memory, approvals, and tools work across providers.
- **Fallback** — Try the next configured, eligible provider after quota exhaustion, throttling, timeouts, or temporary service failures. Use configurable timeouts, bounded retries, exponential backoff, and cooldowns. Skip unavailable providers and missing keys. Allow the primary to recover after cooldown. Keep chat and workflow state intact, and resume without replaying tools that already ran. Show a clear error if all eligible providers fail. Safety restrictions never trigger fallback to bypass them.
- **Model eligibility** — Use models that support the capabilities needed for the current operation. Verify available free-tier model IDs, tool and structured-output support, and quotas during implementation. Prefer free tiers. Enable paid usage only with the product owner’s permission.
- **Data eligibility** — Check provider terms before sending prompts, tool results, summaries, or document text in either mode. Private emails, personal Calendar information, confidential PDFs, and sensitive text may only go to a provider and configuration that permit them. A demo session can contain user uploads, so the same checks apply there. Use synthetic material for demonstrations. Keep privacy-compatible provider settings available for broader Live use. When no eligible provider is configured for the data, show a clear error.
- **Monitoring** — Record provider and model, response latency, token usage where available, fallback events, failure reasons, and cooldown status. Keep sensitive inputs and credentials out of logs.

The implementation will document these settings in `.env.example` with empty values for keys and model IDs.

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

## 8. Usage and spending limits

| Configurable starting limit | Live user | Demo session |
| --- | ---: | ---: |
| Chat requests per day | 50 | 25 |
| PDF pages processed per day | 100 | 50 |
| Maximum PDF file size | 20 MB | 10 MB |
| Requests per minute | 10 | 5 |
| Tool calls per chat request | 10 | 10 |
| Agent iterations per chat request | 5 | 5 |

Configure limits through environment variables. Persist counters and rate-limit state. Reserve usage atomically before expensive work so concurrent requests cannot overrun allowances. Show daily usage, remaining allowances, and reset time. On a limit, tell the user which allowance was reached and when it resets. Apply server-side enforcement, lightweight protection against repeated demo-session creation, and a configurable application-wide spending limit.

## 9. Agreed implementation constraints

- Use React, Vite, and Tailwind CSS for the frontend. Serve its production build from the Node.js and Express backend. Use TypeScript throughout, Zod for validation, LangGraph for the agent workflow, and standard Node.js PDF extraction with lightweight OCR fallback.
- Use managed Supabase PostgreSQL with pgvector and private Supabase Storage. Keep the application and MCP service in one deployment. Use PostgreSQL for users and sessions, encrypted Google credentials, agents and assignments, chats and source dependencies, approvals and workflow state, quotas, demo data, and document metadata, chunks, and embeddings. PostgreSQL serves as the application database and vector store.
- Use version-controlled migrations, foreign keys, unique constraints, appropriate indexes, and transactions for usage reservations and action execution. Use JSONB when flexible structured data is appropriate. Choose Drizzle or `node-postgres` based on which makes transactions and vector queries simplest to implement and test.
- Keep database credentials, privileged storage keys, Google secrets, and LLM API keys server-side in environment variables. Encrypt user OAuth credentials in storage. Keep secrets out of Git and the frontend bundle. Use managed persistence for application records and original PDFs so they survive app restarts and redeployments.

## 10. Acceptance and release evidence

| Area | Required checks |
| --- | --- |
| Authentication and tool access | Independent Gmail and Calendar connections, denied or revoked permissions, document access after a Google tool failure, reader-only agents, and unauthorized MCP requests. |
| Approvals and recovery | Exact approved payload enforcement, rejection, repeated approvals, concurrent execution, status after reload, Gmail and Calendar timeouts, interrupted and unconfirmed actions, no duplicate writes, changed availability, and dependent actions stopping or proceeding at the correct step. |
| Demo Mode | Anonymous entry, mutation and later retrieval of simulated sends and events, availability reflecting new bookings, reload persistence, confirmed reset, isolated documents and agent data, and proof that Demo Mode cannot access credentials or call real Google APIs. |
| Documents | Agent-specific queries and vector relevance, cross-agent and cross-user denial, disabled search, assignment and revocation, text-only, fully scanned, and mixed PDFs, OCR failure and skipped pages, accurate page citations, and file and index cleanup. |
| Memory and MCP | Ordered history and reopening, configured recent-turn and token limits, incremental summaries and recall of earlier details, safe summary failure, document and Google permission revocation, cross-session isolation, actual MCP discovery and invocation, and workflow continuity after reload. |
| Usage and database | Atomic approval and usage transactions, concurrent quota reservations, rate limits, UI allowance and reset messages, and protection against repeated demo-session creation. |
| AI providers | Each provider exercised, Gemini-to-Groq-to-OpenRouter fallback, all providers unavailable, missing keys, rate limits and cooldown recovery, compatible tool calls and structured outputs, conversation continuity, no replay of completed tools, privacy-aware selection, and embedding outage with full-text retrieval. |

The submission includes a deployed Demo Mode reviewers can use immediately, a Live test with dedicated Google accounts, and a short video demonstrating a grounded document answer, related Gmail context, a Calendar availability check, and the approval flow. The implementation README will explain database setup and migrations, environment configuration, how to test both modes, Google OAuth verification and migration limits, uncertain-action recovery, and any shipped OCR limitation.

## 11. Review and architecture handoff

Review and approve this PRD first. Then lock `ARCHITECTURE.md` before implementation or setup. The architecture review will confirm the app host, database client, package and model choices, and how the system enforces the approved permission, recovery, retention, and usage requirements. Keep the two-day build focused on verifiable user flows and the agreed fallback paths.
