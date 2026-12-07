# Checkout

```mermaid
%% @contract
%% @trace .traces/*.jsonl
sequenceDiagram
  title checkout
  participant Client
  participant API
  participant Auth
  participant DB
  autonumber
  Client->>API: POST /checkout
  API->>+Auth: verify(token)
  Auth-->>-API: ok
  Note over API,Auth: nothing touches the database before this
  opt has a coupon
    API->>DB: loadCoupon(code)
  end
  loop each item
    API->>DB: reserve(sku)
  end
  alt card
    API->>DB: insertOrder(order)
  else invoice
    API->>DB: insertInvoiceOrder(order)
  end
  API-->>Client: 201
```
