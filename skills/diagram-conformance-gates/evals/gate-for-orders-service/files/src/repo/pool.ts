import { Pool } from "pg";

export type PoolStats = { total: number; idle: number; waiting: number };
export const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
export const poolStats = (): PoolStats => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount });
