import { type Actor, sessionUser } from "../accounts";
import type { Db } from "../store/db";

/** The signed-in user from "Authorization: Bearer <token>", or a 401/403 response. */
export function requireRole(db: Db, req: Request, role: string): Actor | Response {
  const token = req.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1];
  const user = token ? sessionUser(db, token) : undefined;
  if (!user) return Response.json({ errors: [{ detail: "Sign in first" }] }, { status: 401 });
  if (user.role !== role) return Response.json({ errors: [{ detail: "Not allowed" }] }, { status: 403 });
  return { id: user.id, role: user.role };
}
