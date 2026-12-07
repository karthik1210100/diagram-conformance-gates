// The accounts module's public API. Other modules use these functions, never ./repo.
import type { Db } from "../store/db";
import { findUser, findUserByEmail, recordEvent, setEmail, type User, userForToken } from "./repo";

export type { User };
export type Actor = { id: number; role: string };
export type Result<T> = { ok: true; value: T } | { ok: false; status: 400 | 404 | 409; error: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const getCustomer = (db: Db, id: number) => findUser(db, id);
export const sessionUser = (db: Db, token: string) => userForToken(db, token);

/** Changes a customer's email: validated, unique, and recorded with who did it. */
export function changeEmail(db: Db, actor: Actor, userId: number, email: string): Result<User> {
  const next = email.trim().toLowerCase();
  if (!EMAIL.test(next) || next.length > 254) return { ok: false, status: 400, error: "Enter a valid email address" };
  return db.transaction((): Result<User> => {
    const user = findUser(db, userId);
    if (!user) return { ok: false, status: 404, error: "Customer not found" };
    const owner = findUserByEmail(db, next);
    if (owner && owner.id !== userId) return { ok: false, status: 409, error: "That email belongs to another account" };
    if (user.email === next) return { ok: true, value: user };
    setEmail(db, userId, next);
    recordEvent(db, userId, actor.id, "email_changed", JSON.stringify({ from: user.email, to: next }));
    return { ok: true, value: { ...user, email: next } };
  })();
}
