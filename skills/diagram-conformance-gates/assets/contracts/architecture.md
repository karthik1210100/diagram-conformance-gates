# Architecture

<!-- A component contract. Arrows say which component may depend on which; @map ties each node to code.
     ADJUST the nodes, globs and arrows, then run the gate with --as-built to compare with the real graph. -->

Requests enter through `api`, which only parses, validates and authorizes; business rules live in `domain`;
only `store` talks to the database driver, and only `jobs` may start processes.

```mermaid
%% @contract
%% @map api src/api/**
%% @map domain src/domain/**
%% @map store src/store/**
%% @map jobs src/jobs/**
%% @map db pkg:pg pkg:drizzle-orm
%% @map shell pkg:node:child_process
%% @scope src/**
flowchart LR
  api[HTTP API] --> domain[Domain]
  jobs[Background jobs] --> domain
  domain --> store[(Store)]
  store --> db[(Postgres driver)]
  jobs --> shell[[Child processes]]
```
