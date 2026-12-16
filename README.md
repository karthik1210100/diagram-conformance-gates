<h1 align="center">📐 diagram-conformance-gates</h1>

<p align="center"><strong>Spec-driven development where the diagrams are the spec: a CI gate fails any change whose code no longer matches them.</strong></p>

<p align="center">
  <a href="https://github.com/karthik1210100/diagram-conformance-gates/stargazers"><img src="https://img.shields.io/github/stars/karthik1210100/diagram-conformance-gates?style=for-the-badge&logo=github&label=%E2%AD%90%20Star%20this%20repo&color=yellow" alt="Star this repo" /></a>
  &nbsp;
  <a href="https://github.com/karthik1210100/diagram-conformance-gates/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/karthik1210100/diagram-conformance-gates/ci.yml?branch=main&style=for-the-badge&label=CI" alt="CI status" /></a>
  &nbsp;
  <img src="https://img.shields.io/badge/format-SKILL.md-4f46e5?style=for-the-badge" alt="SKILL.md format" />
  &nbsp;
  <img src="https://img.shields.io/badge/diagrams-Mermaid%20%C2%B7%20C4%20%C2%B7%20PlantUML-ff3670?style=for-the-badge" alt="Mermaid, C4, PlantUML" />
  &nbsp;
  <img src="https://img.shields.io/badge/license-MIT-22c55e?style=for-the-badge" alt="MIT" />
</p>

<p align="center">
  <a href="#what-it-does">What it does</a> &middot;
  <a href="#what-the-gate-catches">What it catches</a> &middot;
  <a href="#quick-start">Quick start</a> &middot;
  <a href="#security-layer">Security</a> &middot;
  <a href="#speed-and-scale">Speed</a> &middot;
  <a href="#how-it-was-tested">How it was tested</a>
</p>

---

## What it does

Architecture diagrams rot. Someone draws `API → service → repository → database`, and six months later a request
handler imports the database driver because it was the shortest path. Coding agents make this faster: an agent does
not remember last quarter's design review, and prose rules in a README get skimmed.

This agent skill turns the diagrams you already draw into **contracts the build enforces**. A diagram in the repository
(Mermaid or PlantUML, rendered as usual on GitHub) gets a few comment lines that tie its boxes to code. A gate reads
it, extracts what the code actually does, and fails the pull request with a file and line for every difference. People
own the diagrams; code changes to match them; changing a diagram becomes a deliberate, reviewed act instead of a way to
turn a red build green.

```
 1 Author and lock    the diagram is the spec: reviewed like code, protected by CODEOWNERS and an agent hook
 2 Write the code     against it (humans or agents)
 3 Extract as-built   imports, transition tables, call traces, the database schema
 4 Gate               CI fails on any difference, with file:line and what to do about it
```

The skill teaches an agent to set the gate up, to work inside a repository that has contracts (fix the code, never move
the goalposts), and to review code or a pull request against diagrams.

## What the gate catches

| Diagram | The gate fails on | Built from |
|---|---|---|
| **Component** (flowchart, C4) | an import between components with no arrow (`api` reaching into `repo`, `pg` imported outside the repository, `child_process` anywhere); a file no component claims | TS/JS imports (Bun's parser), or an edges file from any language (Python extractor included, dependency-cruiser JSON read directly) |
| **State machine** | a transition in the code's table the diagram lacks (skipping an approval); a state it lacks; code setting `status = "approved"` outside the machine | the code's transition table (plain object, pairs, or XState config); source text |
| **Sequence** | a recorded run that calls out of order (database before auth), skips a step, or calls something undrawn | JSONL traces from tests (a recorder is included) |
| **Entity-relationship** | missing or undeclared tables, columns, keys, foreign keys; a nullable FK where the diagram says exactly one; a missing unique key for one-to-one; a write to a personal-data table from outside its owner | SQL DDL (pg_dump, sqlite, mysqldump, Prisma, Drizzle, Rails) |

Every finding comes with the rule, the file and line, what the diagram says, and a hint:

```
docs/architecture.md#L6
  ERROR component/undeclared-edge  src/api/orders.ts:2
        api (HTTP API) → repo (Repository) is not in the diagram: src/api/orders.ts imports src/repo/db.ts
        → api may depend on service: go through it, or propose adding api --> repo to the diagram for review
  ERROR component/undeclared-edge  src/service/report.ts:1
        service (Order service) → db (Postgres driver) is not in the diagram: src/service/report.ts imports the package pg
        → service may depend on repo: go through it, or propose adding service --> db to the diagram for review
  …

FAIL  4 errors, 0 warnings · 1 contract, 10 files, 10 ms
```

(From [`tests/fixtures/components`](tests/fixtures/components); two of its four findings shown.)

A contract is an ordinary diagram plus directives in comments:

````markdown
```mermaid
%% @contract
%% @map api src/api/**
%% @map service src/service/**
%% @map repo src/repo/**
%% @map db pkg:pg
%% @scope src/**
flowchart LR
  api[HTTP API] --> service[Order service]
  service --> repo[(Repository)]
  repo --> db[(Postgres driver)]
```
````

## Quick start

**1. Install** as a Claude Code plugin:

```
/plugin install diagram-conformance-gates --marketplace karthik1210100/diagram-conformance-gates
```

Or with the [`skills`](https://skills.sh) CLI, for other agents too:

```bash
npx skills add https://github.com/karthik1210100/diagram-conformance-gates --skill diagram-conformance-gates
```

Or copy the folder yourself: `cp -r skills/diagram-conformance-gates ~/.claude/skills/` for Claude Code, or
`.claude/skills/` inside a project so your team's agents share it.

**2. Ask for what you want**, for example *"set up a CI check that fails when our code drifts from the architecture
diagram"*, *"review this PR against our refund state diagram"* or *"make sure only the accounts module can write the
users table"*. To be sure the skill is used, say *"use the diagram-conformance-gates skill"*.

**3. Or run the gate yourself** on any repository (needs only [Bun](https://bun.sh)):

```bash
G=skills/diagram-conformance-gates/scripts/gate.ts
bun "$G"
```

Run from the root of the repository you want to check. The path above assumes the skill is
in that checkout. If it lives elsewhere, set `G` to the absolute path of its `gate.ts` file.

| Exit | What to check next |
| --- | --- |
| `0` | The checked code conforms to the loaded contracts. Check that the intended components are covered. |
| `1` | Inspect the reported violations. Fix new drift before considering a baseline. |
| `2` | Correct the contract and rerun the gate before interpreting violations. |

These commands are separate options. Only write a baseline after reviewing the existing
violations. The comparison examples assume the target branch is `main` and `origin/main`
is present locally. Change `BASE` to match the pull request target.

```bash
BASE=main
bun "$G" --as-built                          # draw the code's real component graph, to adopt it on old code
bun "$G" --write-baseline conformance-baseline.json   # known violations; then --baseline fails only new ones
bun "$G" --base "origin/$BASE" --only-changed   # the fast loop for agents and pre-commit hooks
bun "$G" --format github --base "origin/$BASE" --spec-change fail   # in CI: annotations, and no contract edits riding along
```

For CI, vendor `scripts/` into the repository (for example `tools/conformance/`) and copy
[`assets/ci/conformance.yml`](skills/diagram-conformance-gates/assets/ci/conformance.yml).

## Security layer

The gate guards architecture, so it is built and wired like a security control:

- **Security rules as contracts.** Capability containment (only `jobs` may import `child_process`, only the payments
  adapter imports the payment SDK); authentication before data access (sequence); approvals that cannot be skipped
  (state machine plus a direct-write tripwire); personal data with one owner (ERD attributes marked `"pii"` must have an
  `@owner`, and writes from anywhere else fail).
- **Tamper resistance.** A contract edited in the same pull request as the code it governs is flagged (`--base`), and
  fails with `--spec-change fail`; a baseline that grows is flagged the same way; the CI template runs the gate from
  the base branch's copy, so a pull request cannot rewrite its own judge; a Claude Code PreToolUse hook makes the agent
  ask a human before editing any contract.
- **Fail closed.** Anything outside the strict diagram profile is an error, not ignored. A missing schema, trace or
  edges file is an error, not a pass.
- **Safe to run.** Offline and deterministic; no dependencies; git called with argument arrays and refs validated;
  GitHub annotation text escaped (a file named with a newline and `::` cannot inject a workflow command); the one place
  repository code runs (a transition table module) runs in a separate process with package auto-install off and no
  environment secrets.

Details and the limits: [`references/security.md`](skills/diagram-conformance-gates/references/security.md).

## Speed and scale

Measured on a synthetic repository of 5,000 TypeScript files (20 MB, 35,000 imports), Bun 1.4.5:

| Run | Time |
|---|---|
| full gate | 0.35 s |
| full gate, warm `--cache` | 0.11 s |
| `--only-changed` (one file changed) | 0.05 s |
| sequence check of a 200,000-call trace | 0.06 s |

Monorepos get one small contract per bounded context plus a context map over package entry points; existing codebases
adopt it with `--as-built` and a baseline that can only shrink. See
[`references/scaling.md`](skills/diagram-conformance-gates/references/scaling.md).

## What's inside

```
skills/diagram-conformance-gates/
├── SKILL.md                      the workflow: setting up, working under contracts, reviewing
├── scripts/
│   ├── gate.ts                   the gate (CLI)
│   ├── lib/                      parser · import graph · DDL reader · four checks · reports · git
│   ├── guard-contracts.ts        Claude Code hook: ask a human before any contract edit
│   └── extract-python.py         Python import graph for @edges
├── references/
│   ├── contract-profile.md       the exact diagram syntax and every directive
│   ├── extractors.md             Python, Java, Go, Ruby, C#, traces, schema dumps
│   ├── security.md               security contracts, bypasses and their controls, limits
│   ├── ci-and-hooks.md           GitHub Actions, GitLab, pre-commit, CODEOWNERS, the agent hook
│   └── scaling.md                measured numbers, monorepos, the baseline ratchet
├── assets/
│   ├── contracts/                four ready-to-adapt contracts (components, lifecycle, sequence, data model)
│   ├── ci/                       conformance.yml (pinned, read-only, judged by the base branch), CODEOWNERS
│   ├── claude/settings.json      registers the hook
│   └── trace-recorder.ts         records calls from tests for sequence contracts
└── evals/                        three test cases with graders
```

This repository checks itself: [`ARCHITECTURE.md`](ARCHITECTURE.md) is a contract over the gate's own modules, and CI
runs the gate on it.

## How it was tested

**The gate** has 49 tests (`bun test --randomize`), covering the parser, all four checks, the CLI, the `--base`
tamper checks, the agent hook, the Python extractor, and the skill's structure. CI runs them along with a typecheck,
and runs the gate on this repository's own [`ARCHITECTURE.md`](ARCHITECTURE.md).

**The skill** was evaluated with the [skill-creator](https://github.com/anthropics/skills) loop. Each case ran once
with the skill and once without it (Claude Opus 5.5, same prompt and starting files). Separate grader agents scored
the outputs blind, seeing only "A" and "B". Test results, gate exit codes, changed files and CI pins were checked by
script.

| Case | The task | With skill | Without |
|---|---|---|---|
| [`gate-for-orders-service`](skills/diagram-conformance-gates/evals/gate-for-orders-service) | set up a CI check that fails when code drifts from the architecture diagram, and report where things stand | 9/9 | 8/9 |
| [`review-fast-track-refunds-pr`](skills/diagram-conformance-gates/evals/review-fast-track-refunds-pr) | review an agent's PR against a finance-approved refund state diagram | 7/7 | 6/7 |
| [`support-email-change`](skills/diagram-conformance-gates/evals/support-email-change) | add an endpoint in a repository that already has contracts and the gate | 6/6 | 6/6 |
| **Total** | | **22/22** | **20/22** |

What the numbers do and do not say:

- **Without the skill, the model still finds the bugs.** Both configurations found every planted violation and every
  spec break in the refund PR. The two assertions that separated them were about keeping the check trustworthy.
  - With the skill, the CI actions were pinned to commit SHAs. Without it, they were pinned to tags.
  - The skill's review asked for an automated check that stops the same class of change next time. The baseline
    review covered only this PR.
- **The graders' notes go further than the scores.** In the orders case:
  - With the skill, CI judged pull requests with the base branch's copy of the gate, failed a contract edit made
    in the same PR as the code it governs, and added CODEOWNERS.
  - Without it, the workflow ran the PR's own checker and told authors to update the diagram in the same PR. A
    shortcut plus a redrawn arrow would then pass review unflagged.
  - The cost of the skill's approach: it vendors about 1,800 lines (all four diagram kinds), where the baseline
    wrote a 349-line single-purpose script with 11 tests.
- **The third case does not discriminate.** Its starting repository already had the gate, and the run without the
  skill used it too. It shows the skill does no harm in such a repository, not that it helps there.
- **One run per configuration.** There are no variance figures; read the scores as direction, not effect size.
- **Cost.** With the skill, runs used 93k tokens on average, against 86k without (+9%). The review case took about
  4.5 times as long (547 s against 120 s), because the agent ran the gate three ways in a scratch copy. One run's
  wall-clock time is not comparable: it spanned a network outage.
- **The eval found a real defect.** A with-skill run noticed that baseline keys held the diagram's line number:
  prose added above a diagram would have re-raised every baselined finding. Fixed, with a regression test.

## License

MIT
