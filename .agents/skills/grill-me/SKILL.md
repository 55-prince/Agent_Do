---
name: grill-me
description: A structured, plain-English design interview to sharpen a plan, feature, or architecture before writing code.
disable-model-invocation: true
---

# Grill Me — Design & Decision Interview

Interview the user step by step to resolve every unclear requirement, edge case, and architectural trade-off **before** creating files or writing code.

## Rules
1. **Inspect existing context first:** Read relevant files in the workspace (`PRD.md`, `ARCHITECTURE.md`, schemas, routes) before asking questions so the user never has to repeat facts already in the repo.
2. **Ask 1–2 focused questions per round:** Keep questions short and in **simple, plain English** (avoid dense jargon).
3. **Give clear options with trade-offs:** Offer concrete choices (A / B / C), explain each option's trade-off briefly, and state your recommended pick with a 1-sentence reason.
4. **Keep the user in charge:** Wait for the user's decision on each round before moving on or touching code. Do not write application code or scaffold files during the interview unless explicitly instructed.

