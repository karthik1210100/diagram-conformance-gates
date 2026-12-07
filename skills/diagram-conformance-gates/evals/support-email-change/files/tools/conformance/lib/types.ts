// Shared types: what a contract says, what the code does, and what the gate reports.

export type Severity = "error" | "warning";

export type Finding = {
  rule: string; // e.g. "component/undeclared-edge"
  severity: Severity;
  contract: string; // "docs/architecture.md#L12": where the diagram is
  message: string;
  file?: string;
  line?: number;
  hint?: string; // what to do about it
  key: string; // no line numbers (the contract is "file#index"), so a baseline survives unrelated edits
};

/** A `%% @name args` line inside a diagram (`' @name args` in PlantUML). */
export type Directive = { name: string; args: string[]; line: number };

/** One diagram block: a whole .mmd/.puml file, or one ```mermaid fence in a Markdown file. */
/** `index` counts contract blocks within the file (1, 2, ...): it names the contract in baseline keys, which must
 *  not change when prose is added above the diagram. */
export type Block = { file: string; line: number; text: string; lang: "mermaid" | "plantuml"; index?: number };

type Base = { id: string; key: string; file: string; line: number; directives: Directive[]; hash: string };

export type ComponentContract = Base & {
  kind: "component";
  nodes: Map<string, { label: string; line: number }>;
  edges: { from: string; to: string; line: number }[];
  maps: Map<string, string[]>; // node -> globs (files) or pkg:<name> patterns
  scope: string[];
  exclude: string[];
  typeImports: boolean;
  edgesFile?: string; // as-built edges from another tool (Python, depcruise, Java, ...)
};

export type StateContract = Base & {
  kind: "state";
  states: Set<string>;
  transitions: { from: string; to: string; event?: string; line: number }[];
  transitionsSource?: string; // path#export of the code's transition table
  field?: string; // the status column/property the direct-write tripwire looks for
  writers: string[]; // files allowed to set it
  scan: string[];
  exclude: string[];
};

export type SeqStep =
  | { type: "msg"; from: string; to: string; key: string; label: string; line: number }
  | { type: "loop" | "opt"; body: SeqStep[]; line: number }
  | { type: "alt"; branches: SeqStep[][]; line: number };

export type SequenceContract = Base & {
  kind: "sequence";
  participants: Set<string>;
  steps: SeqStep[];
  traces: string[];
  scenario: string;
};

export type Cardinality = "one" | "zero-or-one" | "zero-or-more" | "one-or-more";

export type ErdContract = Base & {
  kind: "erd";
  entities: Map<string, { line: number; attrs: { type: string; name: string; keys: string[]; comment: string; line: number }[] }>;
  relations: { left: string; right: string; leftCard: Cardinality; rightCard: Cardinality; label: string; line: number }[];
  schema?: string;
  tableOf: Map<string, string>; // entity -> table, from @table
  owners: Map<string, string[]>; // entity -> globs of files allowed to write it
  tables: string[]; // which schema tables this contract governs (globs on names)
  columns: "exact" | "subset";
  scan: string[];
  exclude: string[];
  writes: RegExp[]; // extra write-site patterns with a (?<table>) group
};

export type Contract = ComponentContract | StateContract | SequenceContract | ErdContract;

/** One dependency in the code: a file importing a file, or a package (`pkg:pg`, `pkg:node:fs`). */
export type Dep = { from: string; to: string; line: number; type?: boolean };

export class ContractError extends Error {
  constructor(public where: string, message: string) {
    super(`${where}: ${message}`);
  }
}
