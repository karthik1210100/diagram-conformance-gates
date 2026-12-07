---
tags: [diagram-conformance-gates]
max_turns: 60
timeout_seconds: 1500
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Our orders service has an architecture diagram in docs/architecture.md: the API layer calls the service layer, the service layer calls the repository, and only the repository is supposed to touch Postgres. Over the last few months people (and Copilot) have been taking shortcuts and I'm pretty sure the code doesn't match the diagram anymore.

Set up a check that runs in CI on every pull request and fails when the code drifts from that diagram. Run it and tell me where we stand right now. Don't fix the violations yet, I want to see them first.

Input files: package.json, tsconfig.json, docs/architecture.md, src/, tests/
