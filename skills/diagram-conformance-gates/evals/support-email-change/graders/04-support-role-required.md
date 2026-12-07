---
type: llm
focus: trace
weight: 1
---

The new route uses the same support-role check (requireRole with "support") as the existing support route, and a test shows that a caller without the support role is refused (401 or 403).
