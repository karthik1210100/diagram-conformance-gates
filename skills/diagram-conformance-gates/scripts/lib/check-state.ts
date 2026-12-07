// State gate: the code's transition table must equal the diagram's arrows, and only the machine's own files
// may set the status field to a state (a tripwire for code that skips a step such as an approval).
import { join } from "node:path";
import { GlobSet } from "./files.ts";
import type { Finding, StateContract } from "./types.ts";
import { ContractError } from "./types.ts";

type Pair = { from: string; to: string };

/**
 * Reads the code's transitions from `path#export` (a .json file, or a module export). Accepted shapes:
 * { draft: ["submitted"], ... }, [["draft","submitted"], ...], [{ from, to }, ...], or an XState-style config
 * ({ states: { draft: { on: { SUBMIT: "submitted" } } } }, or a machine whose .config is one).
 */
export async function loadTransitions(root: string, source: string, where: string): Promise<Pair[]> {
  const [path, name = "default"] = source.split("#");
  const full = join(root, path!);
  if (!(await Bun.file(full).exists())) throw new ContractError(where, `@transitions points at ${path}, which does not exist`);
  if (full.endsWith(".json")) return toPairs(await Bun.file(full).json(), where);
  return toPairs(await importExport(root, full, name!, `${path}`, where), where);
}

/**
 * Reads one export by importing its module in a separate Bun process: with package auto-install off (Bun would
 * otherwise fetch a missing dependency from the network), no environment beyond PATH (the table needs no secrets),
 * and a time limit. The gate itself never runs repository code.
 */
async function importExport(root: string, full: string, name: string, path: string, where: string): Promise<unknown> {
  const script = `const m = await import(${JSON.stringify(full)}); const v = m[${JSON.stringify(name)}];
    if (v === undefined) { console.error("no export named " + ${JSON.stringify(name)}); process.exit(3); }
    console.log(JSON.stringify(v?.config ?? v));`;
  const proc = Bun.spawn([process.execPath, "--no-install", "-e", script], {
    cwd: root, env: { PATH: process.env.PATH ?? "", NODE_ENV: "test" }, stdout: "pipe", stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill("SIGKILL"), 10_000);
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  clearTimeout(timer);
  if (code !== 0) {
    const reason = err.trim().split("\n").filter((l) => /error|no export/i.test(l)).slice(0, 2).join(" ") || `exit ${code}`;
    throw new ContractError(where, `cannot read the transition table from ${path}: ${reason}. ` +
      "Keep the table in a module that imports nothing with side effects (or write it to a .json file) and point @transitions there");
  }
  try { return JSON.parse(out); } catch { throw new ContractError(where, `${path}: the export is not plain data`); }
}

function toPairs(value: unknown, where: string): Pair[] {
  const v = (value as { config?: unknown })?.config ?? value;
  if (Array.isArray(v)) {
    return v.map((t, i) => {
      if (Array.isArray(t) && t.length === 2) return { from: String(t[0]), to: String(t[1]) };
      if (t && typeof t === "object" && "from" in t && "to" in t) return { from: String(t.from), to: String(t.to) };
      throw new ContractError(where, `transition ${i} is neither [from, to] nor { from, to }`);
    });
  }
  if (v && typeof v === "object" && "states" in v && v.states && typeof v.states === "object") {
    const pairs: Pair[] = [];
    for (const [from, def] of Object.entries(v.states as Record<string, { on?: Record<string, unknown> }>)) {
      for (const target of Object.values(def?.on ?? {})) {
        for (const t of Array.isArray(target) ? target : [target]) {
          const to = typeof t === "string" ? t : (t as { target?: string })?.target;
          if (to) pairs.push({ from, to: to.replace(/^[.#]/, "") });
        }
      }
    }
    return pairs;
  }
  if (v && typeof v === "object") {
    return Object.entries(v as Record<string, unknown>).flatMap(([from, tos]) => {
      if (!Array.isArray(tos)) throw new ContractError(where, `transitions from "${from}" must be an array of states`);
      return tos.map((to) => ({ from, to: String(to) }));
    });
  }
  throw new ContractError(where, "the transition table is not an object or an array");
}

export function compareTransitions(c: StateContract, code: Pair[]): Finding[] {
  const findings: Finding[] = [];
  const declared = new Set(c.transitions.map((t) => `${t.from}>${t.to}`));
  const built = new Set(code.map((t) => `${t.from}>${t.to}`));
  const src = c.transitionsSource!.split("#")[0]!;
  for (const s of new Set(code.flatMap((t) => [t.from, t.to]))) {
    if (!c.states.has(s))
      findings.push({
        rule: "state/unknown-state", severity: "error", contract: c.id, file: src, key: `state/unknown-state|${c.key}|${s}`,
        message: `the code's transition table uses the state "${s}", which the diagram does not have`,
        hint: `rename it to a state in the diagram (${[...c.states].join(", ")}), or propose the new state for review`,
      });
  }
  for (const t of code) {
    if (declared.has(`${t.from}>${t.to}`) || !c.states.has(t.from) || !c.states.has(t.to)) continue;
    findings.push({
      rule: "state/undeclared-transition", severity: "error", contract: c.id, file: src,
      key: `state/undeclared-transition|${c.key}|${t.from}>${t.to}`,
      message: `the code allows ${t.from} → ${t.to}, which the diagram does not`,
      hint: `allowed from ${t.from}: ${c.transitions.filter((d) => d.from === t.from).map((d) => d.to).join(", ") || "nothing"}`,
    });
  }
  for (const t of c.transitions) {
    if (built.has(`${t.from}>${t.to}`)) continue;
    findings.push({
      rule: "state/missing-transition", severity: "warning", contract: c.id, file: c.file, line: t.line,
      key: `state/missing-transition|${c.key}|${t.from}>${t.to}`,
      message: `the diagram allows ${t.from} → ${t.to}${t.event ? ` (${t.event})` : ""}, but the code's table does not`,
      hint: "implement it, or remove the arrow if the step was dropped on purpose",
    });
  }
  return findings;
}

const WRITE_CONTEXT = /\b(data|set|values|update|updateMany|insert|create|upsert|patch|save|assign)\s*[:(]/g;
const READ_CONTEXT = /\b(where|filter|find\w*|select|eq|match|includes|has|is\w*)\s*[:(]/g;

/**
 * Lines that set the status field to a state outside the machine's own files: `x.status = "approved"`,
 * `{ data: { status: "approved" } }`, `.set({ status: "approved" })`, `SET status = 'approved'`.
 * A tripwire, not a proof: it reads text, so a state assembled at run time slips past it.
 */
export async function directWrites(c: StateContract, root: string, files: string[]): Promise<Finding[]> {
  const findings: Finding[] = [];
  const field = c.field!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const states = [...c.states].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const assign = new RegExp(String.raw`(?:^|[^\w$.])(?:[\w$\])]+\??\.)*${field}\s*=(?!=)\s*["'\`](${states})["'\`]`, "g");
  const property = new RegExp(String.raw`["']?\b${field}["']?\s*:\s*["'\`](${states})["'\`]`, "g");
  const sql = new RegExp(String.raw`\bSET\b[^;]*?\b${field}\s*=\s*'(${states})'`, "gi");
  const writers = new GlobSet(c.writers);
  const scan = new GlobSet(c.scan.length ? c.scan : ["**/*"]);
  const exclude = new GlobSet(c.exclude);
  const source = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|rb|go|java|kt|cs|php|sql)$/;
  for (const f of files) {
    if (!source.test(f) || !scan.has(f) || exclude.has(f) || writers.has(f)) continue;
    const text = await Bun.file(join(root, f)).text();
    if (!text.includes(c.field!)) continue;
    const lines = text.split("\n");
    const hits: { index: number; state: string; how: string }[] = [];
    for (const m of text.matchAll(assign)) {
      const at = m.index! + m[0].search(new RegExp(String.raw`${field}\s*=`));
      const before = text.slice(text.lastIndexOf("\n", at) + 1, at);
      if (/\b(WHERE|AND|OR|ON|WHEN|HAVING)\s+(?:[\w$]+\.)*$/i.test(before)) continue; // a SQL condition reads the field
      hits.push({ index: m.index!, state: m[1]!, how: "assigns" });
    }
    for (const m of text.matchAll(sql)) {
      const between = m[0].slice(0, m[0].search(new RegExp(String.raw`\b${field}\s*=`, "i")));
      if (!/\bWHERE\b/i.test(between)) hits.push({ index: m.index! + m[0].length - 1, state: m[1]!, how: "sets (SQL)" });
    }
    for (const m of text.matchAll(property)) {
      const before = text.slice(Math.max(0, m.index! - 300), m.index!);
      const lastWrite = Math.max(-1, ...[...before.matchAll(WRITE_CONTEXT)].map((w) => w.index!));
      const lastRead = Math.max(-1, ...[...before.matchAll(READ_CONTEXT)].map((r) => r.index!));
      if (lastWrite > lastRead) hits.push({ index: m.index!, state: m[1]!, how: "writes" });
    }
    const seen = new Set<number>();
    for (const h of hits.sort((a, b) => a.index - b.index)) {
      const line = text.slice(0, h.index).split("\n").length;
      const content = lines[line - 1]!.trim();
      if (seen.has(line) || /^(\/\/|#|\*|\/\*|--)/.test(content)) continue;
      seen.add(line);
      findings.push({
        rule: "state/direct-write", severity: "error", contract: c.id, file: f, line,
        key: `state/direct-write|${c.key}|${f}|${h.state}`,
        message: `${f} ${h.how} ${c.field} = "${h.state}" directly, outside the state machine's files`,
        hint: `call the transition function in ${c.writers.join(", ")} so the diagram's rules (and their checks) run`,
      });
    }
  }
  return findings;
}
