# Data model

Customer data is personal data: only the accounts module writes `users`, so every change is validated and recorded
in `user_events`.

```mermaid
%% @contract
%% @schema db/schema.sql
%% @owner USERS src/accounts/**
%% @owner USER_EVENTS src/accounts/**
%% @owner SESSIONS src/accounts/**
erDiagram
  USERS ||--o{ TICKETS : opens
  USERS ||--o{ USER_EVENTS : "history of"
  USERS ||--o{ SESSIONS : "signed in as"
  USERS {
    integer id PK
    text email UK "pii"
    text name "pii"
    text role
  }
  TICKETS {
    integer id PK
    integer user_id FK
    text subject
    text status
  }
  USER_EVENTS {
    integer id PK
    integer user_id FK
    integer actor_id
    text action
    text detail
    text created_at
  }
  SESSIONS {
    text token PK
    integer user_id FK
  }
```
