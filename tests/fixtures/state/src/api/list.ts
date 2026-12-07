declare const db: any;
export const approved = () => db.refund.findMany({ where: { status: "approved" } });
export const isPaid = (r: { status: string }) => r.status === "paid";
// refund.status = "paid" would be a direct write, but this is a comment
