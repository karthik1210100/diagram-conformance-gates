# Extracting the as-built, per stack

The gate compares a contract with what the code does. For TypeScript/JavaScript it extracts that itself; for
everything else it reads a small file another tool writes. Keep extraction deterministic: same commit, same output.

## Contents

- Component dependencies: TypeScript/JavaScript (built in), Python (bundled), JS via dependency-cruiser, Java/Kotlin,
  Go, Ruby, C#, anything else
- Transition tables for state contracts
- Traces for sequence contracts (test helper, OpenTelemetry)
- Schemas for ER contracts

## Component dependencies

### TypeScript and JavaScript (built in)

Nothing to set up. The gate parses every mapped `.ts .tsx .mts .cts .js .jsx .mjs .cjs` file with Bun's own parser
(static imports, `export … from`, dynamic `import()`, `require()`), adds `import type` / `export type` lines
textually (the parser erases them), and resolves:

- relative paths, with extension and `index` probing, and ESM-style `./x.js` meaning `./x.ts`;
- `compilerOptions.paths` aliases (with `baseUrl`) from the root `tsconfig.json`; `extends` is not followed, so
  copy aliases into the root file if they live in a base config;
- bare specifiers to `pkg:NAME` (scoped packages keep their scope), Node built-ins to `pkg:node:NAME`.

Workspace packages in a monorepo are imported by name, so map them as packages (`@map billing pkg:@acme/billing`)
or by path (`@map billing packages/billing/src/**`) and import them by path alias.

### Any other language: an edges file

Write `{"edges": [{"from": "path/a.py", "to": "path/b.py", "line": 3}, {"from": "...", "to": "pkg:requests"}]}`
with root-relative paths, and point the contract at it with `@edges FILE`. Generate the file in CI right before the
gate, and gitignore it, so it can never be stale.

### Python (bundled)

```bash
python3 -I <skill>/scripts/extract-python.py . > .conformance/python-edges.json
```

Standard library only (`ast`); reads code, never imports it. Resolves absolute imports from the root and from
`src/`, relative imports (`from ..service import x`), and `from pkg import submodule`. Everything else, standard
library included, becomes `pkg:<top-level module>`, so `@map shell pkg:subprocess` contains a capability.
`import-linter` and `tach` enforce layers natively; use them if the team already does, and keep the diagram as the
contract they are generated from.

### JavaScript via dependency-cruiser

If a project already runs it: `npx depcruise src --output-type json > .conformance/deps.json` and `@edges
.conformance/deps.json`; the gate reads dependency-cruiser's JSON directly (core modules become `pkg:node:NAME`,
npm packages `pkg:NAME`). Useful for webpack aliases or Vue/Svelte single-file components, which it resolves.

### Java and Kotlin

ArchUnit is the native tool: generate its rule from the diagram rather than maintaining both. For each component
node, a `layer("api").definedBy("..api..")`, and for each arrow `whereLayer("repo").mayOnlyBeAccessedByLayers(...)`
listing the nodes with arrows into it. Run it as a unit test. To use this gate instead, emit edges from bytecode:
`jdeps -verbose:class -e '<your packages regex>' build/classes/java/main` prints `a.B -> c.D` lines; turn each class
into its source path (`src/main/java/a/B.java`) in a short script and write the edges file.

### Go

`go list -json ./...` gives each package's `Dir` and `Imports`. Emit one edge per import from a file in the
package directory (any `.go` file, for example the first) to a file in the imported package directory, or
`pkg:<import path>` for modules outside the repo. Map nodes by directory (`@map api internal/api/**`).

### Ruby

`packwerk` enforces package dependencies natively (`package.yml` per package, `dependencies:` list): generate the
`package.yml` files from the diagram's arrows. To use this gate, emit edges by resolving constant references to
files through Zeitwerk's naming (`Billing::Invoice` → `app/models/billing/invoice.rb`), for example with
`Ripper` in a short script; plain `require` lines alone miss most Rails dependencies.

### C#

`dotnet list reference` gives project-to-project references (enough for a solution-level component contract:
map nodes to `src/Project/**`). For namespace-level rules use NetArchTest or ArchUnitNET the way ArchUnit is used
above.

## Transition tables for state contracts

The best shape is the one the code already uses to enforce transitions, exported so the gate can read it:

```ts
// src/refunds/transitions.ts: data only, no imports with side effects
export const transitions = {
  requested: ["under_review"],
  under_review: ["approved", "rejected"],
  approved: ["paid"],
} as const satisfies Record<string, readonly string[]>;
```

The transition function then checks `transitions[from].includes(to)` before writing, so the table the gate compares
is the table production obeys. XState machines work as they are (point `@transitions` at the exported machine or
its config). In other languages, write the table to JSON at build time (`python -m app.refunds.dump > …json`) or keep
it in a JSON file the code loads at startup, and point `@transitions` at the JSON.

## Traces for sequence contracts

Record calls at the boundaries the diagram draws (auth client, repository, payment adapter), in tests, to JSONL.
`assets/trace-recorder.ts` does it for TypeScript:

```ts
import { recorder } from "./trace-recorder";
const trace = recorder(".traces/checkout.jsonl", "checkout", "pays by card");
const auth = trace.wrap(realAuth, "API", "Auth");   // every method call becomes API->>Auth: <method>
const db = trace.wrap(realRepo, "API", "DB");
await checkout({ auth, db }, request);
```

Delete the trace folder before the test run (the recorder appends), and run the tests before the gate in CI.

**From OpenTelemetry**: export spans from the test run with the in-memory or file exporter, then for each trace
sort spans by start time and write a call per client span: `from` = the parent span's service (or a
`component` attribute), `to` = `peer.service` or the callee's service, `msg` = the operation name, `run` = the trace
id, `scenario` = the root span name. Twenty lines of code; keep the mapping explicit rather than guessing.

## Schemas for ER contracts

The gate reads SQL DDL. Dump it from a database migrated from scratch in CI, or commit the dump your framework
already keeps (and fail CI when it is stale):

| Stack | Command |
|---|---|
| PostgreSQL | `pg_dump --schema-only --no-owner --no-privileges "$DATABASE_URL" > db/schema.sql` |
| MySQL | `mysqldump --no-data --skip-comments db > db/schema.sql` |
| SQLite | `sqlite3 app.db .schema > db/schema.sql` |
| Rails | `config.active_record.schema_format = :sql` → `db/structure.sql` |
| Prisma | `prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > db/schema.sql` (flag names vary by version: check `--help`) |
| Drizzle | `drizzle-kit export > db/schema.sql` |
| Django | `python manage.py sqlmigrate <app> <migration>` per migration, or dump from a migrated test database |
| Flyway / Liquibase / Alembic | migrate an empty database in CI, then dump it as above |

The reader understands `CREATE TABLE` (inline and table-level keys), `ALTER TABLE … ADD CONSTRAINT` (as pg_dump
writes keys), `ALTER COLUMN … SET NOT NULL`, and `CREATE UNIQUE INDEX` (partial unique indexes do not count).
Functions, views and triggers are skipped. Table names are compared without schema prefix and quotes, lower-cased.
