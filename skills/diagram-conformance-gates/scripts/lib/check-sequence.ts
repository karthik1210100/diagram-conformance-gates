// Sequence gate: each recorded run of a scenario must be a sequence the diagram allows. The diagram is read as
// a regular expression over calls (a message once, loop = any number, opt = at most once, alt = one branch),
// compiled to an automaton and run in linear time, so a long trace cannot make the gate slow.
import { join } from "node:path";
import { GlobSet } from "./files.ts";
import type { Finding, SeqStep, SequenceContract } from "./types.ts";
import { ContractError } from "./types.ts";

export type TraceEvent = { scenario: string; run?: string; from: string; to: string; msg: string; at?: string };

type Nfa = { eps: number[][]; on: Map<number, { key: string; next: number }>; start: number; accept: number };

export function compile(steps: SeqStep[]): Nfa {
  const eps: number[][] = [];
  const on = new Map<number, { key: string; next: number }>();
  const state = () => eps.push([]) - 1;
  const seq = (list: SeqStep[], from: number): number => list.reduce((at, s) => step(s, at), from);
  const step = (s: SeqStep, from: number): number => {
    if (s.type === "msg") { const to = state(); on.set(from, { key: s.key, next: to }); const after = state(); eps[to]!.push(after); return after; }
    const end = state();
    if (s.type === "alt") { for (const b of s.branches) { const entry = state(); eps[from]!.push(entry); eps[seq(b, entry)]!.push(end); } return end; }
    const entry = state();
    eps[from]!.push(entry);
    const exit = seq(s.body, entry);
    eps[exit]!.push(end);
    if (s.type === "opt" || s.type === "loop") eps[from]!.push(end);
    if (s.type === "loop") eps[exit]!.push(entry);
    return end;
  };
  const start = state();
  return { eps, on, start, accept: seq(steps, start) };
}

function closure(nfa: Nfa, states: Iterable<number>): Set<number> {
  const out = new Set(states);
  const stack = [...out];
  while (stack.length) for (const n of nfa.eps[stack.pop()!]!) if (!out.has(n)) { out.add(n); stack.push(n); }
  return out;
}

const expected = (nfa: Nfa, states: Set<number>) =>
  [...new Set([...states].map((s) => nfa.on.get(s)?.key).filter(Boolean))] as string[];

/** Where a run first leaves the diagram, or null when the whole run is a sequence the diagram allows. */
export function firstDeviation(nfa: Nfa, keys: string[]): { index: number; expected: string[] } | null {
  let current = closure(nfa, [nfa.start]);
  for (let i = 0; i < keys.length; i++) {
    const next: number[] = [];
    for (const s of current) { const t = nfa.on.get(s); if (t && t.key === keys[i]) next.push(t.next); }
    if (!next.length) return { index: i, expected: expected(nfa, current) };
    current = closure(nfa, next);
  }
  return current.has(nfa.accept) ? null : { index: keys.length, expected: expected(nfa, current) };
}

const keysOf = (steps: SeqStep[]): string[] =>
  steps.flatMap((s) => (s.type === "msg" ? [s.key] : s.type === "alt" ? s.branches.flatMap(keysOf) : keysOf(s.body)));

export async function readTraces(root: string, files: string[], patterns: string[], where: string): Promise<TraceEvent[]> {
  const globs = new GlobSet(patterns);
  // Traces are usually build output that git ignores, so look on disk as well as in the file list.
  const onDisk = new Set(files);
  for (const p of patterns) for await (const f of new Bun.Glob(p).scan({ cwd: root, onlyFiles: true, dot: true })) onDisk.add(f);
  const matched = [...onDisk].filter((x) => globs.has(x)).sort();
  if (!matched.length) throw new ContractError(where, `no trace file matches ${patterns.join(" ")}: run the tests that record traces first`);
  const events: TraceEvent[] = [];
  for (const f of matched) {
    const text = await Bun.file(join(root, f)).text();
    text.split("\n").forEach((line, i) => {
      if (!line.trim()) return;
      let e: TraceEvent;
      try { e = JSON.parse(line); } catch { throw new ContractError(`${f}:${i + 1}`, "a trace line is not JSON"); }
      for (const k of ["scenario", "from", "to", "msg"] as const)
        if (typeof e[k] !== "string") throw new ContractError(`${f}:${i + 1}`, `a trace event needs a string "${k}"`);
      events.push(e);
    });
  }
  return events;
}

export function checkSequence(c: SequenceContract, events: TraceEvent[]): Finding[] {
  const nfa = compile(c.steps);
  const alphabet = new Set(keysOf(c.steps));
  const runs = new Map<string, TraceEvent[]>();
  for (const e of events.filter((e) => e.scenario === c.scenario)) {
    const run = e.run ?? "default";
    runs.set(run, [...(runs.get(run) ?? []), e]);
  }
  if (!runs.size)
    return [{
      rule: "sequence/no-trace", severity: "error", contract: c.id, key: `sequence/no-trace|${c.key}`,
      message: `no recorded run of the scenario "${c.scenario}"`,
      hint: "run the tests that record traces before the gate, and check the scenario name matches @scenario (or the diagram's title)",
    }];
  const findings: Finding[] = [];
  const show = (k: string) => k.replace(/:/, ": ");
  for (const [run, list] of runs) {
    const keys = list.map((e) => `${e.from}->${e.to}:${e.msg.split("(")[0]!.replace(/\s+/g, " ").trim()}`);
    const stranger = keys.findIndex((k) => !alphabet.has(k));
    if (stranger >= 0) {
      const e = list[stranger]!;
      const pair = [...alphabet].some((k) => k.startsWith(`${e.from}->${e.to}:`));
      findings.push({
        rule: "sequence/undeclared-call", severity: "error", contract: c.id, file: e.at?.split(":")[0], line: Number(e.at?.split(":")[1]) || undefined,
        key: `sequence/undeclared-call|${c.key}|${keys[stranger]}`,
        message: `run "${run}" of "${c.scenario}": ${show(keys[stranger]!)} is not in the diagram${pair ? "" : ` (${e.from} never calls ${e.to} there)`}`,
        hint: "remove the call, or propose it for the diagram",
      });
      continue;
    }
    const off = firstDeviation(nfa, keys);
    if (!off) continue;
    const e = list[off.index];
    const want = off.expected.length ? off.expected.map(show).join(" or ") : "the end of the scenario";
    findings.push({
      rule: off.index < keys.length ? "sequence/out-of-order" : "sequence/incomplete", severity: "error", contract: c.id,
      file: e?.at?.split(":")[0], line: Number(e?.at?.split(":")[1]) || undefined,
      key: `sequence/${off.index < keys.length ? "out-of-order" : "incomplete"}|${c.key}|${keys[off.index] ?? "end"}`,
      message: off.index < keys.length
        ? `run "${run}" of "${c.scenario}": call ${off.index + 1}, ${show(keys[off.index]!)}, came when the diagram expects ${want}`
        : `run "${run}" of "${c.scenario}" ended early: the diagram still expects ${want}`,
      hint: "make the code follow the diagram's order (an auth or approval step that is skipped or comes late shows up here)",
    });
  }
  return findings;
}
