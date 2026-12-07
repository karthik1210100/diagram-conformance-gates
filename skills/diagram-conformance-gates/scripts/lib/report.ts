// Output: text for people, JSON for agents and tools, GitHub annotations for pull requests; and the baseline.
import type { Finding } from "./types.ts";

export type Summary = { contracts: number; files: number; errors: number; warnings: number; baselined: number; ms: number };

export function text(findings: Finding[], s: Summary): string {
  const out: string[] = [];
  const byContract = Map.groupBy(findings, (f) => f.contract);
  for (const [contract, list] of byContract) {
    out.push(`\n${contract}`);
    for (const f of list) {
      const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "";
      out.push(`  ${f.severity === "error" ? "ERROR" : "warn "} ${f.rule}${where ? `  ${where}` : ""}`);
      out.push(`        ${f.message}`);
      if (f.hint) out.push(`        → ${f.hint}`);
    }
  }
  out.push(`\n${s.errors ? "FAIL" : "PASS"}  ${s.errors} error${s.errors === 1 ? "" : "s"}, ${s.warnings} warning${s.warnings === 1 ? "" : "s"}` +
    `${s.baselined ? `, ${s.baselined} known (baseline)` : ""} · ${s.contracts} contract${s.contracts === 1 ? "" : "s"}, ${s.files} files, ${s.ms} ms`);
  return out.join("\n").trimStart();
}

export function json(findings: Finding[], s: Summary): string {
  return JSON.stringify({ version: 1, ok: s.errors === 0, summary: s, findings }, null, 2);
}

// GitHub reads workflow commands from stdout, so text that reaches a command must be escaped: a file name or a
// diagram label containing "::" or a newline could otherwise end the annotation and start a command of its own.
const escapeData = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (s: string) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

export function github(findings: Finding[], s: Summary): string {
  const lines = findings.map((f) => {
    const props = [f.file && `file=${escapeProperty(f.file)}`, f.line && `line=${f.line}`, `title=${escapeProperty(f.rule)}`].filter(Boolean).join(",");
    return `::${f.severity === "error" ? "error" : "warning"} ${props}::${escapeData(`${f.message}${f.hint ? ` → ${f.hint}` : ""}`)}`;
  });
  return [...lines, text(findings, s).split("\n").at(-1)!].join("\n");
}

/** A Markdown table for $GITHUB_STEP_SUMMARY. */
export function markdown(findings: Finding[], s: Summary): string {
  const cell = (x: string) => x.replace(/\|/g, "\\|").replace(/\n/g, " ").replace(/</g, "&lt;");
  const rows = findings.map((f) => `| ${f.severity} | \`${f.rule}\` | ${f.file ? `\`${cell(f.file)}${f.line ? `:${f.line}` : ""}\`` : ""} | ${cell(f.message)} |`);
  return [`### Diagram conformance: ${s.errors ? "❌ fail" : "✅ pass"}`, "",
    `${s.errors} errors · ${s.warnings} warnings · ${s.baselined} baselined · ${s.contracts} contracts · ${s.files} files · ${s.ms} ms`, "",
    ...(rows.length ? ["| | Rule | Where | What |", "|---|---|---|---|", ...rows] : [])].join("\n");
}

export type Baseline = { version: 1; keys: string[] };

/** Splits findings into new ones and known ones; a baseline key that no longer fires is stale. */
export function applyBaseline(findings: Finding[], baseline: Baseline | undefined, path: string) {
  if (!baseline) return { findings, baselined: 0 };
  const known = new Set(baseline.keys);
  const live = new Set(findings.map((f) => f.key));
  const fresh = findings.filter((f) => !(f.severity === "error" && known.has(f.key)));
  const stale = baseline.keys.filter((k) => !live.has(k)).map((k): Finding => ({
    rule: "baseline/stale", severity: "warning", contract: path, key: `baseline/stale|${k}`,
    message: `fixed, and still in the baseline: ${k}`, hint: "remove it from the baseline (or rerun with --write-baseline) so it cannot come back unnoticed",
  }));
  return { findings: [...fresh, ...stale], baselined: findings.length - fresh.length };
}
