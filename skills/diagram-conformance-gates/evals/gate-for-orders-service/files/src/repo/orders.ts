import { pool } from "./pool";

export type Order = { id: number; customerId: number; sku: string; quantity: number; createdAt: string };

export async function insertOrder(o: { customerId: number; sku: string; quantity: number }): Promise<Order> {
  const { rows } = await pool.query(
    "insert into orders (customer_id, sku, quantity) values ($1, $2, $3) returning id, customer_id as \"customerId\", sku, quantity, created_at as \"createdAt\"",
    [o.customerId, o.sku, o.quantity],
  );
  return rows[0];
}

export async function findRecentOrders(limit: number): Promise<Order[]> {
  const { rows } = await pool.query("select id, customer_id as \"customerId\", sku, quantity, created_at as \"createdAt\" from orders order by id desc limit $1", [limit]);
  return rows;
}

export async function countOrders(): Promise<number> {
  const { rows } = await pool.query("select count(*)::int as n from orders");
  return rows[0].n;
}
