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

- Rebuild AgentDo progressively under the approved `frontend/` and `backend/` architecture. Follow `PRD.md` and `ARCHITECTURE.md`; preserve approved requirements and working fixes. Use JavaScript ES modules, React JSX, separate npm workspaces, conventional Express layers, Redux Toolkit for shared state, and React state for local form concerns.
- Inspect only files relevant to the current task. Expand inspection when needed. After context compaction or a model switch, consult the progress record and relevant documentation instead of restarting completed work. Avoid repeated scans, duplicate analysis, excessive terminal output, and unnecessary tool calls.
- Group 5–10 related tasks in one batch without artificially splitting trivial work. Use smaller batches for complex or security-sensitive features. Prioritize working product requirements over cosmetic or speculative changes, and reuse existing modules and patterns.
- Before each batch, name every affected path and briefly explain its responsibility, dependencies, execution flow, important decisions, expected behavior, and verification. Show complete proposed code for new source files. For existing files, show complete affected functions or sections in normal JavaScript or JSX, including necessary imports and placement instructions. Do not use Git diff notation or repeat unrelated code, lockfiles, or generated files. Wait for explicit approval.
- After approval, implement the reviewed batch directly without extra permission requests for minor related fixes. Obtain approval for material changes outside it. Keep explanations simple and educational. Report changed files, important functions, execution flow, actual verification, and remaining blockers without printing the same code again unless it differs significantly from the approved proposal.
- Run focused verification once after a batch; run comprehensive tests at meaningful integration checkpoints or when warranted. Never skip essential security, authentication, concurrency, isolation, or integration checks to save usage. Apply both code-quality skills to changed code without repeatedly reviewing unrelated modules. Avoid unnecessary subagents for straightforward work.
- Preserve database configuration, environment variable names, credentials, migration history, security safeguards, and verified integration fixes. Never expose secrets. Obtain explicit approval before cloud migrations, destructive operations, paid services, or production data changes.
- Keep `IMPLEMENTATION_PROGRESS.md` concise and current after each batch as the source of development continuity. Distinguish implemented behavior from planned requirements and mocked checks from real external verification. Stop for review before another batch.

## 5. Function Comments

- Add a short, meaningful purpose comment above each function definition. Explain what it is responsible for in plain English.
- Add comments inside functions only for important security checks, complex logic, or non-obvious decisions. Do not comment every line or restate straightforward code.
- Use meaningful names and keep comments concise. Preserve essential validation, authorization, and error handling while avoiding unnecessary helpers and abstractions.
- Prefer short, descriptive JavaScript names that a teammate can explain quickly (`toolDefinitions`, `getToolContext`, `searchEmails`, `payloadHash`). Avoid obscure abbreviations and overly technical names. Rename existing working modules only when the current task requires it.

## 6. Architecture Diagrams

- Include a small Mermaid or ASCII execution-flow diagram in implementation reports when introducing a major feature. Keep diagrams close to the actual code and easy to explain.
