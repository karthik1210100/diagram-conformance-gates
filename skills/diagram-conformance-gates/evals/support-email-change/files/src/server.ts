import { router } from "./http/router";
import { openDb } from "./store/db";

const db = openDb(process.env.DATABASE_PATH ?? "support.sqlite");
Bun.serve({ port: Number(process.env.PORT ?? 3000), fetch: router(db) });
