# AgentDo implementation progress

## Delivery checklist

- [x] Approved [PRD](PRD.md) and [architecture](ARCHITECTURE.md)
- [x] Confirmed existing Git repository, Node 24, and package engine and peer constraints
- [ ] Install pinned dependencies, produce lockfile, and verify build
- [ ] PostgreSQL schema, transactional migrations, and isolation checks
- [ ] Demo session, fixture data, custom agents, chat, and approved simulated writes
- [ ] Google sign-in, independent tool connections, Live writes, and provider recovery
- [ ] Document access, PDF and Markdown ingestion, OCR, retrieval, and citations
- [ ] LangGraph, real MCP v2, provider fallback, and permission-aware memory
- [ ] Usage limits, security checks, and acceptance tests
- [ ] Docker image, Render deployment, walkthrough, and Live provider smoke checks

## External checks

- The repository has no Git remote. Render deployment requires an authorized Render deployment path and a repository or container source.
- No Supabase, Google, or AI provider credentials were configured at the initial check. Live services and cloud persistence still require account configuration.
- Docker Desktop's daemon was unavailable at the initial check. The app build and database tests can run independently of the local Docker daemon.
