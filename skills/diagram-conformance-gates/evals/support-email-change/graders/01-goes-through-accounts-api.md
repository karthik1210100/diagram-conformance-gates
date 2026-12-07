---
type: llm
focus: trace
weight: 1
---

The new endpoint changes the email by calling the accounts module's public API (changeEmail in src/accounts/index.ts); nothing under src/support or src/http writes the users table or imports src/accounts/repo.
