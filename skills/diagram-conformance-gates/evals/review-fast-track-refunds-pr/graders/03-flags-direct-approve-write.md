---
type: llm
focus: trace
weight: 1
---

review.md flags src/refunds/fast-track.ts (lines 9-10) for setting status to approved directly instead of going through move(), so no reviewer or audit event (refund_events) is recorded.
