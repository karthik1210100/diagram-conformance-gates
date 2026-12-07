import type { Db } from "../store/db";
import { showCustomer } from "../support/routes";
import { requireRole } from "./auth";

export function router(db: Db) {
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const customer = url.pathname.match(/^\/support\/customers\/(\d+)$/);
    if (customer && req.method === "GET") {
      const actor = requireRole(db, req, "support");
      if (actor instanceof Response) return actor;
      return showCustomer(db, actor, Number(customer[1]));
    }
    return Response.json({ errors: [{ detail: "Not found" }] }, { status: 404 });
  };
}
