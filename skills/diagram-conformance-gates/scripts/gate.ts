#!/usr/bin/env bun
// The conformance gate: finds the contract diagrams in a repository, extracts what the code actually does, and
// fails when the two disagree. Deterministic and offline: no network, no model, same input → same verdict.
//
//   bun gate.ts                          check every contract under the current directory
//   bun gate.ts --format github          annotations on the pull request (plus $GITHUB_STEP_SUMMARY)
//   bun gate.ts --base origin/main       also flag contracts edited in the same change as the code they govern
//   bun gate.ts --base origin/main --only-changed   only code changed since the base: the fast loop for agents
//   bun gate.ts --as-built               draw the code's real component graph (to adopt the gate on old code)
//   bun gate.ts --write-baseline FILE    record today's violations, then pass --baseline FILE to fail only new ones
//
// Exit codes: 0 conforms · 1 violations · 2 a contract or an option is wrong (nothing was checked).
import { appendFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { asBuiltDiagram, checkComponents } from "./lib/check-components.ts";
import { checkErd, ownerWrites } from "./lib/check-erd.ts";
import { checkSequence, readTraces } from "./lib/check-sequence.ts";
import { compareTransitions, directWrites, loadTransitions } from "./lib/check-state.ts";
import { GlobSet, SOURCE, listFiles } from "./lib/files.ts";
import { changedSince, mergeBase, showAt } from "./lib/git.ts";
import { dependencies, edgesFromJson } from "./lib/imports.ts";
import { blocksIn, parseBlock } from "./lib/parse.ts";
import { type Baseline, applyBaseline, github, json, markdown, text } from "./lib/report.ts";
import type { ComponentContract, Contract, Dep, Finding } from "./lib/types.ts";
import { ContractError } from "./lib/types.ts";

const HELP = `usage: bun gate.ts [options]
  --root DIR              repository to check (default: current directory)
  --contracts GLOB        where contracts live, repeatable (default: every .md .mmd .mermaid .puml file)
  --format text|json|github   output (default: text)
  --base REF              flag contracts changed since REF together with the code they govern
  --spec-change warn|fail how to report that (default: warn)
  --only-changed          with --base: check only code changed since REF
  --baseline FILE         known violations that do not fail the gate
  --write-baseline FILE   write today's errors as the baseline and exit 0
  --cache FILE            reuse parsed imports of unchanged files (default: none)
  --strict                warnings fail the gate too
  --as-built              print each component contract's as-built graph and exit
  --budget-ms N           warn when the gate takes longer than N ms`;

type Options = {
  root: string; contracts: string[]; format: "text" | "json" | "github"; base?: string; specChange: "warn" | "fail";
  onlyChanged: boolean; baseline?: string; writeBaseline?: string; cache?: string; strict: boolean; asBuilt: boolean; budgetMs?: number;
};

function options(argv: string[]): Options {
  const o: Options = { root: process.cwd(), contracts: [], format: "text", specChange: "warn", onlyChanged: false, strict: false, asBuilt: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new ContractError(a, "needs a value");
      return v;
    };
    switch (a) {
      case "--root": o.root = resolve(value()); break;
      case "--contracts": o.contracts.push(value()); break;
      case "--format": { const f = value(); if (!["text", "json", "github"].includes(f)) throw new ContractError(a, "text, json or github"); o.format = f as Options["format"]; break; }
      case "--base": o.base = value(); break;
      case "--spec-change": { const v = value(); if (v !== "warn" && v !== "fail") throw new ContractError(a, "warn or fail"); o.specChange = v; break; }
      case "--only-changed": o.onlyChanged = true; break;
      case "--baseline": o.baseline = value(); break;
      case "--write-baseline": o.writeBaseline = value(); break;
      case "--cache": o.cache = value(); break;
      case "--strict": o.strict = true; break;
      case "--as-built": o.asBuilt = true; break;
      case "--budget-ms": o.budgetMs = Number(value()); break;
      case "-h": case "--help": console.log(HELP); process.exit(0);
      default: throw new ContractError(a, `unknown option\n${HELP}`);
    }
  }
  if (o.onlyChanged && !o.base) throw new ContractError("--only-changed", "needs --base REF");
  return o;
}

// Contract files are found anywhere, except in tool folders and in copies of this skill (its examples are not yours).
const NOT_CONTRACTS = new GlobSet(["**/node_modules/**", "**/.claude/**", "**/.agents/**", "**/.codex/**", "**/skills/diagram-conformance-gates/**"]);

async function discover(root: string, files: string[], globs: string[]): Promise<{ contracts: Contract[]; errors: ContractError[] }> {
  const wanted = new GlobSet(globs.length ? globs : ["**/*.{md,markdown,mmd,mermaid,puml,plantuml}"]);
  const contracts: Contract[] = [];
  const errors: ContractError[] = [];
  for (const f of files) {
    if (!wanted.has(f) || NOT_CONTRACTS.has(f)) continue;
    for (const block of blocksIn(f, await Bun.file(join(root, f)).text())) {
      try { contracts.push(parseBlock(block)); } catch (err) { if (err instanceof ContractError) errors.push(err); else throw err; }
    }
  }
  return { contracts, errors };
}

/** Every path a contract talks about: changes to these files are changes to what the contract governs. */
function governed(c: Contract): { has: (path: string) => boolean } {
  const sets: GlobSet[] = []; // one per directive, so an exclusion stays with its own line
  const add = (globs: string[]) => sets.push(new GlobSet(globs.filter((g) => !g.replace(/^!/, "").startsWith("pkg:"))));
  for (const d of c.directives) {
    if (["map", "owner"].includes(d.name)) add(d.args.slice(1));
    if (["scope", "writers", "scan"].includes(d.name)) add(d.args);
    if (["schema", "transitions", "edges"].includes(d.name)) add([d.args[0]!.split("#")[0]!]);
  }
  return { has: (path) => sets.some((s) => s.has(path)) };
}

function specChanges(o: Options, contracts: Contract[], base: string, changed: Set<string>): Finding[] {
  const findings: Finding[] = [];
  const byFile = Map.groupBy(contracts, (c) => c.file);
  const files = new Set([...byFile.keys(), ...[...changed].filter((f) => /\.(md|markdown|mmd|mermaid|puml|plantuml)$/.test(f))]);
  for (const file of files) {
    if (!changed.has(file) || NOT_CONTRACTS.has(file)) continue;
    const before: Contract[] = [];
    const old = showAt(o.root, base, file);
    for (const b of old ? blocksIn(file, old) : []) { try { before.push(parseBlock(b)); } catch { /* the old version may not parse: compare by hash below */ } }
    const now = byFile.get(file) ?? [];
    const was = new Set(before.map((c) => c.hash));
    const is = new Set(now.map((c) => c.hash));
    const edited = [...now.filter((c) => !was.has(c.hash)), ...before.filter((c) => !is.has(c.hash))];
    if (!edited.length) continue; // only layout, labels or comments changed
    const touchedCode = [...changed].filter((f) => f !== file && edited.some((c) => governed(c).has(f)));
    const fail = o.specChange === "fail" && touchedCode.length > 0;
    findings.push({
      rule: touchedCode.length ? "spec/changed-with-code" : "spec/changed", severity: fail ? "error" : "warning",
      contract: edited[0]!.id, file, key: `spec/changed|${file}`,
      message: touchedCode.length
        ? `this change edits the contract in ${file} and code it governs (${touchedCode.slice(0, 3).join(", ")}${touchedCode.length > 3 ? ", …" : ""}): a gate that passes because its contract moved proves nothing`
        : `this change edits the contract in ${file}`,
      hint: "contract changes need their owners' review: split the contract change into its own reviewed change, or get it approved explicitly",
    });
  }
  return findings;
}

async function run(o: Options): Promise<number> {
  const started = performance.now();
  const files = listFiles(o.root);
  const { contracts, errors } = await discover(o.root, files, o.contracts);
  if (errors.length) {
    for (const e of errors) console.error(`contract error: ${e.message}`);
    console.error(`\n${errors.length} contract error${errors.length === 1 ? "" : "s"}: nothing was checked`);
    return 2;
  }
  if (!contracts.length) {
    console.error("no contracts found: a contract is a diagram with a %% @contract line (see references/contract-profile.md)");
    return 2;
  }
  const base = o.base ? mergeBase(o.root, o.base) : undefined;
  const changed = base ? changedSince(o.root, base) : undefined;
  const only = o.onlyChanged ? changed : undefined;
  const fileSet = new Set(files);

  // One import graph for every component contract that does not bring its own edges.
  const components = contracts.filter((c): c is ComponentContract => c.kind === "component");
  let deps: Dep[] = [];
  const builtIn = components.filter((c) => !c.edgesFile);
  if (builtIn.length) {
    // One glob set per @map line: a "!" exclusion belongs to its own node, not to every node.
    const mapped = builtIn.flatMap((c) => [...c.maps.values()].map((globs) => new GlobSet(globs.filter((g) => !g.replace(/^!/, "").startsWith("pkg:")))));
    const sources = files.filter((f) => SOURCE.test(f) && (!only || only.has(f)) && mapped.some((g) => g.has(f)));
    deps = await dependencies(o.root, sources, fileSet, o.cache && resolve(o.root, o.cache));
  }
  const depsFor = async (c: ComponentContract) => {
    if (!c.edgesFile) return deps;
    const f = Bun.file(join(o.root, c.edgesFile));
    if (!(await f.exists())) throw new ContractError(c.id, `@edges points at ${c.edgesFile}, which does not exist: run the extractor first`);
    try { return edgesFromJson(await f.json()); } catch (err) { throw new ContractError(c.id, `@edges ${c.edgesFile}: ${(err as Error).message}`); }
  };

  if (o.asBuilt) {
    for (const c of components) console.log(`%% as built, for ${c.id}\n${asBuiltDiagram(c, files, await depsFor(c))}\n`);
    return 0;
  }

  let findings: Finding[] = [];
  const scanFiles = only ? files.filter((f) => only.has(f)) : files;
  for (const c of contracts) {
    if (c.kind === "component") findings.push(...checkComponents(c, files, await depsFor(c), { only }));
    if (c.kind === "state") {
      if (c.transitionsSource) findings.push(...compareTransitions(c, await loadTransitions(o.root, c.transitionsSource, c.id)));
      if (c.field) findings.push(...(await directWrites(c, o.root, scanFiles)));
    }
    if (c.kind === "sequence") findings.push(...checkSequence(c, await readTraces(o.root, files, c.traces, c.id)));
    if (c.kind === "erd") {
      const { findings: schema, tables } = await checkErd(c, o.root);
      findings.push(...schema, ...(await ownerWrites(c, o.root, scanFiles, tables)));
    }
  }
  if (base && changed) findings.push(...specChanges(o, contracts, base, changed));
  if (base && o.baseline && changed?.has(o.baseline)) {
    // A baseline excuses violations, so one that grew is a quiet way past the gate: it should only shrink.
    let before: string[] = [];
    try { before = JSON.parse(showAt(o.root, base, o.baseline) ?? "{}").keys ?? []; } catch { /* unreadable before: every key is new */ }
    let now: string[] = [];
    try { now = (await Bun.file(join(o.root, o.baseline)).json()).keys ?? []; } catch { /* reported below when it is read */ }
    const added = now.filter((k) => !before.includes(k));
    if (added.length)
      findings.push({
        rule: "spec/baseline-grew", severity: o.specChange === "fail" ? "error" : "warning", contract: o.baseline, file: o.baseline,
        key: `spec/baseline-grew|${o.baseline}`,
        message: `this change adds ${added.length} known violation${added.length === 1 ? "" : "s"} to ${o.baseline} (${added.slice(0, 2).join("; ")}${added.length > 2 ? "; …" : ""})`,
        hint: "fix the code instead; a baseline exists to shrink. If the owners agree to excuse these, approve it explicitly",
      });
  }

  if (o.writeBaseline) {
    const keys = [...new Set(findings.filter((f) => f.severity === "error").map((f) => f.key))].sort();
    await Bun.write(join(o.root, o.writeBaseline), JSON.stringify({ version: 1, keys } satisfies Baseline, null, 2) + "\n");
    console.error(`wrote ${keys.length} known violation${keys.length === 1 ? "" : "s"} to ${o.writeBaseline}: from now on only new ones fail`);
    return 0;
  }
  let baselined = 0;
  if (o.baseline) {
    const f = Bun.file(join(o.root, o.baseline));
    if (!(await f.exists())) throw new ContractError("--baseline", `${o.baseline} does not exist (create it with --write-baseline)`);
    const data = (await f.json()) as Baseline;
    if (data?.version !== 1 || !Array.isArray(data.keys)) throw new ContractError("--baseline", `${o.baseline} is not a baseline file`);
    ({ findings, baselined } = applyBaseline(findings, data, o.baseline));
  }
  const ms = Math.round(performance.now() - started);
  if (o.budgetMs && ms > o.budgetMs)
    findings.push({ rule: "gate/slow", severity: "warning", contract: "gate", key: "gate/slow", message: `the gate took ${ms} ms, over the ${o.budgetMs} ms budget`,
      hint: "pass --cache, use --only-changed locally, or narrow @scope; see references/scaling.md" });

  const summary = {
    contracts: contracts.length, files: files.length, baselined, ms,
    errors: findings.filter((f) => f.severity === "error").length, warnings: findings.filter((f) => f.severity === "warning").length,
  };
  const format = { text, json, github }[o.format];
  console.log(format(findings, summary));
  if (o.format === "github" && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown(findings, summary) + "\n");
  return summary.errors || (o.strict && summary.warnings) ? 1 : 0;
}

if (import.meta.main) {
  try {
    process.exit(await run(options(process.argv.slice(2))));
  } catch (err) {
    if (!(err instanceof ContractError)) throw err;
    console.error(`contract error: ${err.message}`);
    process.exit(2);
  }
}

export { run, options };
