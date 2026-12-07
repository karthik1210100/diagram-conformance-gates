# Components

`http` authenticates and routes. `support` holds the support console's features and owns tickets. `accounts` owns
customer accounts; other modules use only its public API in `src/accounts/index.ts`, never its internals. Only
`store` opens the database; `http` uses it to start the app.

```mermaid
%% @contract
%% @map http src/http/** src/server.ts
%% @map support src/support/**
%% @map accounts src/accounts/index.ts
%% @map accounts_internal src/accounts/** !src/accounts/index.ts
%% @map store src/store/** pkg:bun:sqlite
%% @scope src/**
flowchart LR
  http --> support
  http --> accounts
  http --> store
  support --> accounts[accounts public API]
  support --> store
  accounts --> accounts_internal[accounts internals]
  accounts --> store
  accounts_internal --> store[(store)]
```
