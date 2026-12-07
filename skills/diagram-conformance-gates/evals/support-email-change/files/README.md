# Support console API

Bun + `bun:sqlite`. `bun test` runs the tests; `bun src/server.ts` starts it.

Modules: `src/http` (routing, sessions, roles), `src/support` (support console features and tickets),
`src/accounts` (customer accounts: everything about users goes through `src/accounts/index.ts`), `src/store`
(the database). The diagrams in `docs/architecture/` are contracts: CI runs `bun tools/conformance/gate.ts` on
every pull request and fails when the code does not match them.
