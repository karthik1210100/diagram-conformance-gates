// Reads a schema from SQL DDL: CREATE TABLE with inline or table-level keys, plus the ALTER TABLE ... ADD
// CONSTRAINT and CREATE UNIQUE INDEX statements pg_dump writes. Every database and most ORMs can produce DDL
// (pg_dump --schema-only, sqlite3 .schema, mysqldump --no-data, prisma migrate diff --script, rails db:schema:dump
// with structure.sql), so the ERD gate reads this one format.

export type Column = { name: string; type: string; notNull: boolean };
export type ForeignKey = { columns: string[]; table: string; refColumns: string[] };
export type Table = { name: string; columns: Map<string, Column>; primaryKey: string[]; unique: string[][]; foreignKeys: ForeignKey[] };

/** "public"."Orders" -> orders: schema dropped, quotes removed, lower case. */
export const tableName = (raw: string) => unquote(raw.trim().split(/\.(?=(?:[^"]*"[^"]*")*[^"]*$)/).at(-1)!).toLowerCase();
const unquote = (s: string) => s.trim().replace(/^[`"[]|[`"\]]$/g, "");
const list = (s: string) => s.split(",").map((c) => unquote(c).toLowerCase()).filter(Boolean);

function statements(sql: string): string[] {
  const out: string[] = [];
  let cur = "", i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (ch === "-" && sql[i + 1] === "-") { while (i < sql.length && sql[i] !== "\n") i++; continue; }
    if (ch === "/" && sql[i + 1] === "*") { const end = sql.indexOf("*/", i + 2); i = end < 0 ? sql.length : end + 2; continue; }
    if (ch === "'" || ch === '"' || ch === "`") {
      const end = sql.indexOf(ch, i + 1);
      cur += sql.slice(i, end < 0 ? sql.length : end + 1);
      i = end < 0 ? sql.length : end + 1;
      continue;
    }
    if (ch === "$" && /^\$\w*\$/.test(sql.slice(i))) { // $$ ... $$ function bodies
      const tag = sql.slice(i).match(/^\$\w*\$/)![0];
      const end = sql.indexOf(tag, i + tag.length);
      i = end < 0 ? sql.length : end + tag.length;
      continue;
    }
    if (ch === ";") { if (cur.trim()) out.push(cur.trim()); cur = ""; i++; continue; }
    cur += ch;
    i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Splits on commas that are not inside parentheses. */
function topLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0, cur = "";
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

const REFERENCES = /REFERENCES\s+((?:[`"\w]+\.)?[`"\w]+)\s*(?:\(([^)]*)\))?/i;

export function parseDdl(sql: string): Map<string, Table> {
  const tables = new Map<string, Table>();
  const table = (name: string) => tables.get(tableName(name));
  for (const st of statements(sql)) {
    const create = st.match(/^CREATE\s+(?:(?:GLOBAL\s+|LOCAL\s+)?(?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:[`"\w]+\.)?[`"\w]+)\s*\(([\s\S]*)\)[^)]*$/i);
    if (create) {
      const t: Table = { name: tableName(create[1]!), columns: new Map(), primaryKey: [], unique: [], foreignKeys: [] };
      for (const part of topLevel(create[2]!)) {
        const pk = part.match(/^(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\(([^)]*)\)/i);
        const fk = part.match(/^(?:CONSTRAINT\s+\S+\s+)?FOREIGN\s+KEY\s*\(([^)]*)\)\s*/i);
        const uk = part.match(/^(?:CONSTRAINT\s+\S+\s+)?UNIQUE\s*(?:KEY\s+\S+\s*)?\(([^)]*)\)/i);
        if (pk) { t.primaryKey = list(pk[1]!); continue; }
        if (fk) {
          const ref = part.match(REFERENCES);
          if (ref) t.foreignKeys.push({ columns: list(fk[1]!), table: tableName(ref[1]!), refColumns: list(ref[2] ?? "") });
          continue;
        }
        if (uk) { t.unique.push(list(uk[1]!)); continue; }
        if (/^(CONSTRAINT|CHECK|EXCLUDE|INDEX|KEY|FULLTEXT|SPATIAL|LIKE)\b/i.test(part)) continue;
        const col = part.match(/^([`"\w]+|\[[^\]]+\])\s+([\s\S]*)$/);
        if (!col) continue;
        const name = unquote(col[1]!).toLowerCase();
        const rest = col[2]!;
        const type = rest.split(/\s+(?=(?:NOT|NULL|PRIMARY|UNIQUE|REFERENCES|DEFAULT|CONSTRAINT|CHECK|GENERATED|COLLATE)\b)/i)[0]!.trim();
        const isPk = /\bPRIMARY\s+KEY\b/i.test(rest);
        t.columns.set(name, { name, type, notNull: /\bNOT\s+NULL\b/i.test(rest) || isPk });
        if (isPk) t.primaryKey = [name];
        if (/\bUNIQUE\b/i.test(rest)) t.unique.push([name]);
        const ref = rest.match(REFERENCES);
        if (ref) t.foreignKeys.push({ columns: [name], table: tableName(ref[1]!), refColumns: list(ref[2] ?? "") });
      }
      tables.set(t.name, t);
      continue;
    }
    const alter = st.match(/^ALTER\s+TABLE\s+(?:ONLY\s+)?(?:IF\s+EXISTS\s+)?((?:[`"\w]+\.)?[`"\w]+)\s+([\s\S]*)$/i);
    if (alter) {
      const t = table(alter[1]!);
      if (!t) continue;
      const action = alter[2]!;
      const pk = action.match(/ADD\s+(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\(([^)]*)\)/i);
      const fk = action.match(/ADD\s+(?:CONSTRAINT\s+\S+\s+)?FOREIGN\s+KEY\s*\(([^)]*)\)/i);
      const uk = action.match(/ADD\s+(?:CONSTRAINT\s+\S+\s+)?UNIQUE\s*\(([^)]*)\)/i);
      const notNull = action.match(/ALTER\s+COLUMN\s+([`"\w]+)\s+SET\s+NOT\s+NULL/i);
      if (pk) t.primaryKey = list(pk[1]!);
      if (fk) { const ref = action.match(REFERENCES); if (ref) t.foreignKeys.push({ columns: list(fk[1]!), table: tableName(ref[1]!), refColumns: list(ref[2] ?? "") }); }
      if (uk) t.unique.push(list(uk[1]!));
      if (notNull) { const c = t.columns.get(unquote(notNull[1]!).toLowerCase()); if (c) c.notNull = true; }
      continue;
    }
    const index = st.match(/^CREATE\s+UNIQUE\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?\S+\s+ON\s+(?:ONLY\s+)?((?:[`"\w]+\.)?[`"\w]+)(?:\s+USING\s+\w+)?\s*\(([^)]*)\)\s*(WHERE\b)?/i);
    if (index && !index[3]) table(index[1]!)?.unique.push(list(index[2]!)); // a partial unique index does not make a column unique
  }
  return tables;
}
