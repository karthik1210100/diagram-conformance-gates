// What changed since a base ref, and what the contracts looked like there: to flag a change that edits a contract
// and the code it governs together (the quiet way to "pass" a gate is to move the goalposts).
import { ContractError } from "./types.ts";

function git(root: string, args: string[]): string | undefined {
  const r = Bun.spawnSync(["git", "-C", root, ...args], { stderr: "ignore" });
  return r.exitCode === 0 ? r.stdout.toString() : undefined;
}

/** The merge base of HEAD and ref. Refuses anything that could be read as an option. */
export function mergeBase(root: string, ref: string): string {
  if (!/^[\w./@^~{}-]+$/.test(ref) || ref.startsWith("-")) throw new ContractError("--base", `"${ref}" is not a git ref`);
  const base = git(root, ["merge-base", "--end-of-options", ref, "HEAD"])?.trim();
  if (!base) throw new ContractError("--base", `cannot find the merge base of ${ref} and HEAD (in CI, fetch with fetch-depth: 0)`);
  return base;
}

/** Files changed since the merge base, committed or not, root-relative. */
export function changedSince(root: string, base: string): Set<string> {
  const tracked = git(root, ["diff", "--name-only", "--relative", "-z", base, "--"]) ?? "";
  const untracked = git(root, ["ls-files", "-z", "--others", "--exclude-standard"]) ?? "";
  return new Set([...tracked.split("\0"), ...untracked.split("\0")].filter(Boolean));
}

/** A file as it was at the merge base, or undefined if it did not exist there. */
export function showAt(root: string, base: string, path: string): string | undefined {
  return git(root, ["show", `${base}:./${path}`]);
}
