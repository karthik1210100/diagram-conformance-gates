import { placeOrder } from "../service/orders";
import { pool } from "@/repo/db";

export async function post(body: { sku: string }) {
  await pool.query("select 1");
  return placeOrder(body.sku);
}
