import { pool } from "./db";
export const insertOrder = (sku: string) => pool.query("insert into orders (sku) values ($1)", [sku]);
