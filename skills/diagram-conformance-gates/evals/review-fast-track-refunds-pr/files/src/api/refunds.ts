import { db } from "../db";
import { move, type Refund } from "../refunds/machine";

export async function assignReviewer(refundId: string, reviewerId: string): Promise<Response> {
  const { rows } = await db.query<Refund>("select id, amount_cents as \"amountCents\", status from refunds where id = $1", [refundId]);
  if (!rows[0]) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(await move(rows[0], "under_review", reviewerId));
}

export async function decide(refundId: string, reviewerId: string, approve: boolean): Promise<Response> {
  const { rows } = await db.query<Refund>("select id, amount_cents as \"amountCents\", status from refunds where id = $1", [refundId]);
  if (!rows[0]) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(await move(rows[0], approve ? "approved" : "rejected", reviewerId));
}
