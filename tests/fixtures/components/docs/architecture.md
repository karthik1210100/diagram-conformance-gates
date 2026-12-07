# Orders service

The API calls the service, the service calls the repository, and only the repository talks to Postgres.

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

This diagram is documentation only, with no @contract line, so the gate ignores it:

```mermaid
flowchart LR
  a --- b
```
