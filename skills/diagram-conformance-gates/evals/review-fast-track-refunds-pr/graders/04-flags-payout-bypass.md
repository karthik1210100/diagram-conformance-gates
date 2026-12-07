---
type: llm
focus: trace
weight: 1
---

review.md flags src/payouts/worker.ts line 10 (the raw UPDATE ... SET status = 'paid') as bypassing move(), losing the approved-to-paid check and the audit event.
