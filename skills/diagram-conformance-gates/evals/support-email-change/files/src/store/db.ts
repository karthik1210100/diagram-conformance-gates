import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type Db = Database;

/** Opens the database and creates the schema if it is new. */
export function openDb(path = ":memory:"): Db {
  const db = new Database(path, { strict: true });
  db.exec("PRAGMA foreign_keys = ON");
  const exists = db.query("select 1 from sqlite_master where name = 'users'").get();
  if (!exists) db.exec(readFileSync(join(import.meta.dir, "../../db/schema.sql"), "utf8"));
  return db;
}
