import { db } from "../db";
import { move, type Refund } from "../refunds/machine";
import { sendPayout } from "./provider";

const SYSTEM = "payout-worker";

export async function payApproved(): Promise<number> {
  const { rows } = await db.query<Refund>("select id, amount_cents as \"amountCents\", status from refunds where status = 'approved' limit 50");
  for (const refund of rows) {
    await sendPayout(refund.id, refund.amountCents);
    await move(refund, "paid", SYSTEM);
  }
  return rows.length;
}
