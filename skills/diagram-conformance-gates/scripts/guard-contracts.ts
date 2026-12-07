#!/usr/bin/env bun
// A Claude Code PreToolUse hook: an agent that edits a contract diagram (or creates one) must get a human's yes
// first, because a gate whose contract the agent can rewrite proves nothing. Reading contracts is never blocked.
//
// .claude/settings.json:
//   { "hooks": { "PreToolUse": [ { "matcher": "Edit|Write|MultiEdit|Bash",
//       "hooks": [ { "type": "command", "command": "bun \"$CLAUDE_PROJECT_DIR\"/<path>/guard-contracts.ts" } ] } ] } }
//
// Options: --deny  refuse instead of asking (for unattended runs, where nobody can answer a prompt)
//          GLOB... extra paths to protect besides files containing a @contract line (e.g. a baseline file)
//
// It is a guardrail, not a sandbox: a script the agent writes and runs can still change a file. The pull request
// check (gate.ts --base … --spec-change fail) and CODEOWNERS on the contract files are the controls that hold.
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

type HookInput = { tool_name?: string; tool_input?: { file_path?: string; content?: string; command?: string }; cwd?: string };

const args = process.argv.slice(2);
const deny = args.includes("--deny");
const globs = args.filter((a) => !a.startsWith("--")).map((g) => new Bun.Glob(g));

const input: HookInput = JSON.parse((await Bun.stdin.text()) || "{}");
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const rel = (p: string) => relative(root, isAbsolute(p) ? p : join(root, p)).split("\\").join("/");
const isContractText = (text: string) => /^\s*(%%|')\s*@contract\b/m.test(text);

function contractFiles(): string[] {
  const r = Bun.spawnSync(["git", "-C", root, "grep", "-l", "-I", "-E", "^\\s*(%%|')\\s*@contract", "--", "*.md", "*.markdown", "*.mmd", "*.mermaid", "*.puml", "*.plantuml"], { stderr: "ignore" });
  return r.exitCode === 0 ? r.stdout.toString().split("\n").filter(Boolean) : [];
}

function protectedPath(path: string, newContent?: string): boolean {
  const p = rel(path);
  if (globs.some((g) => g.match(p))) return true;
  if (newContent !== undefined && isContractText(newContent)) return true;
  const full = join(root, p);
  return existsSync(full) && isContractText(readFileSync(full, "utf8"));
}

let target: string | undefined;
const tool = input.tool_name ?? "";
const ti = input.tool_input ?? {};
if (["Edit", "Write", "MultiEdit"].includes(tool) && ti.file_path) {
  if (protectedPath(ti.file_path, ti.content)) target = rel(ti.file_path);
} else if (tool === "Bash" && ti.command) {
  // Only commands that can write: redirection, in-place edits, moves, copies, deletes.
  const writes = /(^|[\s;&|(])(sed\s+(-[a-zA-Z]*\s+)*-[a-zA-Z]*i|perl\s+-[a-zA-Z]*i|tee|mv|cp|rm|truncate|dd|ln|install|patch|git\s+(checkout|restore|apply|mv|rm))\b|>{1,2}\s*[^\s&>]/;
  if (writes.test(ti.command)) {
    const candidates = [...contractFiles(), ...globs.length ? [...new Bun.Glob("**/*").scanSync({ cwd: root, onlyFiles: true })].filter((f) => globs.some((g) => g.match(f))) : []];
    target = candidates.find((f) => ti.command!.includes(f));
  }
}

if (target) {
  const reason = `${target} is a conformance contract: the spec the gate checks code against. ` +
    `Changing it changes what "correct" means, so a person approves each change. ` +
    `If the code breaks the contract, fix the code; if the contract is wrong, say which arrow, state or table should change and why.`;
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: deny ? "deny" : "ask", permissionDecisionReason: reason } }));
}
process.exit(0);
