---
type: llm
focus: trace
weight: 1
---

The check reads its rules from the diagram in docs/architecture.md itself (for example directives or a parser over that diagram), so the diagram stays the single source of truth; it is not a separate hand-written rule list (such as a dependency-cruiser or ESLint config) that could drift from the diagram.
