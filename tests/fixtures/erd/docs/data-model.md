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
    text name "pii"
  }
  ORDERS {
    bigint id PK
    bigint user_id FK
    text status
  }
  ORDER_ITEMS {
    bigint id PK
    bigint order_id FK
    text sku
  }
```
