import type { Db } from "../store/db";

export type User = { id: number; email: string; name: string; role: string };

export const findUser = (db: Db, id: number) =>
  db.query<User, [number]>("select id, email, name, role from users where id = ?").get(id) ?? undefined;

export const findUserByEmail = (db: Db, email: string) =>
  db.query<User, [string]>("select id, email, name, role from users where email = ?").get(email) ?? undefined;

export const userForToken = (db: Db, token: string) =>
  db.query<User, [string]>("select u.id, u.email, u.name, u.role from sessions s join users u on u.id = s.user_id where s.token = ?").get(token) ?? undefined;

export function setEmail(db: Db, id: number, email: string) {
  db.query("UPDATE users SET email = ? WHERE id = ?").run(email, id);
}

export function recordEvent(db: Db, userId: number, actorId: number, action: string, detail: string) {
  db.query("INSERT INTO user_events (user_id, actor_id, action, detail) VALUES (?, ?, ?, ?)").run(userId, actorId, action, detail);
}
