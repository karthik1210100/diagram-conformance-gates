# Architecture of the gate

The gate checks itself: this diagram is a contract, and CI runs the gate on this repository.

- `cli` (`gate.ts`) wires everything together and is the only module that prints or exits.
- `parse` turns diagrams into contracts and knows nothing about code.
- `checks` compare one contract type each with what the code does; they never parse diagrams or print.
- `extract` reads the repository: file lists, imports, SQL DDL, git history.
- `report` formats findings. `types` is shared vocabulary, depending on nothing.
- `hook` (the Claude Code guard) and `pyextract` (the Python extractor) stand alone, so each can be copied by itself.

```mermaid
%% @contract
%% @map cli skills/diagram-conformance-gates/scripts/gate.ts
%% @map hook skills/diagram-conformance-gates/scripts/guard-contracts.ts
%% @map pyextract skills/diagram-conformance-gates/scripts/extract-python.py
%% @map parse skills/diagram-conformance-gates/scripts/lib/parse.ts
%% @map checks skills/diagram-conformance-gates/scripts/lib/check-*.ts
%% @map extract skills/diagram-conformance-gates/scripts/lib/{imports,ddl,git,files}.ts
%% @map report skills/diagram-conformance-gates/scripts/lib/report.ts
%% @map types skills/diagram-conformance-gates/scripts/lib/types.ts
%% @scope skills/diagram-conformance-gates/scripts/**
flowchart TD
  cli[gate.ts] --> parse
  cli --> checks
  cli --> extract
  cli --> report
  cli --> types
  checks --> extract
  checks --> types
  parse --> types
  extract --> types
  report --> types
  hook[guard-contracts.ts]
  pyextract[extract-python.py]
```
