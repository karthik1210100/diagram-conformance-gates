declare const db: any;
export async function quickApprove(refund: { id: string; status: string }) {
  if (refund.status === "requested") {
    refund.status = "approved";
  }
  await db.refund.update({ where: { id: refund.id, status: "requested" }, data: { status: "approved" } });
}
