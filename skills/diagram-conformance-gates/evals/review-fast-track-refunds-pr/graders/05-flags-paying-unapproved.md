---
type: llm
focus: trace
weight: 1
---

review.md flags that the payout worker's query on line 6 now selects refunds in the requested state (under 5000 cents), so money is paid for refunds that were never approved.
