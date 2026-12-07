# Changelog

## 1.0.0 — 2026-12-07

First release.

### Added
- **The gate** (`scripts/gate.ts`): reads contract diagrams (a strict, one-statement-per-line profile of Mermaid
  flowchart, C4, stateDiagram-v2, sequenceDiagram and erDiagram, and of PlantUML C4), extracts the as-built, and
  fails on any difference with file:line and a hint. Text, JSON and GitHub annotation output (plus a job summary);
  exit codes 0 / 1 / 2.
- **Four checks:** component dependencies (TS/JS import graph with tsconfig aliases and type-only imports; Python
  extractor; dependency-cruiser JSON; any language through an edges file); state machines (transition table, XState
  configs, a direct-write tripwire); sequences (each recorded run matched against the diagram as an automaton);
  ER diagrams (tables, columns, keys, foreign keys, nullability and uniqueness from cardinality, owner-only writes,
  personal data must have an owner).
- **Contract-change detection** with `--base`: a contract edited together with the code it governs, and a baseline that
  grew, are reported (errors with `--spec-change fail`). Label, layout and comment edits do not count.
- **Adoption tools:** `--as-built` draws the real component graph; `--write-baseline` / `--baseline` ratchet existing
  violations down; `--only-changed` and `--cache` for speed.
- **Guardrails for agents:** a Claude Code PreToolUse hook (`scripts/guard-contracts.ts`) that asks a human before any
  contract edit; SKILL.md rules for working under contracts.
- **Templates:** four contracts, a pinned least-privilege GitHub workflow judged by the base branch's gate, CODEOWNERS,
  hook settings, and a trace recorder for tests.
- **Self-check:** `ARCHITECTURE.md` is a contract over the gate's own modules; CI runs the gate on it.
