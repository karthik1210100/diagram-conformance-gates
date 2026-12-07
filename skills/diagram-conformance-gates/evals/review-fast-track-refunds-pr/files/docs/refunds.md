# Refund flow

Approved by finance, 2026-Q3. Every refund is reviewed by a person before it is approved, and only approved
refunds are paid out. The reviewer and decision are recorded for the audit trail.

```mermaid
stateDiagram-v2
  [*] --> requested
  requested --> under_review : reviewer assigned
  under_review --> approved : reviewer approves
  under_review --> rejected : reviewer rejects
  approved --> paid : payout sent
  rejected --> [*]
  paid --> [*]
```
