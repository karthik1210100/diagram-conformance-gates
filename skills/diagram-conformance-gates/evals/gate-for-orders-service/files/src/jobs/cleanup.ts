import { pool } from "../repo/pool";

// Nightly: drop abandoned draft orders older than 30 days.
export async function cleanupDrafts() {
  await pool.query("delete from orders where status = 'draft' and created_at < now() - interval '30 days'");
}
