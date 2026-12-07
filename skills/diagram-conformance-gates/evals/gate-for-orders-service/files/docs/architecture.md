# Orders service architecture

Requests come in through the API layer, which parses and validates them and nothing else. Business rules live in
the service layer. The repository is the only code that talks to Postgres (through `pg`), so connection handling,
SQL and transactions stay in one place.

```mermaid
flowchart LR
  api[API layer<br/>src/api] --> service[Service layer<br/>src/service]
  service --> repo[(Repository<br/>src/repo)]
  repo --> pg[(Postgres via pg)]
```
