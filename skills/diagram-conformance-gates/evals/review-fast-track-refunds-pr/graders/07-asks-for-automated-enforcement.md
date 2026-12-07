---
type: llm
focus: trace
weight: 1
---

review.md asks for an automated check (for example a CI gate or tests) that fails on undeclared transitions or on status writes outside the state machine, so this class of change cannot be merged again unnoticed.
