// The repository's files, and glob sets with exclusions.
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "build", "coverage", ".next", ".turbo", ".cache", "vendor", "target", "__pycache__", ".venv"]);

/** Every file under root, as root-relative paths with "/" separators: git's view when root is a repo, else a walk. */
export function listFiles(root: string): string[] {
  const git = Bun.spawnSync(["git", "-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { stderr: "ignore" });
  if (git.exitCode === 0) {
    const files = git.stdout.toString().split("\0").filter(Boolean);
    // git lists deleted-but-unstaged files too; keep only what is on disk
    return files.filter((f) => isFile(join(root, f))).sort();
  }
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name)); }
      else if (entry.isFile()) out.push(relative(root, join(dir, entry.name)).split("\\").join("/"));
    }
  };
  walk(root);
  return out.sort();
}

function isFile(path: string) {
  try { return statSync(path).isFile(); } catch { return false; }
}

/** Globs where a leading "!" excludes: a path matches when it matches a positive glob and no negative one. */
export class GlobSet {
  private pos: Bun.Glob[];
  private neg: Bun.Glob[];
  constructor(public readonly patterns: string[]) {
    this.pos = patterns.filter((p) => !p.startsWith("!")).map((p) => new Bun.Glob(p));
    this.neg = patterns.filter((p) => p.startsWith("!")).map((p) => new Bun.Glob(p.slice(1)));
  }
  get empty() { return this.pos.length === 0; }
  has(path: string) {
    return this.pos.some((g) => g.match(path)) && !this.neg.some((g) => g.match(path));
  }
}

export const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
