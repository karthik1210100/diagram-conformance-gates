// ERD gate: the schema must have the diagram's tables, columns, keys and relationships (with the cardinality the
// diagram draws), nothing the diagram leaves out, and only an entity's @owner may write it.
import { join } from "node:path";
import { type Table, parseDdl, tableName } from "./ddl.ts";
import { GlobSet } from "./files.ts";
import type { Cardinality, ErdContract, Finding } from "./types.ts";
import { ContractError } from "./types.ts";

// Bookkeeping tables of migration tools: in every schema, in no domain model.
const TOOL_TABLES = new Set([
  "schema_migrations", "ar_internal_metadata", "_prisma_migrations", "__drizzle_migrations", "knex_migrations",
  "knex_migrations_lock", "flyway_schema_history", "databasechangelog", "databasechangeloglock", "alembic_version",
  "sqlite_sequence", "goose_db_version", "django_migrations", "typeorm_metadata", "migrations",
]);

const norm = (s: string) => tableName(s).replace(/_/g, "");
/** A name and its plural/singular spellings, normalized: "Category" -> category, categorys, categories, ... */
export function spellings(name: string): Set<string> {
  const n = norm(name);
  return new Set([n, `${n}s`, `${n}es`, n.replace(/y$/, "ies"), n.replace(/ies$/, "y"), n.replace(/es$/, ""), n.replace(/s$/, "")]);
}

const one = (c: Cardinality) => c === "one" || c === "zero-or-one";

export async function checkErd(c: ErdContract, root: string): Promise<{ findings: Finding[]; tables: Map<string, Table> }> {
  if (!c.schema) throw new ContractError(c.id, "an ER contract needs @schema: the SQL DDL file to compare with (pg_dump --schema-only, sqlite3 .schema, ...)");
  const file = Bun.file(join(root, c.schema));
  if (!(await file.exists())) throw new ContractError(c.id, `@schema points at ${c.schema}, which does not exist: dump the schema first`);
  const all = parseDdl(await file.text());
  const governs = new GlobSet(c.tables.length ? c.tables : ["*"]);
  const universe = new Map([...all].filter(([n]) => !TOOL_TABLES.has(n) && governs.has(n)));
  const findings: Finding[] = [];
  const add = (f: Omit<Finding, "contract" | "severity"> & { severity?: Finding["severity"] }) =>
    findings.push({ severity: "error", contract: c.id, ...f });

  // entity -> table
  const tableOf = new Map<string, Table>();
  for (const [entity, e] of c.entities) {
    const explicit = c.tableOf.get(entity);
    const t = explicit ? all.get(tableName(explicit)) : [...all.values()].find((t) => spellings(entity).has(norm(t.name)));
    if (!t) {
      add({ rule: "erd/missing-table", file: c.file, line: e.line, key: `erd/missing-table|${c.key}|${entity}`,
        message: `the diagram has ${entity}, but the schema has no ${explicit ?? `table named like ${entity.toLowerCase()}`}`,
        hint: explicit ? "create the table with a migration" : `create the table, or name it with %% @table ${entity} <table>` });
      continue;
    }
    tableOf.set(entity, t);
  }
  const mapped = new Set([...tableOf.values()].map((t) => t.name));
  for (const t of universe.values())
    if (!mapped.has(t.name))
      add({ rule: "erd/undeclared-table", file: c.schema, key: `erd/undeclared-table|${c.key}|${t.name}`,
        message: `the schema has the table ${t.name}, which the diagram does not`,
        hint: "add the entity to the diagram for review, or narrow the tables this contract governs with @tables" });

  // columns and keys
  for (const [entity, e] of c.entities) {
    const t = tableOf.get(entity);
    if (!t || !e.attrs.length) continue;
    const declared = new Set(e.attrs.map((a) => a.name.toLowerCase()));
    for (const a of e.attrs) {
      const col = a.name.toLowerCase();
      if (!t.columns.has(col)) {
        add({ rule: "erd/missing-column", file: c.file, line: a.line, key: `erd/missing-column|${c.key}|${t.name}.${col}`,
          message: `${entity}.${a.name} is in the diagram, but ${t.name} has no ${col} column` });
        continue;
      }
      const has = {
        PK: t.primaryKey.includes(col),
        FK: t.foreignKeys.some((f) => f.columns.includes(col)),
        UK: t.unique.some((u) => u.length === 1 && u[0] === col) || (t.primaryKey.length === 1 && t.primaryKey[0] === col),
      };
      for (const k of ["PK", "FK", "UK"] as const) {
        const want = a.keys.includes(k);
        if (want === has[k] || (k === "UK" && !want)) continue;
        add({ rule: "erd/key-mismatch", file: c.file, line: a.line, key: `erd/key-mismatch|${c.key}|${t.name}.${col}|${k}`,
          message: want ? `${entity}.${a.name} is marked ${k} in the diagram, but ${t.name}.${col} is not one in the schema`
                        : `${t.name}.${col} is a${k === "FK" ? "" : "n"} ${k} in the schema, but the diagram does not mark it ${k}` });
      }
    }
    if (c.columns === "exact")
      for (const col of t.columns.keys())
        if (!declared.has(col))
          add({ rule: "erd/undeclared-column", file: c.schema, key: `erd/undeclared-column|${c.key}|${t.name}.${col}`,
            message: `${t.name}.${col} is in the schema, but ${entity} in the diagram does not list it`,
            hint: "add the attribute to the diagram for review (mark it \"pii\" if it holds personal data), or use @columns subset" });
  }

  // relationships: each needs a foreign key in a direction its cardinality allows
  const used = new Set<string>();
  const fkId = (t: Table, i: number) => `${t.name}#${i}`;
  for (const r of c.relations) {
    const L = tableOf.get(r.left), R = tableOf.get(r.right);
    if (!L || !R) continue;
    type Candidate = { holder: Table; index: number; target: Table; targetCard: Cardinality; holderCard: Cardinality; holderEntity: string; targetEntity: string };
    const candidates: Candidate[] = [];
    const collect = (holder: Table, target: Table, targetCard: Cardinality, holderCard: Cardinality, holderEntity: string, targetEntity: string) =>
      holder.foreignKeys.forEach((f, index) => {
        if (f.table === target.name && !used.has(fkId(holder, index))) candidates.push({ holder, index, target, targetCard, holderCard, holderEntity, targetEntity });
      });
    if (one(r.leftCard)) collect(R, L, r.leftCard, r.rightCard, r.right, r.left);
    if (one(r.rightCard)) collect(L, R, r.rightCard, r.leftCard, r.left, r.right);
    const words = [...r.label.toLowerCase().split(/\W+/), ...[r.left, r.right].map((n) => n.toLowerCase())].filter((w) => w.length > 2);
    const score = (x: Candidate) => x.holder.foreignKeys[x.index]!.columns.join("_").split("_").filter((p) => words.some((w) => w.startsWith(p) || p.startsWith(w))).length;
    const pick = candidates.sort((a, b) => score(b) - score(a))[0];
    if (!pick) {
      const where = one(r.leftCard) && one(r.rightCard) ? `${R.name} or ${L.name}` : one(r.leftCard) ? R.name : L.name;
      add({ rule: "erd/missing-fk", file: c.file, line: r.line, key: `erd/missing-fk|${c.key}|${r.left}|${r.right}|${r.label}`,
        message: `${r.left} — ${r.right} (${r.label}) has no foreign key in ${where} that backs it`,
        hint: "add the foreign key with a migration; without it the database lets rows point at nothing" });
      continue;
    }
    used.add(fkId(pick.holder, pick.index));
    const fk = pick.holder.foreignKeys[pick.index]!;
    const cols = fk.columns.map((n) => `${pick.holder.name}.${n}`).join(", ");
    if (pick.targetCard === "one" && fk.columns.some((n) => !pick.holder.columns.get(n)?.notNull))
      add({ rule: "erd/nullable-fk", file: c.schema, key: `erd/nullable-fk|${c.key}|${cols}`,
        message: `${cols} can be NULL, but the diagram says every ${pick.holderEntity} has exactly one ${pick.targetEntity}`,
        hint: `make it NOT NULL, or draw the ${pick.targetEntity} end as zero-or-one (|o) if ${pick.holderEntity} rows may exist without one` });
    const sameSet = (u: string[]) => u.length === fk.columns.length && u.every((x) => fk.columns.includes(x));
    if (one(pick.holderCard) && !pick.holder.unique.some(sameSet) && !sameSet(pick.holder.primaryKey))
      add({ rule: "erd/cardinality", file: c.schema, key: `erd/cardinality|${c.key}|${cols}`,
        message: `the diagram allows at most one ${pick.holderEntity} per ${pick.targetEntity}, but nothing makes ${cols} unique`,
        hint: "add a unique constraint, or draw the relationship as one-to-many" });
  }
  for (const t of universe.values())
    t.foreignKeys.forEach((f, i) => {
      if (used.has(fkId(t, i)) || !mapped.has(t.name) || !mapped.has(f.table)) return;
      add({ rule: "erd/undeclared-fk", file: c.schema, key: `erd/undeclared-fk|${c.key}|${t.name}.${f.columns.join(",")}`,
        message: `${t.name}.${f.columns.join(", ")} references ${f.table}, a relationship the diagram does not draw`,
        hint: "draw the relationship for review, or drop the foreign key" });
    });
  return { findings, tables: all };
}

const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|rb|go|java|kt|cs|php|sql)$/;
const WRITES: RegExp[] = [
  // SQL in any language: INSERT INTO t, UPDATE t, DELETE FROM t, MERGE INTO t, TRUNCATE t
  /\b(?:INSERT\s+(?:IGNORE\s+)?INTO|REPLACE\s+INTO|UPSERT\s+INTO|MERGE\s+INTO|UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+(?:ONLY\s+)?(?<table>(?:[`"\w]+\.)?[`"\w]+)/gi,
  // Drizzle: db.insert(users), db.update(users), db.delete(users)
  /\.(?:insert|update|delete)\(\s*(?<table>[A-Za-z_$][\w$]*)\s*\)/g,
  // Prisma: prisma.user.update(...)
  /\.(?<table>[a-z][\w]*)\.(?:create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)\s*\(/g,
  // Knex / query builders: knex("users").where(...).update(...)
  /\b(?:knex|trx|db|tx)\s*\(\s*["'`](?<table>[\w.]+)["'`]\s*\)[^;]*?\.(?:insert|update|del|delete|upsert|truncate)\s*\(/g,
  // Model classes: User.create(...), User.where(...).update_all(...), Order.destroy(...)
  /\b(?<table>[A-Z][A-Za-z0-9_]*)\s*\.\s*(?:[^;\n]*?\.)?(?:create|insert|insert_all|upsert|upsert_all|update|update_all|update_column|update_columns|delete|delete_all|destroy|destroy_all|bulkCreate|insertMany|updateOne|updateMany|deleteOne|deleteMany|findOneAndUpdate|findByIdAndUpdate|increment|decrement)(?=[!(\s])/g,
];

/** Writes to an owned entity from files that are not its owner. A tripwire: it reads code as text. */
export async function ownerWrites(c: ErdContract, root: string, files: string[], tables: Map<string, Table>): Promise<Finding[]> {
  const owned = [...c.owners].map(([entity, globs]) => {
    const table = c.tableOf.get(entity) ?? [...tables.values()].find((t) => spellings(entity).has(norm(t.name)))?.name;
    const names = new Set([...spellings(entity), ...(table ? spellings(table) : [])]);
    const pii = c.entities.get(entity)!.attrs.some((a) => /\bpii\b/i.test(a.comment));
    return { entity, table, names, owner: new GlobSet(globs), globs, pii };
  });
  if (!owned.length) return [];
  const scan = new GlobSet(c.scan.length ? c.scan : ["**/*"]);
  const exclude = new GlobSet([...c.exclude, ...(c.schema ? [c.schema] : [])]);
  const patterns = [...WRITES, ...c.writes];
  const findings: Finding[] = [];
  for (const f of files) {
    if (!SOURCE.test(f) || !scan.has(f) || exclude.has(f)) continue;
    const text = await Bun.file(join(root, f)).text();
    const lines = text.split("\n");
    const seen = new Set<string>();
    for (const re of patterns) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        const name = m.groups?.table;
        if (!name) continue;
        const target = owned.find((o) => o.names.has(norm(name)));
        if (!target || target.owner.has(f)) continue;
        const line = text.slice(0, m.index!).split("\n").length + (m[0].slice(0, m[0].indexOf(name)).split("\n").length - 1);
        const content = lines[line - 1]?.trim() ?? "";
        if (/^(\/\/|#|\*|\/\*|--)/.test(content) || seen.has(`${line}|${target.entity}`)) continue;
        seen.add(`${line}|${target.entity}`);
        findings.push({
          rule: "erd/owner-write", severity: "error", contract: c.id, file: f, line,
          key: `erd/owner-write|${c.key}|${f}|${target.entity}`,
          message: `${f} writes ${target.entity}${target.table ? ` (${target.table})` : ""}, which only ${target.globs.join(", ")} may write${target.pii ? "; it holds personal data" : ""}`,
          hint: `call the owner's functions instead of writing the table here`,
        });
      }
    }
  }
  return findings;
}
