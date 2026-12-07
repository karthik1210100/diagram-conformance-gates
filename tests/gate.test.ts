// End-to-end tests: the gate run as a command on fixture repositories, one per diagram type.
// Run: bun test tests/
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Finding } from "../skills/diagram-conformance-gates/scripts/lib/types.ts";

const gate = join(import.meta.dir, "..", "skills/diagram-conformance-gates/scripts/gate.ts");
const fixture = (name: string) => join(import.meta.dir, "fixtures", name);

export async function runGate(root: string, ...args: string[]) {
  const proc = Bun.spawn(["bun", gate, "--format", "json", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  const report = out.trim() ? (JSON.parse(out) as { ok: boolean; findings: Finding[] }) : undefined;
  const at = (rule: string) => (report?.findings ?? []).filter((f) => f.rule === rule).map((f) => `${f.file}${f.line ? `:${f.line}` : ""}`);
  return { code, report, err, at };
}

describe("component contracts", () => {
  test("TypeScript: layer bypass, a type-only import, a restricted package and an unmapped file", async () => {
    const r = await runGate(fixture("components"));
    expect(r.code).toBe(1);
    expect(r.at("component/undeclared-edge")).toEqual(["src/api/orders.ts:2", "src/api/types.ts:1", "src/service/report.ts:1"]);
    expect(r.at("component/unmapped-file")).toEqual(["src/util/strings.ts"]);
    // the alias @/repo/db and the ESM-style ../repo/orders.js both resolved; the test file is excluded by default
    expect(r.report!.findings.some((f) => f.file?.endsWith(".test.ts"))).toBe(false);
  });

  test("Python, through the extractor's edges file", async () => {
    const root = fixture("python");
    const extract = Bun.spawnSync(["python3", "-I", join(gate, "..", "extract-python.py"), root]);
    expect(extract.exitCode).toBe(0);
    await Bun.write(join(root, ".conformance/edges.json"), extract.stdout);
    const r = await runGate(root);
    expect(r.code).toBe(1);
    expect(r.at("component/undeclared-edge")).toEqual(["app/api/views.py:2", "app/api/views.py:3"]);
  });

  test("a ! exclusion in one @map line does not hide that file from the other components", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-"));
    try {
      await Bun.write(join(dir, "c.mmd"), "%% @contract\n%% @map api src/accounts/index.ts\n%% @map impl src/accounts/** !src/accounts/index.ts\n%% @map db pkg:pg\nflowchart LR\n  api --> impl\n  db\n");
      await Bun.write(join(dir, "src/accounts/index.ts"), 'import { q } from "./repo";\nimport pg from "pg";\nexport { q, pg };\n');
      await Bun.write(join(dir, "src/accounts/repo.ts"), "export const q = 1;\n");
      const r = await runGate(dir);
      expect(r.at("component/undeclared-edge")).toEqual(["src/accounts/index.ts:2"]); // index.ts was scanned
      expect(r.report!.findings.filter((f) => f.rule === "component/unused-edge")).toEqual([]); // api --> impl is used
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("--as-built draws the real graph, marking the arrows the contract lacks", async () => {
    const proc = Bun.spawnSync(["bun", gate, "--as-built"], { cwd: fixture("components") });
    const out = proc.stdout.toString();
    expect(proc.exitCode).toBe(0);
    expect(out).toContain("api --> repo");
    expect(out).toMatch(/NOT in the contract\n\s+api --> repo/);
  });
});

describe("state contracts", () => {
  test("table drift and direct writes that skip the machine; reads and comments pass", async () => {
    const r = await runGate(fixture("state"));
    expect(r.code).toBe(1);
    const rules = r.report!.findings.map((f) => f.rule);
    expect(rules.filter((x) => x === "state/unknown-state")).toHaveLength(1);
    expect(r.report!.findings.find((f) => f.rule === "state/undeclared-transition")?.message).toContain("under_review → paid");
    // line 4 assigns, line 6 is an ORM update's data; the where clause on line 6 and list.ts are reads
    expect(r.at("state/direct-write")).toEqual(["src/api/quick-approve.ts:4", "src/api/quick-approve.ts:6", "src/jobs/payout.ts:2"]);
  });
});

describe("state contracts: reading the table", () => {
  test("a table module that needs a missing package fails fast with a clear error, and nothing is installed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-"));
    try {
      await Bun.write(join(dir, "m.mmd"), "%% @contract\n%% @transitions src/machine.ts#transitions\nstateDiagram-v2\n  a --> b\n");
      await Bun.write(join(dir, "src/machine.ts"), 'import "left-pad-not-installed-anywhere";\nexport const transitions = { a: ["b"] };\n');
      const started = performance.now();
      const r = await runGate(dir);
      expect(r.code).toBe(2);
      expect(r.err).toContain("cannot read the transition table from src/machine.ts");
      expect(performance.now() - started).toBeLessThan(5000);
      expect(Bun.spawnSync(["ls", dir]).stdout.toString()).not.toContain("node_modules");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("the module sees no environment secrets", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-"));
    try {
      await Bun.write(join(dir, "m.mmd"), "%% @contract\n%% @transitions src/machine.ts#transitions\nstateDiagram-v2\n  a --> b\n");
      await Bun.write(join(dir, "src/machine.ts"), 'export const transitions = { a: [process.env.SECRET_TOKEN ? "leaked" : "b"] };\n');
      const proc = Bun.spawn(["bun", gate, "--format", "json"], { cwd: dir, stdout: "pipe", env: { ...process.env, SECRET_TOKEN: "x" } });
      const report = JSON.parse(await new Response(proc.stdout).text());
      expect(await proc.exited).toBe(0);
      expect(report.findings).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("sequence contracts", () => {
  test("every run is checked against the diagram's order, loops, options and branches", async () => {
    const r = await runGate(fixture("sequence"));
    expect(r.code).toBe(1);
    const byRun = Object.fromEntries(r.report!.findings.map((f) => [f.message.match(/run "([^"]+)"/)![1], f.rule]));
    expect(byRun).toEqual({ "db-before-auth": "sequence/out-of-order", "no-order": "sequence/incomplete", "calls-payments": "sequence/undeclared-call" });
  });
});

describe("ER contracts", () => {
  test("schema drift, cardinality and writes to personal data outside its owner", async () => {
    const r = await runGate(fixture("erd"));
    expect(r.code).toBe(1);
    const messages = r.report!.findings.map((f) => `${f.rule} ${f.message}`);
    expect(messages.filter((m) => m.startsWith("erd/undeclared-table"))).toEqual(["erd/undeclared-table the schema has the table coupons, which the diagram does not"]);
    expect(messages.filter((m) => m.startsWith("erd/undeclared-column")).map((m) => m.split(" ")[1])).toEqual(["users.phone", "orders.coupon_id"]);
    expect(messages.some((m) => m.startsWith("erd/nullable-fk orders.user_id"))).toBe(true);
    // the owner's file, the migration and the comment are not writes from outside; db.insert(orders) is not owned
    expect(r.at("erd/owner-write")).toEqual(["src/billing/refund.ts:4", "src/billing/refund.ts:5"]);
    expect(r.report!.findings.some((f) => f.rule === "erd/key-mismatch" || f.rule === "erd/missing-fk")).toBe(false);
  });
});

describe("the command", () => {
  test("exits 2 and checks nothing when a contract is outside the profile", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-"));
    try {
      await Bun.write(join(dir, "c.mmd"), "%% @contract\n%% @map a src/a/**\nflowchart LR\n  a --> b --> c\n");
      const r = await runGate(dir);
      expect(r.code).toBe(2);
      expect(r.err).toContain("c.mmd:4: one relationship per line");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("exits 2 when there are no contracts at all", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-"));
    try {
      await Bun.write(join(dir, "README.md"), "```mermaid\nflowchart LR\n  a --> b\n```\n");
      const r = await runGate(dir);
      expect(r.code).toBe(2);
      expect(r.err).toContain("no contracts found");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a baseline keeps known violations from failing, and reports the ones since fixed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-"));
    try {
      Bun.spawnSync(["cp", "-r", `${fixture("components")}/.`, dir]);
      expect((await runGate(dir, "--write-baseline", "conformance-baseline.json")).code).toBe(0);
      const known = await runGate(dir, "--baseline", "conformance-baseline.json");
      expect(known.code).toBe(0);
      await Bun.write(join(dir, "src/service/report.ts"), "export const report = () => 1;\n"); // fixed one
      await Bun.write(join(dir, "src/service/audit.ts"), 'import pg from "pg";\nexport default pg;\n'); // a new one
      const after = await runGate(dir, "--baseline", "conformance-baseline.json");
      expect(after.code).toBe(1);
      expect(after.at("component/undeclared-edge")).toEqual(["src/service/audit.ts:1"]);
      expect(after.report!.findings.filter((f) => f.rule === "baseline/stale")).toHaveLength(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a baseline survives prose added above the diagram (keys do not hold line numbers)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-"));
    try {
      Bun.spawnSync(["cp", "-r", `${fixture("components")}/.`, dir]);
      expect((await runGate(dir, "--write-baseline", "conformance-baseline.json")).code).toBe(0);
      const doc = join(dir, "docs/architecture.md");
      await Bun.write(doc, "A new paragraph above the diagram.\n\n" + (await Bun.file(doc).text()));
      const r = await runGate(dir, "--baseline", "conformance-baseline.json");
      expect(r.code).toBe(0);
      expect(r.report!.findings.filter((f) => f.rule === "baseline/stale")).toHaveLength(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("--format github escapes text that could start a workflow command", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-"));
    try {
      // a file name may hold a newline and "::": printed raw, it would start a workflow command of its own
      await Bun.write(join(dir, "c.mmd"), "%% @contract\n%% @map a src/a/**\n%% @map b src/b/**\nflowchart LR\n  a\n  b\n");
      await Bun.write(join(dir, "src/a/x\n::error::pwned.ts"), 'import "../b/y";\n');
      await Bun.write(join(dir, "src/b/y.ts"), "export {};\n");
      const proc = Bun.spawnSync(["bun", gate, "--format", "github"], { cwd: dir, env: { ...process.env, GITHUB_STEP_SUMMARY: join(dir, "summary.md") } });
      const lines = proc.stdout.toString().trim().split("\n");
      expect(proc.exitCode).toBe(1);
      expect(lines[0]).toStartWith("::error file=src/a/x%0A%3A%3Aerror%3A%3Apwned.ts,line=1,title=component/undeclared-edge::");
      expect(lines.filter((l) => l.startsWith("::"))).toHaveLength(1);
      expect(await Bun.file(join(dir, "summary.md")).text()).toContain("Diagram conformance: ❌ fail");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("--cache gives the same findings, and reuses unchanged files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-"));
    try {
      Bun.spawnSync(["cp", "-r", `${fixture("components")}/.`, dir]);
      const cold = await runGate(dir, "--cache", ".cache/imports.json");
      const warm = await runGate(dir, "--cache", ".cache/imports.json");
      expect(warm.report!.findings).toEqual(cold.report!.findings);
      const cache = await Bun.file(join(dir, ".cache/imports.json")).json();
      expect(Object.keys(cache.files)).toContain("src/api/orders.ts");
      expect(JSON.stringify(cache)).not.toContain("pool.query"); // specifiers and lines only, never source
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("--base: contracts changed together with the code they govern", () => {
  const git = (cwd: string, ...args: string[]) => {
    const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd });
    if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  };
  const repo = async () => {
    const dir = mkdtempSync(join(tmpdir(), "dcg-git-"));
    Bun.spawnSync(["cp", "-r", `${fixture("components")}/.`, dir]);
    await Bun.write(join(dir, "src/api/types.ts"), "export type OrderView = { id: number };\n");
    await Bun.write(join(dir, "src/api/orders.ts"), 'import { placeOrder } from "../service/orders";\nexport const post = (sku: string) => placeOrder(sku);\n');
    await Bun.write(join(dir, "src/service/report.ts"), "export const report = () => 1;\n");
    await Bun.write(join(dir, "src/util/strings.ts"), "");
    Bun.spawnSync(["rm", "src/util/strings.ts"], { cwd: dir });
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "base");
    git(dir, "checkout", "-qb", "feature");
    return dir;
  };

  test("a label-only edit is not a contract change", async () => {
    const dir = await repo();
    try {
      const doc = join(dir, "docs/architecture.md");
      await Bun.write(doc, (await Bun.file(doc).text()).replace("[HTTP API]", "[Public HTTP API]"));
      const r = await runGate(dir, "--base", "main", "--spec-change", "fail");
      expect(r.code).toBe(0);
      expect(r.report!.findings.filter((f) => f.rule.startsWith("spec/"))).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a new arrow plus the code that needs it fails with --spec-change fail", async () => {
    const dir = await repo();
    try {
      const doc = join(dir, "docs/architecture.md");
      await Bun.write(doc, (await Bun.file(doc).text()).replace("  repo --> db", "  repo --> db\n  api --> repo"));
      await Bun.write(join(dir, "src/api/orders.ts"), 'import { placeOrder } from "../service/orders";\nimport { pool } from "../repo/db";\nexport const post = () => [pool, placeOrder];\n');
      const warn = await runGate(dir, "--base", "main");
      expect(warn.code).toBe(0); // by default a contract change is reported, not failed
      expect(warn.report!.findings.map((f) => `${f.severity} ${f.rule}`)).toEqual(["warning spec/changed-with-code"]);
      const strict = await runGate(dir, "--base", "main", "--spec-change", "fail");
      expect(strict.code).toBe(1);
      expect(strict.report!.findings.find((f) => f.rule === "spec/changed-with-code")?.message).toContain("src/api/orders.ts");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("--only-changed checks only files changed since the base", async () => {
    const dir = await repo();
    try {
      await Bun.write(join(dir, "src/service/audit.ts"), 'import pg from "pg";\nexport default pg;\n');
      git(dir, "add", ".");
      git(dir, "commit", "-qm", "audit");
      await Bun.write(join(dir, "src/api/extra.ts"), 'import { pool } from "../repo/db";\nexport default pool;\n'); // uncommitted
      const r = await runGate(dir, "--base", "main", "--only-changed");
      expect(r.at("component/undeclared-edge")).toEqual(["src/api/extra.ts:1", "src/service/audit.ts:1"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a baseline that gains keys is reported like a contract change", async () => {
    const dir = await repo();
    try {
      await Bun.write(join(dir, "conformance-baseline.json"), JSON.stringify({ version: 1, keys: [] }));
      git(dir, "add", ".");
      git(dir, "commit", "-qm", "empty baseline");
      git(dir, "checkout", "-qb", "sneaky");
      await Bun.write(join(dir, "src/service/audit.ts"), 'import pg from "pg";\nexport default pg;\n');
      expect((await runGate(dir, "--write-baseline", "conformance-baseline.json")).code).toBe(0);
      const r = await runGate(dir, "--base", "feature", "--baseline", "conformance-baseline.json", "--spec-change", "fail");
      expect(r.code).toBe(1);
      expect(r.report!.findings.map((f) => f.rule)).toEqual(["spec/baseline-grew"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("refuses a ref that looks like an option", async () => {
    const dir = await repo();
    try {
      const r = await runGate(dir, "--base", "-output=/tmp/x");
      expect(r.code).toBe(2);
      expect(r.err).toContain("is not a git ref");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
