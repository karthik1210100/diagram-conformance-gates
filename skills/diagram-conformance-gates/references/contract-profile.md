# The contract profile

A contract is an ordinary Mermaid or PlantUML diagram that renders as usual on GitHub and in editors, written in
a strict subset the gate reads exactly. Two rules make it reliable:

- **One statement per line.** A reviewer reads one arrow per line, and a diff shows exactly which arrow changed.
- **Fail closed.** A line the gate cannot read exactly is an error with file:line (exit 2), never skipped. A gate
  that half-understands its contract would pass code it should fail.

## Contents

- Where contracts live, and opting in
- Directives (all types)
- Component contracts: flowchart, C4 (Mermaid and PlantUML)
- State contracts: stateDiagram-v2
- Sequence contracts: sequenceDiagram
- ER contracts: erDiagram
- What counts as a contract change

## Where contracts live, and opting in

A contract is a whole `.mmd`/`.mermaid`/`.puml`/`.plantuml` file, or one ` ```mermaid ` / ` ```plantuml ` fence in
a Markdown file, that contains a `@contract` comment line. Diagrams without it are documentation and are ignored.
Prefer fences in the Markdown where the design is explained (`docs/architecture.md`, an ADR): the diagram renders
next to its reasoning, and there is one source of truth.

Comments start with `%%` in Mermaid and `'` in PlantUML. A comment of the form `%% @name args` is a directive.
Paths in directives are relative to the repository root and use `/`; globs follow Bun's syntax (`**`, `*`, `{a,b}`),
and a leading `!` excludes.

## Directives

| Directive | Types | Meaning |
|---|---|---|
| `@contract` | all | opt in (required) |
| `@map NODE GLOB…` | component | the files (or `pkg:NAME` packages) a node stands for; repeatable; `!glob` excludes |
| `@scope GLOB…` | component | files that must belong to some node: an unclaimed file in scope is an error |
| `@exclude GLOB…` | all | files the contract ignores (generated code). Tests, `node_modules`, `dist`, `build`, `vendor` are excluded by default |
| `@include-tests` | all | stop excluding tests (`*.test.*`, `*.spec.*`, `__tests__/`, `test/`, `tests/`, `spec/`) |
| `@type-imports count\|ignore` | component | whether `import type` counts as a dependency (default: count) |
| `@edges FILE` | component | read dependencies from a file another tool wrote instead of parsing TS/JS |
| `@transitions FILE#EXPORT` | state | the code's transition table (a `.json` file, or a module export) |
| `@field NAME` | state | the status field the direct-write tripwire looks for |
| `@writers GLOB…` | state | the only files allowed to set that field (the machine itself) |
| `@scan GLOB…` | state, erd | which files the tripwires read (default: all source files) |
| `@trace GLOB…` | sequence | the JSONL trace files the tests write |
| `@scenario NAME` | sequence | which scenario in the traces (default: the diagram's `title`, else the file) |
| `@schema FILE` | erd | the SQL DDL to compare with |
| `@table ENTITY TABLE` | erd | the table an entity is stored in, when its name is not the entity's (singular/plural and `_` are matched already) |
| `@owner ENTITY GLOB…` | erd | the only files allowed to write that entity; required for entities with a `"pii"` attribute |
| `@tables GLOB…` | erd | which tables this contract governs (default: all), for one ERD per bounded context |
| `@columns exact\|subset` | erd | whether the table may have columns the entity does not list (default: exact) |
| `@writes REGEX` | erd | an extra write-site pattern with a `(?<table>…)` group, for an ORM the defaults miss |

An unknown directive is an error, so a typo (`@mapp`) cannot silently disable a rule.

## Component contracts

An arrow `A --> B` means **code in A may depend on B**. Every import from a file mapped to one node to a file or
package mapped to another must have its arrow. Dependencies inside one node, and to anything no node maps (for
example an unmapped package), are not checked.

````markdown
```mermaid
%% @contract
%% @map api src/api/**
%% @map service src/service/**
%% @map repo src/repo/**
%% @map db pkg:pg pkg:drizzle-orm
%% @map shell pkg:node:child_process
%% @scope src/**
flowchart LR
  api[HTTP API] --> service[Order service]
  service --> repo[(Repository)]
  repo --> db[(Postgres driver)]
  shell[[child_process]]
```
````

`shell` is drawn with no arrows into it, so any import of `child_process` anywhere in `src/` fails: a node with no
incoming arrows is a capability nobody may use. Every `@map` node must appear in the diagram, so the capability is
visible to whoever reads it.

**Flowchart profile.** Header `flowchart` or `graph` with any direction. Nodes with any shape (`a[...]`, `a(...)`,
`a[(...)]`, `a((...))`, `a{...}`, `a>...]`, `a@{...}`), labels quoted or not. Links `-->`, `--->`, `==>`, `-.->`,
`<-->` (both ways), with an optional `|label|` or the text form `-- label -->`. Endpoints may carry their shape
inline. `subgraph id [Label]` … `end` (grouping only), `direction`, `classDef`, `class`, `style`, `linkStyle`,
`:::class`. Refused: chains (`a --> b --> c`), `&`, links without one arrowhead (`---`, `--x`, `--o`), `click`.

**C4 profile** (Mermaid `C4Context`/`C4Container`/`C4Component`, and PlantUML with the C4 library):
`Person`, `System`, `Container`, `Component` with `Db`/`Queue`/`_Ext` variants, `*Boundary(...) {` … `}`,
`Rel(from, to, ...)` and its direction variants, `Rel_Back` (reversed), `BiRel` (both ways). `title`, `Update*`,
`Add*Tag`, `LAYOUT_*`, `SHOW_*`, `skinparam`, `@startuml`/`@enduml` and `!include` are allowed; any other
preprocessor line (`!define`, `!procedure`, ...) is refused, since it can change what the diagram means.

```plantuml
@startuml
!include <C4/C4_Component>
' @contract
' @map api src/api/**
' @map db src/db/**
Component(api, "API", "Hono")
ComponentDb(db, "Database")
Rel(api, db, "SQL")
@enduml
```

**Mapping rules.** Each file may belong to at most one node: overlapping globs are a contract error (exit 2), so
make them disjoint with `!` exclusions. `pkg:` patterns match package names (`pkg:@aws-sdk/*`); Node built-ins are
`pkg:node:NAME` whether imported as `fs` or `node:fs`. TypeScript `paths` aliases in the root `tsconfig.json` and
ESM-style `./x.js` imports of `x.ts` are resolved.

## State contracts

````markdown
```mermaid
%% @contract
%% @transitions src/refunds/machine.ts#transitions
%% @field status
%% @writers src/refunds/machine.ts
stateDiagram-v2
  [*] --> requested
  requested --> under_review : assign reviewer
  under_review --> decide
  state decide <<choice>>
  decide --> approved : within limit
  decide --> rejected : over limit
  approved --> paid : payout sent
  paid --> [*]
  rejected --> [*]
```
````

**Profile.** `A --> B` and `A --> B : event`, `[*]` for start and end, `state "Description" as id`, `id : text`,
`state id <<choice>>` (a junction: `A --> choice --> B` is read as `A --> B`), notes (one-line and
`note … end note`), `direction`, `classDef`, `class`. Refused: composite states (`state X { }`), concurrent regions
(`--`), `<<fork>>`/`<<join>>`: give an inner machine its own contract.

**`@transitions`** reads the code's own table and compares it with the arrows (start and end markers excluded).
Accepted shapes: `{ requested: ["under_review"], … }`, `[["requested","under_review"], …]`,
`[{ from, to }, …]`, an XState-style config (`{ states: { requested: { on: { ASSIGN: "under_review" } } } }`), or
a machine object whose `.config` is one. The module is imported in a separate process with package auto-install
off and no environment variables beyond `PATH`, so keep the table in a file that imports nothing with side effects
(a module that pulls in the database client fails to load, with a message saying so).
For a language other than TS/JS, have the build write the table to JSON and point `@transitions` at that file.

**`@field` + `@writers`** is the tripwire for code that sets the status directly instead of going through the
machine: `x.status = "approved"`, `{ data: { status: "approved" } }` or `.set({ status: "approved" })` in a write
call, `SET status = 'approved'` in SQL. Comparisons, `where` clauses and comments are not writes.

## Sequence contracts

````markdown
```mermaid
%% @contract
%% @trace .traces/*.jsonl
sequenceDiagram
  title checkout
  participant Client
  participant API
  participant Auth
  participant DB
  Client->>API: POST /checkout
  API->>Auth: verify(token)
  Auth-->>API: ok
  opt has a coupon
    API->>DB: loadCoupon(code)
  end
  loop each item
    API->>DB: reserve(sku)
  end
  API->>DB: insertOrder(order)
```
````

**Meaning.** The diagram is a pattern over calls: a message happens once, in order; `loop` any number of times;
`opt` at most once; `alt`/`else` exactly one branch. Replies (dashed arrows `-->>`, `-->`, `--x`, `--)`) are
documentation and not matched. A call's key is caller, callee and the label up to the first `(` (`verify(token)` →
`verify`). Each recorded run must match the whole pattern: a call before its turn (`DB` before `Auth`), a call the
diagram does not have, or a run that stops early each fail, with the position and what was expected instead.

**Profile.** `participant`/`actor` (with `as` aliases), messages with `->>`, `->`, `-x`, `-)` and their dashed
replies, `+`/`-` activation shorthand, `loop`/`opt`/`alt`/`else`/`end`, `rect` and `box` (grouping only), notes,
`autonumber`, `activate`/`deactivate`, `title`. Refused: `par`, `critical`, `break` and two-way arrows. Participant
names cannot contain `-`.

**Traces** are JSON Lines, one call per line, in the order they happened:

```json
{"scenario":"checkout","run":"pays-by-card","from":"API","to":"Auth","msg":"verify","at":"src/api/checkout.ts:41"}
```

`run` groups the calls of one test (default: one run per scenario); `at` (optional) is where the call is made, for
the report. `assets/trace-recorder.ts` is a small helper that writes these from tests; `references/extractors.md`
covers OpenTelemetry spans.

## ER contracts

````markdown
```mermaid
%% @contract
%% @schema db/schema.sql
%% @owner USERS src/accounts/**
erDiagram
  USERS ||--o{ ORDERS : places
  ORDERS ||--|{ ORDER_ITEMS : contains
  USERS {
    bigint id PK
    text email UK "pii"
  }
  ORDERS {
    bigint id PK
    bigint user_id FK
  }
  ORDER_ITEMS {
    bigint id PK
    bigint order_id FK
    text sku
  }
```
````

**Profile.** Entities `NAME { … }` with attributes `type name [PK|FK|UK, …] ["comment"]`; relationships
`A <left><line><right> B : label` with symbol cardinalities only: left `|o` `||` `}o` `}|`, line `--` or `..`,
right `o|` `||` `o{` `|{`. Refused: word cardinalities (`one or more`) and many-to-many (draw the join table).

**What is compared.** Entity to table (by `@table`, or by name with plural and `_` variations); listed attributes to
columns, PK/FK/UK markers to keys and single-column unique constraints; with `@columns exact` (the default), columns
the entity does not list are errors. Tables in the schema that no entity covers are errors (except migration tools'
own tables), unless `@tables` narrows the contract. Each relationship needs a foreign key on its "many" side (either
side for one-to-one); where the diagram says exactly one (`||`), the key must be NOT NULL; where it says at most one
on both ends, the key must be unique. Foreign keys between covered tables that the diagram does not draw are errors.

**Ownership.** `@owner ENTITY GLOB…` limits writes to the entity's table to those files. An attribute comment that
contains `pii` marks personal data, and such an entity without an `@owner` is a contract error. The write
patterns recognize SQL (`INSERT INTO`, `UPDATE`, `DELETE FROM`, `MERGE INTO`, `TRUNCATE`), Drizzle, Prisma, Knex-style
builders and model classes (`User.create`, `User.where(...).update_all`); `@writes` adds your own. Migrations and
seeds are excluded by default.

## What counts as a contract change

The gate hashes what a contract **means**: nodes and arrows, states and transitions, the call pattern, entities,
attributes and relationships, and every directive. Labels, layout, direction, styling and comments are not part of
it. So renaming `api[HTTP API]` to `api[Public API]` is not a contract change; adding `api --> repo` or an
`@exclude` is. `--base REF` reports every contract change since REF, and `--spec-change fail` fails a change that
edits a contract and code it governs together. The baseline file is not a contract, but it excuses violations, so
with `--base` and `--baseline` a baseline that gained keys is reported the same way: it should only ever shrink.
