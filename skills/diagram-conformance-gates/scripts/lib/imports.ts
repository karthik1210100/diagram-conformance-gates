// The as-built dependency graph of a TypeScript/JavaScript codebase: who imports whom, with file:line.
// Bun's own parser finds the imports (no regex guessing for value imports); type-only imports, which the
// parser erases, are found textually so `import type` coupling still counts unless a contract ignores it.
import { builtinModules } from "node:module";
import { dirname, join, normalize } from "node:path";
import type { Dep } from "./types.ts";

const transpilers = {
  ts: new Bun.Transpiler({ loader: "ts" }),
  tsx: new Bun.Transpiler({ loader: "tsx" }),
  js: new Bun.Transpiler({ loader: "jsx" }),
};
const BUILTINS = new Set(builtinModules);
const EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

type Raw = { spec: string; line: number; type: boolean };
type Cache = { version: 1; files: Record<string, { hash: string; imports: Raw[] }> };

/** The specifiers a file imports, with the line each appears on. */
export function scanFile(path: string, text: string): Raw[] {
  const t = /\.tsx$/.test(path) ? transpilers.tsx : /\.(m|c)?ts$/.test(path) ? transpilers.ts : transpilers.js;
  let value: { path: string }[];
  try { value = t.scanImports(text); } catch { value = []; } // a file that does not parse: the typecheck reports it
  const lineAt = lineIndex(text);
  const found: Raw[] = [];
  const seen = new Set<string>();
  const at = (spec: string, from = 0) => {
    for (const q of ['"', "'", "`"]) { const i = text.indexOf(q + spec + q, from); if (i >= 0) return i; }
    return -1;
  };
  for (const { path: spec } of value) {
    if (seen.has(spec)) continue;
    seen.add(spec);
    const i = at(spec);
    found.push({ spec, line: i >= 0 ? lineAt(i) : 1, type: false });
  }
  // import type { X } from "y", export type { X } from "y", import { type X } from "y": erased by the parser
  for (const m of text.matchAll(/^[ \t]*(?:import|export)\s+(?:type\s+)?[\w*\s{},$]*?\bfrom\s*(["'])([^"'\n]+)\1/gm)) {
    const spec = m[2]!;
    if (seen.has(spec)) continue;
    seen.add(spec);
    found.push({ spec, line: lineAt(m.index! + m[0].lastIndexOf(spec)), type: true });
  }
  return found;
}

function lineIndex(text: string) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (offset: number) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid]! <= offset) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
}

/** tsconfig "paths" aliases ("@/*" -> ["src/*"]) from the root tsconfig.json, comments and trailing commas allowed. */
export async function readAliases(root: string): Promise<[string, string[]][]> {
  const file = Bun.file(join(root, "tsconfig.json"));
  if (!(await file.exists())) return [];
  const text = (await file.text())
    .replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str ?? "")
    .replace(/,(\s*[}\]])/g, "$1");
  try {
    const options = JSON.parse(text).compilerOptions ?? {};
    const base = options.baseUrl ?? ".";
    return Object.entries((options.paths ?? {}) as Record<string, string[]>).map(([k, v]) => [k, v.map((p) => join(base, p))]);
  } catch { return []; }
}

/** Where an import specifier points: a repo file, `pkg:<name>`, or undefined (an asset, or a file not in the repo). */
export function resolver(files: Set<string>, aliases: [string, string[]][]) {
  const probe = (base: string): string | undefined => {
    const p = normalize(base).split("\\").join("/");
    if (p.startsWith("..")) return undefined;
    if (files.has(p) && /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|json)$/.test(p)) return p;
    const stem = p.replace(/\.(js|jsx|mjs|cjs)$/, ""); // ESM-style "./x.js" that is really x.ts
    for (const ext of EXTENSIONS) if (files.has(stem + ext)) return stem + ext;
    for (const ext of EXTENSIONS) if (files.has(`${p}/index${ext}`)) return `${p}/index${ext}`;
    return undefined;
  };
  return (from: string, spec: string): string | undefined => {
    if (spec.startsWith(".")) return probe(join(dirname(from), spec));
    for (const [pattern, targets] of aliases) {
      const star = pattern.indexOf("*");
      const hit = star < 0 ? spec === pattern : spec.startsWith(pattern.slice(0, star)) && spec.endsWith(pattern.slice(star + 1));
      if (!hit) continue;
      const middle = star < 0 ? "" : spec.slice(star, spec.length - (pattern.length - star - 1));
      for (const t of targets) { const r = probe(t.replace("*", middle)); if (r) return r; }
    }
    if (spec.startsWith("/") || /^[a-z]+:\/\//i.test(spec)) return undefined;
    const bare = spec.startsWith("node:") ? spec.slice(5) : spec;
    if (BUILTINS.has(bare) || BUILTINS.has(bare.split("/")[0]!)) return `pkg:node:${bare.split("/")[0]}`;
    const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!;
    return `pkg:${name}`;
  };
}

/**
 * Imports of the given files, resolved. With a cache path, a file whose content hash is unchanged is not parsed
 * again; the cache holds only specifiers and line numbers, never source.
 */
export async function dependencies(root: string, sources: string[], allFiles: Set<string>, cachePath?: string): Promise<Dep[]> {
  const cache: Cache = { version: 1, files: {} };
  if (cachePath) {
    try {
      const loaded = await Bun.file(cachePath).json();
      if (loaded?.version === 1 && loaded.files && typeof loaded.files === "object") cache.files = loaded.files;
    } catch { /* no cache yet, or a corrupt one: rebuild */ }
  }
  const resolve = resolver(allFiles, await readAliases(root));
  const deps: Dep[] = [];
  const next: Cache["files"] = {};
  const work = async (file: string) => {
    const bytes = await Bun.file(join(root, file)).bytes();
    const hash = Bun.hash(bytes).toString(36);
    const cached = cache.files[file];
    const imports = cached?.hash === hash ? cached.imports : scanFile(file, new TextDecoder().decode(bytes));
    next[file] = { hash, imports };
    for (const i of imports) {
      const to = resolve(file, i.spec);
      if (to && to !== file) deps.push({ from: file, to, line: i.line, type: i.type });
    }
  };
  for (let i = 0; i < sources.length; i += 64) await Promise.all(sources.slice(i, i + 64).map(work));
  if (cachePath) await Bun.write(cachePath, JSON.stringify({ version: 1, files: next }));
  return deps.sort((a, b) => a.from.localeCompare(b.from) || a.line - b.line);
}

/**
 * Dependencies produced by another tool: {"edges":[{"from","to","line"}]} (any language), or dependency-cruiser's
 * JSON output (`depcruise --output-type json`). Paths are root-relative; packages are written pkg:<name>.
 */
export function edgesFromJson(data: unknown): Dep[] {
  const d = data as { edges?: unknown; modules?: unknown };
  if (Array.isArray(d.edges)) {
    return d.edges.map((e: { from?: unknown; to?: unknown; line?: unknown }, i: number) => {
      if (typeof e.from !== "string" || typeof e.to !== "string") throw new Error(`edges[${i}] needs string "from" and "to"`);
      return { from: e.from, to: e.to, line: Number(e.line) || 1 };
    });
  }
  if (Array.isArray(d.modules)) {
    const out: Dep[] = [];
    for (const m of d.modules as { source: string; dependencies?: { resolved: string; module: string; coreModule?: boolean; couldNotResolve?: boolean; dependencyTypes?: string[] }[] }[]) {
      for (const dep of m.dependencies ?? []) {
        if (dep.couldNotResolve) continue;
        const external = dep.coreModule || (dep.dependencyTypes ?? []).some((t) => t.startsWith("npm") || t === "core");
        const name = dep.module.startsWith("@") ? dep.module.split("/").slice(0, 2).join("/") : dep.module.split("/")[0]!;
        out.push({ from: m.source, to: dep.coreModule ? `pkg:node:${name.replace(/^node:/, "")}` : external ? `pkg:${name}` : dep.resolved, line: 1 });
      }
    }
    return out;
  }
  throw new Error('expected {"edges": [...]} or dependency-cruiser JSON ({"modules": [...]})');
}
