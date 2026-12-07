# Scale, speed and keeping contracts maintainable

## Measured

Synthetic repository: 5,000 TypeScript files in 20 layers (20 MB, 35,000 imports), one component contract,
Bun 1.4.5 on a laptop-class Linux machine, wall-clock time of the whole command:

| Run | Time | Memory |
|---|---|---|
| full gate | 0.33–0.40 s | 80 MB |
| full gate, warm `--cache` | 0.11–0.15 s | 88 MB |
| `--base HEAD --only-changed`, one file changed | 0.05 s | |

Sequence matching: a 200,000-call trace through a loop with a nested option checks in about 60 ms (the diagram is
compiled to an automaton and run once over the trace; nested loops cannot make it exponential).

What this means in practice: below roughly 10,000 files the cache is optional. Agents and pre-commit hooks should
use `--only-changed`; CI runs the full gate.

## How it stays fast

- One file listing (`git ls-files`, which also respects `.gitignore`), one import graph shared by every component
  contract, files read 64 at a time.
- Bun's native parser for imports; regexes only for type-only imports and tripwires, one linear pass per file.
- Glob sets compiled once per contract; resolution probes a set of known paths, not the file system.
- `--cache FILE` keys parsed imports by a content hash (`Bun.hash`), so an unchanged file is never parsed again,
  across branches and machines. Keep the file outside the tracked tree (for example
  `node_modules/.cache/conformance.json`), or gitignore it.
- `--budget-ms N` adds a warning when a run exceeds the budget, so a slow-down is noticed before it annoys anyone.

## Monorepos and many teams

- **One contract per bounded context**, next to the code it governs (`packages/billing/docs/architecture.md`),
  each with its own `@scope`. Contracts are independent; the gate runs them all.
- **A context map** on top: per package, one node for its public entry point and one for its internals, with
  arrows only to entry points:

  ```text
  %% @map billing      packages/billing/src/index.ts
  %% @map billing_impl packages/billing/src/** !packages/billing/src/index.ts
  %% @map orders       packages/orders/src/**
    billing --> billing_impl
    orders --> billing
  ```

  A deep import from `orders` into `packages/billing/src/invoices/pdf.ts` then fails (`orders → billing_impl`). Map
  the internals explicitly: the gate checks dependencies between mapped nodes only, so an unmapped internal folder
  would be invisible to it. Packages imported by name map the same way (`@map billing pkg:@acme/billing`).
- **ER contracts per context** with `@tables billing_*` (or one schema per context), so each team owns its tables.
- CODEOWNERS per contract folder: each team approves changes to its own contracts.

## Adopting on an existing codebase: the ratchet

1. Map the components (`@map`) and run `--as-built`: it prints the real arrows, marking the ones the contract lacks.
2. Decide with the owners which arrows are the architecture (draw them) and which are debt (leave them out).
3. `--write-baseline conformance-baseline.json` records today's violations; commit it.
4. CI runs with `--baseline`: new violations fail, fixed ones are reported as stale until removed, and with `--base`
   a baseline that grows is flagged. The number only goes down.

Baseline keys name the rule, the contract (as `file#n`, its position among that file's contracts) and the files,
never line numbers, so unrelated edits, including prose added above a diagram, do not churn them.

## Keeping contracts maintainable

- **Small diagrams.** About a dozen nodes; past that, split by context. A diagram nobody can read in ten seconds is
  a diagram nobody will review properly.
- **Stable node IDs, free labels.** IDs (`api`, `repo`) appear in directives, baselines and findings; labels
  (`[Public HTTP API]`) can change freely and are not part of the contract's meaning.
- **One statement per line** gives one-line diffs: a reviewer sees exactly which arrow a pull request adds.
- **Directives next to the diagram** (not in a separate config) keep the mapping reviewed together with the arrows.
- **Prose beside the diagram** says why each boundary exists; the gate enforces the what, the text keeps the why.
- **Watch the warnings**: `component/unused-edge` and `state/missing-transition` mean the diagram allows more than
  the code does; prune them so the diagram stays true.
