# Data model

<!-- An ER contract. @schema is a DDL dump made in CI; attributes marked "pii" need an @owner, the only code
     allowed to write them. ADJUST entities, the schema path and owners. -->

```mermaid
%% @contract
%% @schema db/schema.sql
%% @owner CUSTOMERS src/accounts/**
erDiagram
  CUSTOMERS ||--o{ ORDERS : places
  ORDERS ||--|{ ORDER_LINES : contains
  CUSTOMERS {
    bigint id PK
    text email UK "pii"
    text full_name "pii"
    timestamptz created_at
  }
  ORDERS {
    bigint id PK
    bigint customer_id FK
    text status
    timestamptz created_at
  }
  ORDER_LINES {
    bigint id PK
    bigint order_id FK
    text sku
    int quantity
  }
```
