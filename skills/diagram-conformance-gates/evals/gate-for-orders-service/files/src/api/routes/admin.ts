import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function adminStats(): Promise<Response> {
  const { rows } = await pool.query("select status, count(*) from orders group by status");
  return Response.json(rows);
}
