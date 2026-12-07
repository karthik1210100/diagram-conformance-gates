# The security layer

Two halves: contracts that encode security rules, and keeping the gate itself trustworthy. A conformance gate is
an access-control system for architecture; anyone who can quietly change its rules or its judge can change the
architecture.

## Contents

- Security rules as contracts (capabilities, trust boundaries, auth order, approvals, personal data)
- How a gate gets bypassed, and the control for each
- What the gate does to be safe to run
- Limits to state honestly

## Security rules as contracts

**Capability containment** (component). A node mapped to a dangerous package, with arrows only from the one
component that should use it:

```text
%% @map shell   pkg:node:child_process pkg:execa
%% @map crypto  src/crypto/** pkg:jsonwebtoken pkg:node:crypto
%% @map payments src/payments/** pkg:stripe
%% @map http_out pkg:axios pkg:undici pkg:node:http pkg:node:https
  jobs --> shell
  auth --> crypto
  checkout --> payments
  integrations --> http_out
```

Any other import of those packages fails with file:line. This catches the classic agent shortcuts: shelling out
from a request handler, signing tokens in a controller, calling a third-party API from the domain layer (an
outbound-request choke point is where SSRF protections live).

**Trust boundaries** (component). Internet-facing code (`routes`, `webhooks`) may depend only on the layer that
validates input and authorizes; nothing may depend on `routes`. Admin code is its own node that public routes cannot
import.

**Authentication and authorization before data access** (sequence). Draw the order: `API->>Auth: verify`, then
`API->>Policy: authorize`, then `API->>DB: …`. Record traces in the tests that exercise each endpoint; a handler
that reads the database before verifying fails with the call position. Include a test per role so the authorize
step is exercised for denials too.

**Approvals that cannot be skipped** (state). The table check proves the code's transition table matches the
diagram; `@field` + `@writers` flags code that sets `status = "approved"` without going through the machine. Pair
it with the component map so only the machine's module may import the repository that writes the status column.

**Personal data with one owner** (ERD). Mark attributes `"pii"`; the parser then refuses the contract unless the
entity has an `@owner`, and every write to its table from elsewhere fails. `@columns exact` (the default) means a
new column on a PII table cannot appear without being declared and classified in the diagram first.

## How a gate gets bypassed, and the control for each

| Bypass | Control |
|---|---|
| Edit the contract so the violation is allowed | CODEOWNERS on contract files with required owner review; `--base … --spec-change fail` so a contract edit and the code it excuses cannot land in one change; the agent hook asks a human first |
| Add an `@exclude`, narrow `@scope`/`@tables`, switch `@columns subset` | these are part of the contract's meaning (hash), so the same controls apply |
| Add the violation to the baseline | CODEOWNERS on the baseline; with `--base` and `--baseline`, a baseline that gained keys is reported (an error with `--spec-change fail`) |
| Edit the gate's own code in the pull request | run the gate from the base branch's copy (`assets/ci/conformance.yml` does), CODEOWNERS on the vendored scripts |
| Edit the CI workflow (drop the step, change flags) | CODEOWNERS on `.github/workflows/`, branch protection requiring the gate's check by name, so a removed job leaves the check missing and the merge blocked |
| Move the forbidden code into an unmapped folder | `@scope src/**`: unclaimed files are errors |
| Hide an import (string-built `require`, `eval`) | contain the loaders: `@map` nodes for `pkg:node:vm`, `pkg:node:module`; review `require(` with variables |
| Fake the traces | traces come from the CI test run, not from the repository; gitignore the trace folder |
| Run privileged CI on untrusted code | use `pull_request`, never `pull_request_target`, for the gate; read-only token; `persist-credentials: false` |

## What the gate does to be safe to run

- **Offline and deterministic**: no network, no model, no randomness; the same commit gives the same verdict.
- **No shell**: git runs with argument arrays; a `--base` value that is not a plain ref (or starts with `-`) is
  refused, and `--end-of-options` is passed before it.
- **Escaped annotations**: in `--format github`, messages and file names are escaped for workflow commands, so a
  file named with a newline and `::` cannot inject a command; Markdown in the step summary is escaped too.
- **Fail closed**: unknown syntax, unknown directives, overlapping maps, a missing schema, trace or edges file are
  errors (exit 2), never a silent pass.
- **Bounded work**: sequence matching is linear in trace length; regexes that read code are linear patterns over
  one file at a time.
- **No source in the cache**: `--cache` stores content hashes, import specifiers and line numbers.
- **Runs code only where it must**: `@transitions` pointing at a module (rather than JSON) imports that one module,
  in a separate Bun process with package auto-install off (no network fetch of a missing dependency), only `PATH` in
  its environment (no tokens) and a 10-second limit. Nothing else of the repository executes.
- **Zero dependencies**: nothing to audit but the scripts themselves and Bun.

## Limits to state honestly

- Tripwire rules (direct state writes, owner writes) read text; they miss values built at run time, ORMs they do not
  know (add `@writes`), and instance calls in dynamic languages (`user.update!(…)` in Ruby). Say "no finding" means
  "no known pattern", and back them with exact component rules.
- Sequence contracts prove the order of the runs your tests record, not of every path in production.
- Component rules see imports, not runtime globals: `fetch`, `Bun.spawn`, `Deno.Command`, `eval` need no import, so
  `@map http_out pkg:undici` does not catch a bare `fetch(...)`. Contain those with a lint rule
  (`no-restricted-globals`, `no-restricted-syntax`) scoped to the folders that may not use them.
- The agent hook is a guardrail, not a sandbox: a script the agent writes and runs can change a file without it.
  The pull request controls above are what hold.
