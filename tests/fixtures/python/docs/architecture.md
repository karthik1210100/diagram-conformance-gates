```mermaid
%% @contract
%% @edges .conformance/edges.json
%% @map api app/api/**
%% @map service app/service/**
%% @map db app/db/** pkg:sqlalchemy
%% @map clients app/clients/** pkg:requests
flowchart TD
  api --> service
  service --> db
  service --> clients
```
