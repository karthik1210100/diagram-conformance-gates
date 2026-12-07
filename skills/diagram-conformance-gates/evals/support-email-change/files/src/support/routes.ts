import { type Actor, getCustomer } from "../accounts";
import type { Db } from "../store/db";
import { ticketsFor } from "./tickets";

/** GET /support/customers/:id: the customer and their tickets. */
export function showCustomer(db: Db, _actor: Actor, id: number): Response {
  const customer = getCustomer(db, id);
  if (!customer) return Response.json({ errors: [{ detail: "Customer not found" }] }, { status: 404 });
  return Response.json({ customer, tickets: ticketsFor(db, id) });
}
