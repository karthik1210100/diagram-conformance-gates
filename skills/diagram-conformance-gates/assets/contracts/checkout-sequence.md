# Checkout call order

<!-- A sequence contract. Tests record calls at these boundaries to the @trace files (assets/trace-recorder.ts);
     each recorded run must follow this order. ADJUST participants, calls and the trace path. -->

Nothing touches the store before the session is verified and the action authorized.

```mermaid
%% @contract
%% @trace .traces/*.jsonl
sequenceDiagram
  title checkout
  participant Client
  participant API
  participant Auth
  participant Store
  participant Payments
  Client->>API: POST /checkout
  API->>Auth: verifySession(cookie)
  API->>Auth: authorize(user, "checkout")
  loop each line
    API->>Store: reserve(sku)
  end
  API->>Payments: capture(amount)
  API->>Store: markPaid(orderId)
  API-->>Client: 201
```
