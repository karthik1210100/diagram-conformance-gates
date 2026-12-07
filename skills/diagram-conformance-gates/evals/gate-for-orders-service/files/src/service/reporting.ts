import { Client } from "pg";

// Monthly revenue for the finance export. Uses its own client so the report can run a long query.
export async function monthlyRevenue(month: string) {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query("select sum(total_cents) as cents from orders where to_char(created_at, 'YYYY-MM') = $1", [month]);
    return Number(rows[0]?.cents ?? 0) / 100;
  } finally {
    await client.end();
  }
}
