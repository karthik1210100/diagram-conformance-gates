# Order lifecycle

<!-- A state contract. @transitions names the code's transition table; @field/@writers flag code that sets the
     status without going through the machine. ADJUST the states and paths. -->

An order is paid only after it was placed, and refunded only after it was paid.

```mermaid
%% @contract
%% @transitions src/domain/order-transitions.ts#transitions
%% @field status
%% @writers src/domain/order-machine.ts src/domain/order-transitions.ts
stateDiagram-v2
  [*] --> draft
  draft --> placed : place
  placed --> paid : payment captured
  placed --> cancelled : cancel
  paid --> refunded : refund
  cancelled --> [*]
  refunded --> [*]
```
