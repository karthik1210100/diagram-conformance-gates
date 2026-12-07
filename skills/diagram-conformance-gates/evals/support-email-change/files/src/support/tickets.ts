import type { Db } from "../store/db";

export type Ticket = { id: number; user_id: number; subject: string; status: string };

export const ticketsFor = (db: Db, userId: number) =>
  db.query<Ticket, [number]>("select id, user_id, subject, status from tickets where user_id = ? order by id").all(userId);
