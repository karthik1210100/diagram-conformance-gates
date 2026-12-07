import { Pool } from "pg";
export type Row = { id: number };
export const pool = new Pool();
