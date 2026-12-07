// Component gate: every dependency between two mapped components must be an arrow in the diagram.
import { GlobSet } from "./files.ts";
import type { ComponentContract, Dep, Finding } from "./types.ts";
import { ContractError } from "./types.ts";

// Files whose dependencies a contract can know about: code, not docs, images or config.
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|rb|go|java|kt|kts|cs|php|rs|swift|scala)$/;

export type Placement = { nodeOf: (path: string) => string | undefined; inScope: (path: string) => boolean };

/** Which component a file or package belongs to. Two components claiming one file is a contract error. */
export function place(c: ComponentContract, files: string[]): Placement {
  const fileSets: [string, GlobSet][] = [];
  const pkgSets: [string, GlobSet][] = [];
  for (const [node, globs] of c.maps) {
    const pkgs = globs.filter((g) => g.replace(/^!/, "").startsWith("pkg:"));
    const paths = globs.filter((g) => !pkgs.includes(g));
    if (paths.length) fileSets.push([node, new GlobSet(paths)]);
    if (pkgs.length) pkgSets.push([node, new GlobSet(pkgs.map((g) => g.replace("pkg:", "")))]);
  }
  const exclude = new GlobSet(c.exclude);
  const scope = new GlobSet(c.scope);
  const placed = new Map<string, string | undefined>();
  for (const f of files) {
    if (exclude.has(f)) continue;
    const owners = fileSets.filter(([, g]) => g.has(f)).map(([n]) => n);
    if (owners.length > 1)
      throw new ContractError(c.id, `${f} is mapped to ${owners.join(" and ")}: make the @map globs disjoint (a leading ! excludes)`);
    placed.set(f, owners[0]);
  }
  return {
    nodeOf: (path) => {
      if (path.startsWith("pkg:")) {
        const name = path.slice(4);
        return pkgSets.find(([, g]) => g.has(name))?.[0];
      }
      return placed.get(path);
    },
    inScope: (path) => placed.has(path) && (scope.empty ? placed.get(path) !== undefined : scope.has(path)),
  };
}

export function checkComponents(c: ComponentContract, files: string[], deps: Dep[], opts: { only?: Set<string> } = {}): Finding[] {
  const findings: Finding[] = [];
  const { nodeOf, inScope } = place(c, files);
  const allowed = new Set(c.edges.map((e) => `${e.from}>${e.to}`));
  const used = new Set<string>();
  const label = (n: string) => (c.nodes.get(n)?.label && c.nodes.get(n)!.label !== n ? `${n} (${c.nodes.get(n)!.label})` : n);
  const targets = (n: string) => c.edges.filter((e) => e.from === n).map((e) => e.to);

  for (const f of files) {
    if (!CODE.test(f) || !inScope(f) || nodeOf(f) || (opts.only && !opts.only.has(f))) continue;
    findings.push({
      rule: "component/unmapped-file", severity: "error", contract: c.id, file: f, key: `component/unmapped-file|${c.key}|${f}`,
      message: `${f} is inside @scope but no @map claims it, so nothing checks what it may depend on`,
      hint: "add it to the component it belongs to, or exclude it with @exclude if it is generated",
    });
  }
  for (const d of deps) {
    if (d.type && !c.typeImports) continue;
    if (opts.only && !opts.only.has(d.from)) continue;
    const from = nodeOf(d.from);
    const to = nodeOf(d.to);
    if (!from || !to || from === to) continue;
    const edge = `${from}>${to}`;
    if (allowed.has(edge)) { used.add(edge); continue; }
    const what = d.to.startsWith("pkg:") ? `the package ${d.to.slice(4)}` : d.to;
    const may = targets(from);
    findings.push({
      rule: "component/undeclared-edge", severity: "error", contract: c.id, file: d.from, line: d.line,
      key: `component/undeclared-edge|${c.key}|${d.from}|${d.to}`,
      message: `${label(from)} → ${label(to)} is not in the diagram: ${d.from} ${d.type ? "imports types from" : "imports"} ${what}`,
      hint: may.length
        ? `${from} may depend on ${may.join(", ")}: go through ${may.length === 1 ? "it" : "one of those"}, or propose adding ${from} --> ${to} to the diagram for review`
        : `${from} may depend on nothing else: move the code, or propose adding ${from} --> ${to} to the diagram for review`,
    });
  }
  if (!opts.only) {
    for (const e of c.edges) {
      const fromMapped = c.maps.has(e.from), toMapped = c.maps.has(e.to);
      if (!fromMapped || !toMapped || used.has(`${e.from}>${e.to}`)) continue;
      findings.push({
        rule: "component/unused-edge", severity: "warning", contract: c.id, file: c.file, line: e.line,
        key: `component/unused-edge|${c.key}|${e.from}>${e.to}`,
        message: `${e.from} --> ${e.to} is in the diagram but no code uses it`,
        hint: "if the dependency is gone for good, remove the arrow so the diagram stays true",
      });
    }
  }
  return findings;
}

/** The as-built graph drawn as a contract-profile flowchart: for adopting the gate on an existing codebase. */
export function asBuiltDiagram(c: ComponentContract, files: string[], deps: Dep[]): string {
  const { nodeOf } = place(c, files);
  const seen = new Map<string, number>();
  for (const d of deps) {
    const from = nodeOf(d.from), to = nodeOf(d.to);
    if (from && to && from !== to) seen.set(`${from} --> ${to}`, (seen.get(`${from} --> ${to}`) ?? 0) + 1);
  }
  const lines = ["flowchart LR", ...[...c.nodes].map(([id, n]) => `  ${id}[${JSON.stringify(n.label)}]`)];
  for (const [edge, count] of [...seen].sort()) {
    const declared = c.edges.some((e) => `${e.from} --> ${e.to}` === edge);
    lines.push(`  %% ${count} import${count === 1 ? "" : "s"}${declared ? "" : ", NOT in the contract"}`, `  ${edge}`);
  }
  return lines.join("\n");
}
