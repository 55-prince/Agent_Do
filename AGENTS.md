# AgentDo — Codex Working Rules & Code Quality Standards

These instructions apply automatically to every task in this repository.

## 1. Collaboration & Pacing
- The user is the architect and final decision-maker. Follow `PRD.md` and `ARCHITECTURE.md`.
- Work strictly one requested slice or task at a time. Never generate large unrequested batches of features without first explaining the plan and getting approval.
- Explain what files were created or changed and why in **simple, plain English** for a JavaScript developer.
- Never ask for, read aloud, log, or commit real secrets, API keys, or `.env.local` values.

## 2. Code Style & Readability (Always Enforce)
- **Write clean, readable code:** Use proper indentation, line breaks, and whitespace. Never pack multiple statements onto one line (e.g. avoid cramped `const a=1;if(x){...return;}`).
- **Follow `.agents/skills/deslop/SKILL.md` while coding:**
  - Avoid unnecessary comments that just restate what code does.
  - Avoid abnormal defensive `try/catch` blocks on already-trusted internal paths.
  - Validate input at the appropriate boundary with Zod. Keep the runtime contract explicit.
  - Prefer shallow nesting and early returns over deep `if/else` trees.
- **Follow `.agents/skills/thermo-nuclear-code-quality-review/SKILL.md` structure rules:**
  - Keep functions small, focused, and easy to scan; split oversized modules instead of letting files sprawl.
  - Avoid scattered one-off conditionals, pass-through wrappers, and duplicated helpers—reuse canonical utilities and keep logic in the layer that owns it.
  - Keep database state transitions, usage reservations, and approval locks atomic in PostgreSQL transactions.

## 3. Mandatory Post-Change Skill Check
Before finishing any implementation or refactor task:
1. Review your `git diff` against `.agents/skills/deslop/SKILL.md` and clean up any AI clutter, cramped formatting, or deep nesting.
2. Run a structural check against `.agents/skills/thermo-nuclear-code-quality-review/SKILL.md` (boundary cleanliness, no unnecessary abstractions, no duplicated logic).
3. Run `npm run check:syntax` and relevant tests, and report exact results honestly.

## 4. Guided Rebuild Workflow

- Rebuild AgentDo progressively under the approved `frontend/` and `backend/` architecture. Preserve all product requirements in `PRD.md`, architectural decisions, and working fixes. After context compaction or a model switch, consult the repository documentation and current code rather than restarting completed work.
- Use native JavaScript ES modules, React JSX, and separate frontend and backend npm workspaces. Use conventional routes, controllers, services, repositories, middleware, and configuration modules when needed. Use Redux Toolkit for appropriate shared frontend state and React state for component-specific concerns.
- Group approximately five logically related tasks into each batch. Do not artificially split trivial related changes into separate approval requests. Reduce batch size for complex work. Do not implement multiple batches or an entire feature independently.
- Before each batch, explain its objective, exact files, each file's responsibility, dependencies, interactions, complete proposed code for new files, relevant diffs for existing files, expected behavior, and verification commands. Wait for explicit user approval.
- After approval, implement only that batch. Explain the execution flow and changed files, report exact verification results and limitations, then stop for review. Handle minor fixes needed to finish the approved batch without separate approval; obtain approval for material changes outside it.
- Keep explanations simple, practical, and educational. Avoid unnecessary abstractions, dependencies, repeated full-repository inspections, and excessive testing of trivial changes. Run focused checks for small changes and comprehensive tests at meaningful integration checkpoints. Do not rebuild or modify completed working modules without approval.
- Preserve existing database configuration, environment variable names, credentials, migration history, security safeguards, and verified integration fixes. Never expose secrets. Obtain explicit approval before cloud migrations, destructive operations, paid services, or changes to production data.
- After each approved implementation batch, update `IMPLEMENTATION_PROGRESS.md` with completed work, verification results, important decisions, limitations, and the next proposed batch. Distinguish implemented behavior from planned requirements and mocked checks from real external verification.

## 5. Function Comments

- Add a short, meaningful purpose comment above each function definition. Explain what it is responsible for in plain English.
- Add comments inside functions only for important security checks, complex logic, or non-obvious decisions. Do not comment every line or restate straightforward code.
- Use meaningful names and keep comments concise. Preserve essential validation, authorization, and error handling while avoiding unnecessary helpers and abstractions.
