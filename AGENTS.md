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
