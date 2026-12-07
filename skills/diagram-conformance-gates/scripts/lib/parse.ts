// Parses contract diagrams: a strict, line-per-statement profile of Mermaid (flowchart, C4, stateDiagram-v2,
// sequenceDiagram, erDiagram) and of PlantUML C4. Anything outside the profile is an error, never skipped:
// a contract the gate half-understands would pass code it should fail.
import type {
  Block, Cardinality, ComponentContract, Contract, Directive, ErdContract, SeqStep, SequenceContract, StateContract,
} from "./types.ts";
import { ContractError } from "./types.ts";

const ID = String.raw`[A-Za-z_][\w.-]*`;
const SEQ_ID = String.raw`[A-Za-z_][\w.]*`; // no "-": in "Auth-->>-API" it belongs to the arrow
const DEFAULT_EXCLUDE = ["**/node_modules/**", "**/dist/**", "**/build/**", "**/coverage/**", "**/.git/**", "**/vendor/**"];
const TEST_FILES = ["**/*.test.*", "**/*.spec.*", "**/__tests__/**", "**/test/**", "**/tests/**", "**/spec/**"];

/** The diagram blocks in a file that opted in with `@contract`. */
export function blocksIn(file: string, text: string): Block[] {
  if (!text.includes("@contract")) return [];
  if (/\.(puml|plantuml)$/i.test(file)) return [{ file, line: 1, text, lang: "plantuml" }];
  if (!/\.(md|markdown)$/i.test(file)) return [{ file, line: 1, text, lang: "mermaid" }];
  const blocks: Block[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i]!.match(/^(\s*)(`{3,}|~{3,})\s*(mermaid|plantuml)\s*$/);
    if (!open) continue;
    const fence = open[2]!;
    const start = i + 1;
    let end = start;
    while (end < lines.length && !lines[end]!.trim().startsWith(fence)) end++;
    const body = lines.slice(start, end).join("\n");
    if (/@contract\b/.test(body)) blocks.push({ file, line: start + 1, text: body, lang: open[3] === "plantuml" ? "plantuml" : "mermaid", index: blocks.length + 1 });
    i = end;
  }
  return blocks;
}

/** Splits a block into directives and diagram statements (comments and blank lines dropped). */
function split(block: Block) {
  const comment = block.lang === "plantuml" ? /^\s*'\s?(.*)$/ : /^\s*%%\s?(.*)$/;
  const directives: Directive[] = [];
  const statements: { text: string; line: number }[] = [];
  block.text.split("\n").forEach((raw, i) => {
    const line = block.line + i;
    const c = raw.match(comment);
    if (c) {
      const d = c[1]!.trim().match(/^@([\w-]+)\s*(.*)$/);
      if (d) directives.push({ name: d[1]!, args: d[2]!.trim() ? d[2]!.trim().split(/\s+/) : [], line });
      return;
    }
    const text = raw.trim();
    if (text) statements.push({ text, line });
  });
  return { directives, statements };
}

/** Parses one contract block. Throws ContractError with file:line on anything outside the profile. */
export function parseBlock(block: Block): Contract {
  const { directives, statements } = split(block);
  const id = `${block.file}#L${block.line}`;
  const fail = (line: number, message: string): never => { throw new ContractError(`${block.file}:${line}`, message); };
  const known = new Set(KNOWN_DIRECTIVES);
  for (const d of directives) if (!known.has(d.name)) fail(d.line, `unknown directive @${d.name} (known: ${KNOWN_DIRECTIVES.join(", ")})`);
  const body = statements.filter((s) => !/^@(start|end)uml\b/.test(s.text) && !/^!include\b/.test(s.text));
  const header = body[0];
  if (!header) return fail(block.line, "the contract has no diagram");
  const base = { id, key: `${block.file}#${block.index ?? 1}`, file: block.file, line: block.line, directives, hash: "" };
  const rest = body.slice(1);
  let contract: Contract;
  if (/^(flowchart|graph)\b/.test(header.text)) contract = flowchart(base, rest, fail);
  else if (/^C4(Context|Container|Component)\b/.test(header.text) || block.lang === "plantuml") contract = c4(base, block.lang === "plantuml" ? body : rest, fail);
  else if (/^stateDiagram(-v2)?\b/.test(header.text)) contract = stateDiagram(base, rest, fail);
  else if (/^sequenceDiagram\b/.test(header.text)) contract = sequence(base, rest, fail);
  else if (/^erDiagram\b/.test(header.text)) contract = erDiagram(base, rest, fail);
  else return fail(header.line, `"${header.text}" is not a contract diagram type (flowchart, C4Component, stateDiagram-v2, sequenceDiagram, erDiagram)`);
  contract.hash = semanticHash(contract);
  return contract;
}

const KNOWN_DIRECTIVES = [
  "contract", "map", "scope", "exclude", "include-tests", "type-imports", "edges",
  "transitions", "field", "writers", "scan", "trace", "scenario",
  "schema", "table", "owner", "tables", "columns", "writes",
];

type Fail = (line: number, message: string) => never;
type BaseFields = Omit<ComponentContract, "kind" | "nodes" | "edges" | "maps" | "scope" | "exclude" | "typeImports">;

const all = (ds: Directive[], name: string) => ds.filter((d) => d.name === name);
const one = (ds: Directive[], name: string, fail: Fail) => {
  const found = all(ds, name);
  if (found.length > 1) fail(found[1]!.line, `@${name} may appear once`);
  return found[0];
};
const excludes = (ds: Directive[]) => [
  ...DEFAULT_EXCLUDE,
  ...(all(ds, "include-tests").length ? [] : TEST_FILES),
  ...all(ds, "exclude").flatMap((d) => d.args),
];

// ---------- component contracts: flowchart ----------

// A node with an optional shape: a[Label], a(Label), a[(Label)], a((Label)), a{Label}, a>Label], a@{ ... }.
const NODE = new RegExp(String.raw`^(${ID})\s*(?:(\[\[|\[\(|\(\[|\(\(|\{\{|\[\/|\[\\|\[|\(|\{|>|@\{)([\s\S]*?)(\]\]|\)\]|\]\)|\)\)|\}\}|\/\]|\\\]|\]|\)|\}))?\s*(?::::[\w-]+)?$`);
// One link: -->, --->, ==>, -.->, <-->, with an optional |label|, or the text form -- label -->.
const LINK = String.raw`(<?)(?:(-{2,}>|={2,}>|-\.+->)(?:\|[^|]*\|)?|--\s[^>]*?-{2,}>|==\s[^>]*?={2,}>|-\.\s[^>]*?\.+->)`;
const EDGE = new RegExp(String.raw`^(.+?)\s*${LINK}\s*(.+)$`);

function nodeOf(text: string): { id: string; label: string } | undefined {
  const m = text.trim().match(NODE);
  if (!m) return undefined;
  const label = (m[3] ?? "").trim().replace(/^"(.*)"$/, "$1");
  return { id: m[1]!, label: label || m[1]! };
}

function componentBase(base: BaseFields, ds: Directive[], fail: Fail) {
  const maps = new Map<string, string[]>();
  for (const d of all(ds, "map")) {
    const [node, ...globs] = d.args;
    if (!node || !globs.length) fail(d.line, "@map needs a node and at least one glob: @map api src/api/**");
    maps.set(node!, [...(maps.get(node!) ?? []), ...globs]);
  }
  const edges = one(ds, "edges", fail);
  const types = one(ds, "type-imports", fail);
  if (types && !["count", "ignore"].includes(types.args[0] ?? "")) fail(types.line, "@type-imports takes count or ignore");
  return {
    ...base, kind: "component" as const, maps,
    scope: all(ds, "scope").flatMap((d) => d.args),
    exclude: excludes(ds),
    typeImports: types?.args[0] !== "ignore",
    edgesFile: edges?.args[0],
  };
}

function finishComponent(c: ComponentContract, fail: Fail): ComponentContract {
  for (const e of c.edges) for (const n of [e.from, e.to]) if (!c.nodes.has(n)) c.nodes.set(n, { label: n, line: e.line });
  for (const [node, globs] of c.maps) {
    if (!c.nodes.has(node)) fail(all(c.directives, "map").find((d) => d.args[0] === node)!.line, `@map names "${node}", which is not a node in the diagram`);
    if (globs.every((g) => g.startsWith("!"))) fail(c.line, `@map ${node} has only exclusions`);
  }
  if (!c.maps.size) fail(c.line, "a component contract needs @map lines that tie its nodes to code: %% @map api src/api/**");
  return c;
}

function flowchart(base: BaseFields, lines: { text: string; line: number }[], fail: Fail): ComponentContract {
  const c: ComponentContract = { ...componentBase(base, base.directives, fail), nodes: new Map(), edges: [] };
  let depth = 0;
  for (const { text, line } of lines) {
    if (/^subgraph\b/.test(text)) { depth++; const id = text.match(new RegExp(`^subgraph\\s+(${ID})`))?.[1]; if (id) c.nodes.delete(id); continue; }
    if (text === "end") { if (--depth < 0) fail(line, "end without subgraph"); continue; }
    if (/^(direction|classDef|class|style|linkStyle)\b/.test(text)) continue;
    if (/^click\b/.test(text)) fail(line, "click handlers do not belong in a contract");
    const edge = text.match(EDGE);
    if (edge) {
      const [, left, back, , right] = edge;
      if (new RegExp(LINK).test(right!) || /&/.test(left!) || /&/.test(right!))
        fail(line, "one relationship per line: write A --> B and B --> C on separate lines, without &");
      const a = nodeOf(left!), b = nodeOf(right!);
      if (!a || !b) fail(line, `cannot read the nodes in "${text}"`);
      for (const n of [a!, b!]) if (!c.nodes.has(n.id) || n.label !== n.id) c.nodes.set(n.id, { label: n.label, line });
      c.edges.push({ from: a!.id, to: b!.id, line });
      if (back) c.edges.push({ from: b!.id, to: a!.id, line });
      continue;
    }
    if (/(---|===|-\.-|--[xo]\b|<--|--)/.test(text))
      fail(line, `"${text}": every link needs one arrowhead that says which side depends on which (A --> B means A may use B)`);
    const n = nodeOf(text);
    if (!n) fail(line, `"${text}" is outside the contract profile (nodes, A --> B links, subgraph/end, styling)`);
    c.nodes.set(n!.id, { label: n!.label, line });
  }
  if (depth) fail(lines.at(-1)?.line ?? base.line, "subgraph without end");
  return finishComponent(c, fail);
}

// ---------- component contracts: C4 (Mermaid C4Component/C4Container/C4Context, PlantUML C4) ----------

function c4Args(text: string): string[] {
  const inner = text.slice(text.indexOf("(") + 1, text.lastIndexOf(")"));
  const args: string[] = [];
  let cur = "", quoted = false;
  for (const ch of inner) {
    if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { args.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  args.push(cur.trim());
  return args;
}

function c4(base: BaseFields, lines: { text: string; line: number }[], fail: Fail): ComponentContract {
  const c: ComponentContract = { ...componentBase(base, base.directives, fail), nodes: new Map(), edges: [] };
  let depth = 0;
  for (const { text, line } of lines) {
    if (/^(title|UpdateLayoutConfig|UpdateElementStyle|UpdateRelStyle|UpdateBoundaryStyle|AddElementTag|AddRelTag|AddBoundaryTag|LAYOUT_\w+|SHOW_\w+|HIDE_\w+|skinparam)\b/.test(text)) continue;
    if (/^!/.test(text)) fail(line, `"${text}": PlantUML preprocessor lines other than !include can change what the diagram means`);
    if (/^C4(Context|Container|Component)\b/.test(text)) continue;
    const boundary = text.match(/^(\w*Boundary)\s*\(([^)]*)\)\s*\{\s*$/);
    if (boundary) { depth++; continue; }
    if (text === "}") { if (--depth < 0) fail(line, "} without a boundary"); continue; }
    const element = text.match(/^(Person|System|Container|Component)(Db|Queue)?(_Ext)?\s*\(/);
    if (element) {
      const [alias, label] = c4Args(text);
      if (!alias || !new RegExp(`^${ID}$`).test(alias)) fail(line, `cannot read the alias in "${text}"`);
      c.nodes.set(alias!, { label: label?.replace(/^"|"$/g, "") || alias!, line });
      continue;
    }
    const rel = text.match(/^(BiRel|Rel)(_Back|_Neighbor|_Back_Neighbor|_U|_D|_L|_R|_Up|_Down|_Left|_Right)?\s*\(/);
    if (rel) {
      const [from, to] = c4Args(text);
      if (!from || !to) fail(line, `cannot read both ends of "${text}"`);
      const back = rel[2]?.startsWith("_Back");
      c.edges.push(back ? { from: to!, to: from!, line } : { from: from!, to: to!, line });
      if (rel[1] === "BiRel") c.edges.push(back ? { from: from!, to: to!, line } : { from: to!, to: from!, line });
      continue;
    }
    fail(line, `"${text}" is outside the C4 contract profile (Person/System/Container/Component, *Boundary { }, Rel/BiRel)`);
  }
  if (depth) fail(base.line, "a boundary is missing its closing }");
  return finishComponent(c, fail);
}

// ---------- state machines ----------

function stateDiagram(base: BaseFields, lines: { text: string; line: number }[], fail: Fail): StateContract {
  const ds = base.directives;
  const states = new Set<string>();
  const choices = new Set<string>();
  let raw: { from: string; to: string; event?: string; line: number }[] = [];
  let inNote = false;
  for (const { text, line } of lines) {
    if (inNote) { if (/^end note$/.test(text)) inNote = false; continue; }
    if (/^note\b/.test(text)) { if (!text.includes(":")) inNote = true; continue; }
    if (/^(direction|classDef|class|style)\b/.test(text)) continue;
    if (text === "--") fail(line, "concurrent regions (--) are outside the profile: give each region its own contract");
    const t = text.match(new RegExp(String.raw`^(\[\*\]|${ID})(?::::[\w-]+)?\s*-->\s*(\[\*\]|${ID})(?::::[\w-]+)?\s*(?::\s*(.*))?$`));
    if (t) {
      raw.push({ from: t[1]!, to: t[2]!, event: t[3]?.trim() || undefined, line });
      for (const s of [t[1]!, t[2]!]) if (s !== "[*]") states.add(s);
      continue;
    }
    const decl = text.match(new RegExp(String.raw`^state\s+(?:"[^"]*"\s+as\s+)?(${ID})\s*(<<\w+>>)?\s*(\{)?$`));
    if (decl) {
      if (decl[3]) fail(line, "composite states are outside the profile: give the inner machine its own contract");
      if (decl[2] === "<<choice>>") choices.add(decl[1]!);
      else if (decl[2]) fail(line, `${decl[2]} is outside the profile (only <<choice>> is)`);
      states.add(decl[1]!);
      continue;
    }
    if (new RegExp(String.raw`^${ID}\s*:`).test(text)) { states.add(text.split(/\s*:/)[0]!); continue; }
    fail(line, `"${text}" is outside the state contract profile (A --> B : event, [*], state X <<choice>>, notes)`);
  }
  // A choice is a junction, not a state the code stores: A --> choice --> B becomes A --> B.
  for (let guard = 0; [...choices].some((ch) => raw.some((t) => t.to === ch)) && guard < 100; guard++) {
    const next: typeof raw = [];
    for (const t of raw) {
      if (!choices.has(t.to)) { if (!choices.has(t.from)) next.push(t); continue; }
      for (const out of raw.filter((o) => o.from === t.to)) next.push({ from: t.from, to: out.to, event: t.event ?? out.event, line: t.line });
    }
    raw = next;
  }
  for (const ch of choices) states.delete(ch);
  const transitionsDir = one(ds, "transitions", fail);
  const field = one(ds, "field", fail);
  const writers = all(ds, "writers").flatMap((d) => d.args);
  if (field && !writers.length) fail(field.line, "@field needs @writers: the files allowed to set it");
  if (!transitionsDir && !field) fail(base.line, "a state contract needs @transitions (the code's transition table) or @field + @writers (the direct-write tripwire), or both");
  return {
    ...base, kind: "state", states,
    transitions: raw.filter((t) => t.from !== "[*]" && t.to !== "[*]"),
    transitionsSource: transitionsDir?.args[0], field: field?.args[0], writers,
    scan: all(ds, "scan").flatMap((d) => d.args), exclude: excludes(ds),
  };
}

// ---------- sequences ----------

/** The operation a message names: "verify(token)" -> "verify", "POST /orders" -> "POST /orders". */
export const operation = (label: string) => label.split("(")[0]!.replace(/\s+/g, " ").trim();

function sequence(base: BaseFields, lines: { text: string; line: number }[], fail: Fail): SequenceContract {
  const ds = base.directives;
  const participants = new Set<string>();
  let title = "";
  const root: SeqStep[] = [];
  const stack: { kind: string; line: number; steps: SeqStep[]; node?: SeqStep }[] = [{ kind: "root", line: base.line, steps: root }];
  const top = () => stack.at(-1)!;
  for (const { text, line } of lines) {
    if (/^(autonumber|activate|deactivate|link|links)\b/.test(text) || /^note\b/i.test(text)) continue;
    const t = text.match(/^title\s*:?\s*(.*)$/);
    if (t) { title = t[1]!.trim(); continue; }
    const p = text.match(new RegExp(String.raw`^(participant|actor)\s+(${SEQ_ID})(?:\s+as\s+.*)?$`));
    if (p) { participants.add(p[2]!); continue; }
    const block = text.match(/^(loop|opt|alt|rect|box|par|critical|break)\b/);
    if (block) {
      const kind = block[1]!;
      if (["par", "critical", "break"].includes(kind)) fail(line, `${kind} blocks are outside the profile (loop, opt, alt/else are in it)`);
      if (kind === "rect" || kind === "box") { stack.push({ kind, line, steps: top().steps }); continue; }
      const node: SeqStep = kind === "alt" ? { type: "alt", branches: [[]], line } : { type: kind as "loop" | "opt", body: [], line };
      top().steps.push(node);
      stack.push({ kind, line, steps: node.type === "alt" ? node.branches[0]! : node.body, node });
      continue;
    }
    if (/^else\b/.test(text)) {
      const cur = top();
      if (cur.kind !== "alt" || cur.node?.type !== "alt") fail(line, "else outside an alt block");
      const branch: SeqStep[] = [];
      (cur.node as Extract<SeqStep, { type: "alt" }>).branches.push(branch);
      cur.steps = branch;
      continue;
    }
    if (text === "end") { if (stack.length === 1) fail(line, "end without a block"); stack.pop(); continue; }
    const m = text.match(new RegExp(String.raw`^(${SEQ_ID})\s*(<<-->>|<<->>|-->>|->>|--x|-x|--\)|-\)|-->|->)\s*[+-]?\s*(${SEQ_ID})\s*:\s*(.*)$`));
    if (m) {
      const [, from, arrow, to, label] = m;
      participants.add(from!).add(to!);
      if (arrow!.startsWith("<<")) fail(line, "two-way arrows are outside the profile: write the call and the reply as two messages");
      if (arrow!.startsWith("--")) continue; // a reply: the call that caused it is what the gate orders
      top().steps.push({ type: "msg", from: from!, to: to!, key: `${from}->${to}:${operation(label!)}`, label: label!.trim(), line });
      continue;
    }
    fail(line, `"${text}" is outside the sequence contract profile (participant, A->>B: op, loop/opt/alt/else/end)`);
  }
  if (stack.length > 1) fail(top().line, `${top().kind} without end`);
  const traces = all(ds, "trace").flatMap((d) => d.args);
  if (!traces.length) fail(base.line, "a sequence contract needs @trace: the JSONL file(s) your tests write, e.g. %% @trace .traces/*.jsonl");
  return { ...base, kind: "sequence", participants, steps: root, traces, scenario: one(ds, "scenario", fail)?.args.join(" ") || title || base.file };
}

// ---------- entity-relationship ----------

const CARD_LEFT: Record<string, Cardinality> = { "|o": "zero-or-one", "||": "one", "}o": "zero-or-more", "}|": "one-or-more" };
const CARD_RIGHT: Record<string, Cardinality> = { "o|": "zero-or-one", "||": "one", "o{": "zero-or-more", "|{": "one-or-more" };

function erDiagram(base: BaseFields, lines: { text: string; line: number }[], fail: Fail): ErdContract {
  const ds = base.directives;
  const entities: ErdContract["entities"] = new Map();
  const relations: ErdContract["relations"] = [];
  let open: string | undefined;
  for (const { text, line } of lines) {
    if (open) {
      if (text === "}") { open = undefined; continue; }
      const a = text.match(/^([A-Za-z_][\w\-[\]()]*)\s+([A-Za-z_*][\w\-[\]()]*)\s*((?:PK|FK|UK)(?:\s*,\s*(?:PK|FK|UK))*)?\s*(?:"([^"]*)")?$/);
      if (!a) fail(line, `"${text}" is not an attribute (type name [PK|FK|UK] ["comment"])`);
      entities.get(open)!.attrs.push({ type: a![1]!, name: a![2]!, keys: (a![3] ?? "").split(/\s*,\s*/).filter(Boolean), comment: a![4] ?? "", line });
      continue;
    }
    if (/^(direction|classDef|class|style)\b/.test(text)) continue;
    const e = text.match(new RegExp(String.raw`^(${ID})\s*\{\s*(\})?$`));
    if (e) {
      if (!entities.has(e[1]!)) entities.set(e[1]!, { line, attrs: [] });
      if (!e[2]) open = e[1]!;
      continue;
    }
    const r = text.match(new RegExp(String.raw`^(${ID})\s+(\|o|\|\||\}o|\}\|)(--|\.\.)(o\||\|\||o\{|\|\{)\s+(${ID})\s*:\s*(.+)$`));
    if (r) {
      const [, left, l, , rr, right, label] = r;
      const leftCard = CARD_LEFT[l!]!, rightCard = CARD_RIGHT[rr!]!;
      if (leftCard.endsWith("more") && rightCard.endsWith("more"))
        fail(line, `${left} and ${right} are many-to-many: draw the join table as its own entity with two one-to-many relationships`);
      relations.push({ left: left!, right: right!, leftCard, rightCard, label: label!.replace(/^"|"$/g, "").trim(), line });
      for (const n of [left!, right!]) if (!entities.has(n)) entities.set(n, { line, attrs: [] });
      continue;
    }
    if (new RegExp(String.raw`^${ID}$`).test(text)) { if (!entities.has(text)) entities.set(text, { line, attrs: [] }); continue; }
    fail(line, `"${text}" is outside the ER contract profile (ENTITY { attrs }, A ||--o{ B : label with symbol cardinalities)`);
  }
  if (open) fail(base.line, `entity ${open} is missing its closing }`);
  const tableOf = new Map<string, string>();
  for (const d of all(ds, "table")) {
    if (d.args.length !== 2) fail(d.line, "@table takes an entity and a table name: @table CUSTOMER customers");
    if (!entities.has(d.args[0]!)) fail(d.line, `@table names "${d.args[0]}", which is not an entity in the diagram`);
    tableOf.set(d.args[0]!, d.args[1]!);
  }
  const owners = new Map<string, string[]>();
  for (const d of all(ds, "owner")) {
    const [entity, ...globs] = d.args;
    if (!entity || !globs.length) fail(d.line, "@owner takes an entity and the globs of the files allowed to write it");
    if (!entities.has(entity!)) fail(d.line, `@owner names "${entity}", which is not an entity in the diagram`);
    owners.set(entity!, [...(owners.get(entity!) ?? []), ...globs]);
  }
  for (const [name, e] of entities)
    if (e.attrs.some((a) => /\bpii\b/i.test(a.comment)) && !owners.has(name))
      fail(e.line, `${name} holds personal data (an attribute is marked "pii"), so it needs an @owner: the only code allowed to write it`);
  const columns = one(ds, "columns", fail);
  if (columns && !["exact", "subset"].includes(columns.args[0] ?? "")) fail(columns.line, "@columns takes exact or subset");
  const writes = all(ds, "writes").map((d) => {
    const source = d.args.join(" ");
    try {
      const re = new RegExp(source, "g");
      if (!source.includes("?<table>")) throw new Error("it needs a (?<table>...) group");
      return re;
    } catch (err) { return fail(d.line, `@writes ${source}: ${(err as Error).message}`); }
  });
  return {
    ...base, kind: "erd", entities, relations, schema: one(ds, "schema", fail)?.args[0], tableOf, owners,
    tables: all(ds, "tables").flatMap((d) => d.args), columns: (columns?.args[0] as "exact" | "subset") ?? "exact",
    scan: all(ds, "scan").flatMap((d) => d.args), exclude: [...excludes(ds), "**/migrations/**", "**/migrate/**", "**/seeds/**"], writes,
  };
}

// ---------- semantic hash: what the contract means, not how it is drawn ----------

function semanticHash(c: Contract): string {
  const sorted = (xs: string[]) => [...xs].sort();
  const dirs = sorted(c.directives.map((d) => `${d.name} ${d.args.join(" ")}`));
  let meaning: unknown;
  switch (c.kind) {
    case "component": meaning = [sorted([...c.nodes.keys()]), sorted(c.edges.map((e) => `${e.from}>${e.to}`))]; break;
    case "state": meaning = [sorted([...c.states]), sorted(c.transitions.map((t) => `${t.from}>${t.to}`))]; break;
    case "sequence": meaning = JSON.stringify(c.steps, (k, v) => (k === "line" || k === "label" ? undefined : v)); break;
    case "erd": meaning = [
      sorted([...c.entities].map(([n, e]) => `${n}:${sorted(e.attrs.map((a) => `${a.name}/${sorted(a.keys).join(",")}/${a.comment}`)).join(";")}`)),
      sorted(c.relations.map((r) => `${r.left}|${r.leftCard}|${r.rightCard}|${r.right}`)),
    ];
  }
  return new Bun.CryptoHasher("sha256").update(JSON.stringify([c.kind, meaning, dirs])).digest("hex").slice(0, 16);
}
