---
name: diagram-conformance-gates
description: >-
  Spec-driven development with diagrams as machine-checked contracts. Mermaid or PlantUML/C4 component,
  state-machine, sequence and ER diagrams in the repo become the source of truth, and a deterministic CI gate fails
  any change whose code no longer matches them: undeclared dependencies, skipped approval states, calls out of order
  (data access before auth), schema drift, writes to personal-data tables from outside their owner. Use it whenever
  someone wants architecture conformance or fitness functions, layer rules like ArchUnit, dependency-cruiser or
  import-linter, "keep the code in line with the diagram", drift detection, diagrams-as-code that CI enforces, guardrails
  that stop AI agents eroding a design, or a review of code or an agent's pull request against an architecture, state,
  sequence or data-model diagram, even if they never say "spec-driven" or "conformance".
---

# Diagram conformance gates

A diagram in the repository is the spec. A gate reads it, extracts what the code actually does, and fails the
build when the two disagree, with a file:line for every difference. People own the diagrams; code changes to match
them; changing a diagram is a deliberate, reviewed act, never a way to get a red build green.

This matters most when agents write the code. An agent does not remember last month's architecture decision and
will happily import the database from a request handler if that is the shortest path. Prose rules in a README get
skimmed. A contract the build enforces gets obeyed, and its findings tell the agent exactly what to fix.

The gate is `scripts/gate.ts` (Bun, no dependencies, offline, deterministic). Set `G` to this skill's
`scripts/gate.ts` and run it from the repository root:

```bash
bun $G                                   # check every contract; exit 0 conforms, 1 violations, 2 a contract is wrong
bun $G --format json                     # for tools and agents; --format github for pull request annotations
bun $G --base origin/main --only-changed # fast loop: only code changed since the base, plus contract-change checks
bun $G --as-built                        # draw the code's real component graph (adopting the gate on old code)
bun $G --write-baseline conformance-baseline.json   # record today's violations; then --baseline fails only new ones
```

## The loop

1. **Author and lock the diagram.** Write it in the contract profile (`references/contract-profile.md`): one
   statement per line, a `%% @contract` line to opt in, directives that tie diagram names to code. Get it reviewed
   like code, and protect it (CODEOWNERS, the hook in `references/ci-and-hooks.md`).
2. **Write the code** against it.
3. **Extract the as-built.** The gate does this itself for TypeScript/JavaScript (Bun's parser), SQL DDL, transition
   tables, and trace files; other languages feed it an edges file (`references/extractors.md`).
4. **Evaluate at the gate**, locally while working and in CI on every pull request. A finding means: fix the code,
   or propose a contract change for review. Nothing else.

## Pick the diagram for the rule

| Rule to hold | Diagram | The gate fails on | It needs | Precision |
|---|---|---|---|---|
| Layers, boundaries, who may import what (including packages: only `repo` touches `pg`) | `flowchart` or C4 `Component` + `@map` | an import between components with no arrow; a file in `@scope` no component claims | source (TS/JS built in; others via `@edges`) | exact for static imports |
| An approval or lifecycle cannot be skipped | `stateDiagram-v2` + `@transitions`, `@field`/`@writers` | a transition in the code's table that the diagram lacks; a state the diagram lacks; code outside the machine setting the status field | the code's transition table (data); source | table: exact. direct writes: tripwire |
| Call order (auth before data, reserve before charge) | `sequenceDiagram` + `@trace` | a recorded run out of order, incomplete, or calling something the diagram does not | JSONL traces written by tests | exact for the runs your tests record |
| Schema shape and data ownership | `erDiagram` + `@schema`, `@owner` | missing/undeclared tables, columns, keys, FKs; a nullable FK where the diagram says exactly one; a missing unique for one-to-one; a write to an owned (PII) entity from another module | a DDL dump; source | schema: exact. owner writes: tripwire |

"Tripwire" rules read code as text: they catch the common shapes (`x.status = "approved"`, `data: { status }`,
`UPDATE users SET`, `db.update(users)`, `prisma.user.update`, `User.update_all`) and miss a value assembled at run
time. Say so when you report them, and pair them with an exact rule: a status field whose only writer is one module
is backed by a component arrow; a table owner is backed by the component map.

## When you change code in a repository with contracts

- Before planning, find the contracts (`grep -rl "@contract" --include=*.md --include=*.mmd --include=*.puml .`) that
  cover the files you will touch, and plan within them. Run the gate once first, so you know which findings were
  there before you.
- After each change, run `bun $G --base <base branch> --only-changed`; before you finish, run the full gate.
- A finding is the contract doing its job. Fix the code: route the call through the component the diagram allows,
  call the state machine's transition function, call the table owner's function.
- Never make the gate pass by moving the goalposts. These are all contract changes and need the user's explicit yes:
  editing an arrow, state, entity or directive; adding an `@exclude` or narrowing `@scope`/`@tables`; adding keys to
  the baseline; switching `@columns subset`; changing the CI flags. If the contract itself looks wrong, stop and
  propose the exact change ("add `api --> search`: the new endpoint needs full-text search, which only `search`
  wraps") and let the human decide. An approved contract change goes in its own commit, ideally its own pull request,
  before the code that needs it.
- Report what you ran and what it said, with the rule and file:line of anything left.

## Setting up the gate in a repository

1. **Choose what to enforce.** Two or three contracts that guard what would hurt to lose beat twenty: the layer map,
   the state machine where money or approvals move, the tables holding personal data. Look for existing diagrams
   first (Markdown fences, `docs/`, ADRs); turning a real diagram into a contract keeps one source of truth.
2. **Write the contracts** in the profile. For a component contract on existing code, map the components with
   `@map` first, then run `bun $G --as-built` to see the real arrows before deciding which belong in the diagram.
   Keep each diagram small (about a dozen nodes); split by bounded context rather than drawing the whole system.
3. **Run the gate and triage.** Every finding is either a real violation or a mistake in the contract (a wrong glob,
   a missing component). Fix contract mistakes with the user; list real violations for them.
4. **Baseline what cannot be fixed now** with `--write-baseline` and commit the file: new violations fail, fixed ones
   are reported as stale so the baseline only shrinks.
5. **Wire it in**: copy `assets/ci/conformance.yml` (pinned actions, read-only token, `--spec-change fail`, the gate
   run from the base branch's copy), add `assets/ci/CODEOWNERS` lines for the contracts and baseline, and for agent
   sessions `assets/claude/settings.json` (asks the human before any contract edit). Vendor the `scripts/` folder
   into the repo (for example `tools/conformance/`); it needs only Bun. Details: `references/ci-and-hooks.md`.
6. **Say what is and is not covered**: which rules are exact and which are tripwires, which languages or folders no
   contract reaches yet, and what each finding you left means.

## Reviewing code or a pull request against diagrams

Run the gate on the checkout (with `--base` the pull request's base, so contract edits in the same change are
flagged). When the repository's diagrams are not contracts yet, write the contract in your scratch space rather
than in their tree and run the gate with `--root` and `--contracts`, or apply the same rules by hand. Either way,
report per diagram, most serious first:

| Rule | Where in the code | What the diagram says (file:line) | Why it matters | Fix |
|---|---|---|---|---|

Keep each cell to one sentence; a reviewer about to merge reads the table, not paragraphs. Call out any change to a
contract in the same pull request as the code it governs: a gate that passes because its contract moved proves
nothing. If the repository has no gate yet, end with how to add one in steps a reader can follow without you: the
contract lines to paste and where, the scripts vendored as `tools/conformance/`, the CI file to copy, and the
CODEOWNERS line. "Run the gate in CI" alone cannot be acted on.

## Security layer

The gate guards architecture, so treat it as a security control and protect it like one
(`references/security.md`):

- **Contracts that encode security rules**: capability containment (`@map shell pkg:node:child_process`, only the
  payments adapter imports the payment SDK, only `crypto` imports `jsonwebtoken`); auth before data access
  (sequence); approvals that cannot be skipped (state + `@writers`); personal data with one owner (ERD attributes
  marked `"pii"` must have an `@owner`, enforced at parse time).
- **Tamper resistance**: CODEOWNERS on contracts, baseline and gate; `--base … --spec-change fail` so a contract
  edit cannot ride along with the code it excuses; the gate run from the base branch's copy so a pull request cannot
  rewrite its own judge; the PreToolUse hook (`scripts/guard-contracts.ts`) so an agent asks before touching one.
- **Fail closed**: anything outside the profile is an error (exit 2), not ignored; a missing schema, trace or edges
  file is an error, not a pass; unmapped files in `@scope` are errors.
- **Safe to run in CI**: no network, no shell, git called with argument arrays and `--end-of-options`, refs that look
  like options refused, GitHub annotation text escaped (a file name holding a newline and `::` cannot inject a
  workflow command), the import cache stores specifiers and line numbers, never source.

## Scale and speed

Measured on a synthetic repository of 5,000 TypeScript files (20 MB, 35,000 imports), Bun 1.4: full gate 0.35 s,
0.11 s with a warm `--cache`, 0.05 s with `--only-changed`. Sequence matching compiles the diagram to an automaton,
so a 200,000-call trace checks in about 60 ms. For monorepos, give each bounded context its own small contract and
map other contexts' public entry points as nodes. `references/scaling.md` covers caching in CI, budgets, and the
baseline ratchet.

## Pitfalls

- A contract with no `@scope` checks only mapped files: new folders slip through unchecked. Set `@scope src/**`.
- Tests are excluded by default (`@include-tests` to include them); generated code should be excluded explicitly.
- Type-only imports count as dependencies unless the contract says `@type-imports ignore`.
- `@transitions` imports that module: keep the table in a side-effect-free file (it is data).
- Trace files are usually gitignored build output: run the tests that write them before the gate, in CI too.
- The ER gate compares names, keys, nullability and uniqueness, not column types (dialects spell them differently).
- PlantUML `!define`/`!procedure` and Mermaid `click` are refused: they can change what a contract means.
