import { db } from "../db";

export type RefundStatus = "requested" | "under_review" | "approved" | "rejected" | "paid";
export type Refund = { id: string; amountCents: number; status: RefundStatus; reviewerId?: string };

export const transitions: Record<RefundStatus, RefundStatus[]> = {
  requested: ["under_review"],
  under_review: ["approved", "rejected"],
  approved: ["paid"],
  rejected: [],
  paid: [],
};

/** The only way a refund's status may change: checks the transition and records who made it. */
export async function move(refund: Refund, to: RefundStatus, actorId: string): Promise<Refund> {
  if (!transitions[refund.status].includes(to)) throw new Error(`refund ${refund.id}: ${refund.status} -> ${to} is not allowed`);
  await db.query("update refunds set status = $1, updated_by = $2 where id = $3 and status = $4", [to, actorId, refund.id, refund.status]);
  await db.query("insert into refund_events (refund_id, from_status, to_status, actor_id) values ($1, $2, $3, $4)", [refund.id, refund.status, to, actorId]);
  return { ...refund, status: to };
}
