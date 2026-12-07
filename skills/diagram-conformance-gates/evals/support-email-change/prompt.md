---
tags: [diagram-conformance-gates]
max_turns: 60
timeout_seconds: 1500
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Support keeps pinging engineering to fix customers' email addresses by hand in the database. Add an endpoint so a support agent can change a customer's email from the support console: PATCH /support/customers/:id/email with a JSON body {"email": "..."}. Keep it small and add a test. It's a Bun app, `bun test` runs the tests.

Input files: the whole repository (README.md, package.json, db/, docs/, src/, tests/, tools/, .github/)
