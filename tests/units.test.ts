// Unit tests: the contract profile parser, the sequence automaton, the DDL reader, the import scanner,
// and the Claude Code hook. Run: bun test tests/
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile, firstDeviation } from "../skills/diagram-conformance-gates/scripts/lib/check-sequence.ts";
import { parseDdl } from "../skills/diagram-conformance-gates/scripts/lib/ddl.ts";
import { scanFile } from "../skills/diagram-conformance-gates/scripts/lib/imports.ts";
import { blocksIn, parseBlock } from "../skills/diagram-conformance-gates/scripts/lib/parse.ts";
import type { Block, ComponentContract, ErdContract, SequenceContract, StateContract } from "../skills/diagram-conformance-gates/scripts/lib/types.ts";

const parse = <T>(text: string, lang: Block["lang"] = "mermaid") => parseBlock({ file: lang === "plantuml" ? "c.puml" : "c.mmd", line: 1, text, lang }) as T;
const error = (text: string, lang: Block["lang"] = "mermaid") => { try { parse(text, lang); return ""; } catch (e) { return (e as Error).message; } };

describe("contract discovery", () => {
  test("only fenced blocks that opt in with @contract, with their line in the file", () => {
    const md = "# Doc\n\n```mermaid\nflowchart LR\n  a --> b\n```\n\n```mermaid\n%% @contract\n%% @map a src/**\nflowchart LR\n  a --> b\n```\n";
    const blocks = blocksIn("doc.md", md);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.line).toBe(9);
  });
});

describe("component profile", () => {
  test("flowchart: shapes, labels, |labels|, text links, two-way arrows, subgraphs and styling", () => {
    const c = parse<ComponentContract>(`%% @contract
%% @map web src/web/** !src/web/legacy/**
%% @map api src/api/**
%% @map db pkg:pg
flowchart LR
  subgraph edge [Public edge]
    web[Web app]
  end
  web -->|calls| api(["API"])
  api -- reads --> db[(Postgres)]
  api <--> web
  classDef hot fill:#f00
  class web hot`);
    expect([...c.nodes.keys()].sort()).toEqual(["api", "db", "web"]);
    expect(c.nodes.get("api")!.label).toBe("API");
    expect(c.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["web>api", "api>db", "api>web", "web>api"]);
    expect(c.maps.get("web")).toEqual(["src/web/**", "!src/web/legacy/**"]);
  });

  test("C4 (Mermaid and PlantUML): elements, boundaries, Rel, Rel_Back and BiRel", () => {
    const body = `%% @contract
%% @map spa src/spa/**
%% @map api src/api/**
%% @map db src/db/**
C4Component
  title Shop
  Container_Boundary(b, "Backend") {
    Component(api, "API", "Hono")
    ComponentDb(db, "Database")
  }
  Container(spa, "SPA", "React")
  Rel(spa, api, "JSON over HTTPS")
  Rel_Back(db, api, "SQL")
  BiRel(api, spa, "events")`;
    const c = parse<ComponentContract>(body);
    expect(c.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["spa>api", "api>db", "api>spa", "spa>api"]);
    const puml = parse<ComponentContract>(body.replace(/%%/g, "'").replace("C4Component", "@startuml\n!include <C4/C4_Component>\nLAYOUT_LEFT_RIGHT()") + "\n@enduml", "plantuml");
    expect(puml.hash).toBe(c.hash); // the same contract in the other notation
    expect(puml.edges).toHaveLength(4);
  });

  test("refuses what it cannot read exactly", () => {
    const head = "%% @contract\n%% @map a src/**\nflowchart LR\n";
    expect(error(head + "  a --> b --> c")).toContain("one relationship per line");
    expect(error(head + "  a & b --> c")).toContain("one relationship per line");
    expect(error(head + "  a --- b")).toContain("needs one arrowhead");
    expect(error(head + "  a --x b")).toContain("needs one arrowhead");
    expect(error(head + "  click a callback")).toContain("click");
    expect(error("%% @contract\n%% @mapp a src/**\nflowchart LR\n  a")).toContain("unknown directive @mapp");
    expect(error("%% @contract\nflowchart LR\n  a --> b")).toContain("needs @map");
    expect(error("%% @contract\n%% @map zz src/**\nflowchart LR\n  a --> b")).toContain('"zz", which is not a node');
    expect(error("' @contract\n' @map a src/**\n@startuml\n!define X Y\n@enduml", "plantuml")).toContain("preprocessor");
    expect(error("%% @contract\npie title x")).toContain("not a contract diagram type");
  });

  test("the semantic hash ignores labels, layout and comments, not arrows", () => {
    const a = parse<ComponentContract>("%% @contract\n%% @map a src/a/**\nflowchart LR\n  a[One] --> b");
    const b = parse<ComponentContract>("%% @contract\n%% a comment\n%% @map a src/a/**\nflowchart TD\n  a[Renamed]\n\n  a -->|why| b");
    const c = parse<ComponentContract>("%% @contract\n%% @map a src/a/**\nflowchart LR\n  b --> a");
    expect(b.hash).toBe(a.hash);
    expect(c.hash).not.toBe(a.hash);
  });
});

describe("state profile", () => {
  test("choices are flattened into the transitions they join", () => {
    const s = parse<StateContract>(`%% @contract
%% @field status
%% @writers src/m.ts
stateDiagram-v2
  [*] --> a
  state "Waiting for review" as b
  a --> b : submit
  b --> c
  state c <<choice>>
  c --> ok : yes
  c --> no : no
  b : the reviewer has it`);
    expect([...s.states].sort()).toEqual(["a", "b", "no", "ok"]);
    expect(s.transitions.map((t) => `${t.from}>${t.to}`)).toEqual(["a>b", "b>ok", "b>no"]);
  });

  test("refuses composite states, concurrency, forks and a contract with nothing to check", () => {
    const head = "%% @contract\n%% @field s\n%% @writers x\nstateDiagram-v2\n";
    expect(error(head + "  state a {\n  }")).toContain("composite");
    expect(error(head + "  a --> b\n  --\n  c --> d")).toContain("concurrent");
    expect(error(head + "  state f <<fork>>")).toContain("<<fork>>");
    expect(error("%% @contract\nstateDiagram-v2\n  a --> b")).toContain("needs @transitions");
    expect(error("%% @contract\n%% @field s\nstateDiagram-v2\n  a --> b")).toContain("@field needs @writers");
  });
});

describe("sequence profile and matching", () => {
  const seq = parse<SequenceContract>(`%% @contract
%% @trace t.jsonl
sequenceDiagram
  C->>A: start
  A->>+Auth: verify(token)
  Auth-->>-A: ok
  opt cached
    A->>Cache: get
  end
  loop items
    A->>DB: reserve
  end
  alt card
    A->>Pay: charge
  else invoice
    A->>DB: invoice
  end`);
  const run = (...keys: string[]) => firstDeviation(compile(seq.steps), keys);
  const S = "C->A:start", V = "A->Auth:verify", G = "A->Cache:get", R = "A->DB:reserve", P = "A->Pay:charge", I = "A->DB:invoice";

  test("replies are not calls; the title or file names the scenario", () => {
    expect(seq.participants.has("Auth")).toBe(true);
    expect(seq.scenario).toBe("c.mmd");
  });

  test("accepts what the diagram allows", () => {
    expect(run(S, V, P)).toBeNull();
    expect(run(S, V, G, R, R, R, I)).toBeNull();
  });

  test("reports where a run leaves the diagram", () => {
    expect(run(S, R, V, P)).toEqual({ index: 1, expected: [V] });
    expect(run(S, V, G, G, P)!.index).toBe(3);
    expect(run(S, V, P, I)!.index).toBe(3);
    expect(run(S, V)).toEqual({ index: 2, expected: [G, R, P, I] });
  });

  test("a long trace stays linear", () => {
    const keys = [S, V, ...Array(200_000).fill(R), P];
    const t = performance.now();
    expect(run(...keys)).toBeNull();
    expect(performance.now() - t).toBeLessThan(2000);
  });

  test("refuses par and unbalanced blocks", () => {
    expect(error("%% @contract\n%% @trace t\nsequenceDiagram\n  par a\n  end")).toContain("par blocks");
    expect(error("%% @contract\n%% @trace t\nsequenceDiagram\n  loop x\n  A->>B: c")).toContain("without end");
    expect(error("%% @contract\nsequenceDiagram\n  A->>B: c")).toContain("needs @trace");
  });
});

describe("ER profile", () => {
  test("attributes with keys and comments, cardinalities, @table and @owner", () => {
    const e = parse<ErdContract>(`%% @contract
%% @schema s.sql
%% @table CUSTOMER customers
%% @owner CUSTOMER src/crm/**
erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER }|..|| CUSTOMER : "billed to"
  CUSTOMER {
    bigint id PK
    varchar(255) email UK "pii"
    bigint org_id PK, FK
  }`);
    expect(e.relations.map((r) => [r.leftCard, r.rightCard])).toEqual([["one", "zero-or-more"], ["one-or-more", "one"]]);
    expect(e.entities.get("CUSTOMER")!.attrs.map((a) => a.keys)).toEqual([["PK"], ["UK"], ["PK", "FK"]]);
    expect(e.tableOf.get("CUSTOMER")).toBe("customers");
  });

  test("personal data needs an owner; many-to-many needs a join table", () => {
    expect(error('%% @contract\n%% @schema s\nerDiagram\n  U {\n    text email "PII"\n  }')).toContain("needs an @owner");
    expect(error("%% @contract\n%% @schema s\nerDiagram\n  A }o--o{ B : x")).toContain("join table");
    expect(error("%% @contract\n%% @schema s\n%% @writes UPDATE\\s+(\\w+)\nerDiagram\n  A")).toContain("(?<table>");
  });
});

describe("DDL reader", () => {
  test("inline and table-level keys, ALTER TABLE constraints, unique indexes, quoting and $$ bodies", () => {
    const t = parseDdl(`
      CREATE TABLE IF NOT EXISTS "Shop"."Order" (id serial PRIMARY KEY, "customerId" int NOT NULL, note text, -- comment; with a semicolon
        CONSTRAINT fk FOREIGN KEY ("customerId") REFERENCES customers (id));
      CREATE TABLE customers (id int, email text, CONSTRAINT pk PRIMARY KEY (id), UNIQUE (email));
      CREATE FUNCTION f() RETURNS void AS $$ CREATE TABLE fake (x int); $$ LANGUAGE sql;
      CREATE TABLE line (order_id int, sku text, PRIMARY KEY (order_id, sku));
      ALTER TABLE ONLY line ADD CONSTRAINT line_order FOREIGN KEY (order_id) REFERENCES "Shop"."Order"(id);
      ALTER TABLE line ALTER COLUMN sku SET NOT NULL;
      CREATE UNIQUE INDEX ix ON public.line USING btree (sku);
      CREATE UNIQUE INDEX partial ON customers (email) WHERE email IS NOT NULL;`);
    expect([...t.keys()].sort()).toEqual(["customers", "line", "order"]);
    expect(t.get("order")!.foreignKeys).toEqual([{ columns: ["customerid"], table: "customers", refColumns: ["id"] }]);
    expect(t.get("order")!.columns.get("customerid")!.notNull).toBe(true);
    expect(t.get("order")!.columns.get("note")!.notNull).toBe(false);
    expect(t.get("customers")!.primaryKey).toEqual(["id"]);
    expect(t.get("customers")!.unique).toEqual([["email"]]);
    expect(t.get("line")!.primaryKey).toEqual(["order_id", "sku"]);
    expect(t.get("line")!.foreignKeys[0]!.table).toBe("order");
    expect(t.get("line")!.columns.get("sku")!.notNull).toBe(true);
    expect(t.get("line")!.unique).toEqual([["sku"]]);
  });
});

describe("import scanner", () => {
  test("value, dynamic, require and re-export imports from the parser; type-only ones textually; with lines", () => {
    const src = `import type { A } from "./types";\nimport { b } from "./b";\n\nexport * from "./c";\nconst d = await import("./d");\nconst e = require("./e");\nexport type {\n  F,\n} from "./f";\n`;
    expect(scanFile("x.ts", src)).toEqual([
      { spec: "./b", line: 2, type: false }, { spec: "./c", line: 4, type: false }, { spec: "./d", line: 5, type: false },
      { spec: "./e", line: 6, type: false }, { spec: "./types", line: 1, type: true }, { spec: "./f", line: 9, type: true },
    ]);
  });
});

describe("guard-contracts hook", () => {
  const hook = join(import.meta.dir, "..", "skills/diagram-conformance-gates/scripts/guard-contracts.ts");
  const ask = (dir: string, input: object, ...args: string[]) => {
    const r = Bun.spawnSync(["bun", hook, ...args], { stdin: Buffer.from(JSON.stringify({ cwd: dir, ...input })), env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
    const out = r.stdout.toString().trim();
    return { code: r.exitCode, decision: out ? JSON.parse(out).hookSpecificOutput.permissionDecision : "none" };
  };

  test("asks before an edit to a contract, a new contract or a contract changed from the shell; not otherwise", () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-hook-"));
    try {
      Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
      Bun.spawnSync(["sh", "-c", "mkdir -p docs src && printf '%%%% @contract\\nflowchart LR\\n' > docs/arch.mmd && echo x > src/a.ts && git add ."], { cwd: dir });
      expect(ask(dir, { tool_name: "Edit", tool_input: { file_path: join(dir, "docs/arch.mmd") } })).toEqual({ code: 0, decision: "ask" });
      expect(ask(dir, { tool_name: "Edit", tool_input: { file_path: join(dir, "docs/arch.mmd") } }, "--deny").decision).toBe("deny");
      expect(ask(dir, { tool_name: "Write", tool_input: { file_path: join(dir, "docs/new.md"), content: "```mermaid\n%% @contract\n```" } }).decision).toBe("ask");
      expect(ask(dir, { tool_name: "Edit", tool_input: { file_path: join(dir, "src/a.ts") } }).decision).toBe("none");
      expect(ask(dir, { tool_name: "Bash", tool_input: { command: "sed -i 's/a/b/' docs/arch.mmd" } }).decision).toBe("ask");
      expect(ask(dir, { tool_name: "Bash", tool_input: { command: "echo '  a --> b' >> docs/arch.mmd" } }).decision).toBe("ask");
      expect(ask(dir, { tool_name: "Bash", tool_input: { command: "cat docs/arch.mmd | head" } }).decision).toBe("none");
      expect(ask(dir, { tool_name: "Edit", tool_input: { file_path: join(dir, "baseline.json") } }, "baseline.json").decision).toBe("ask");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the skill's own examples", () => {
  const skill = join(import.meta.dir, "..", "skills/diagram-conformance-gates");
  test("every contract in the references and templates is inside the profile", async () => {
    const files = ["references/*.md", "assets/contracts/*.md"].flatMap((g) => [...new Bun.Glob(g).scanSync({ cwd: skill })]);
    let count = 0;
    for (const f of files) {
      for (const block of blocksIn(f, await Bun.file(join(skill, f)).text())) {
        expect(() => parseBlock(block)).not.toThrow();
        count++;
      }
    }
    expect(count).toBeGreaterThanOrEqual(8);
  });
});

describe("trace recorder", () => {
  test("wrapped methods are recorded in call order with where they were called from, and still run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-trace-"));
    try {
      const { recorder } = await import("../skills/diagram-conformance-gates/assets/trace-recorder.ts");
      const t = recorder(join(dir, "t.jsonl"), "checkout", "r1");
      const auth = t.wrap({ verify: (x: string) => x.length, name: "auth" }, "API", "Auth");
      t.call("Client", "API", "POST /checkout");
      expect(auth.verify("abc")).toBe(3);
      expect(auth.name).toBe("auth");
      const lines = (await Bun.file(join(dir, "t.jsonl")).text()).trim().split("\n").map((l) => JSON.parse(l));
      expect(lines.map((l) => `${l.from}->${l.to}:${l.msg}`)).toEqual(["Client->API:POST /checkout", "API->Auth:verify"]);
      expect(lines[1].at).toMatch(/^tests\/units\.test\.ts:\d+$/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
