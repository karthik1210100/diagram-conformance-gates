export const transitions = {
  requested: ["under_review", "cancelled"],
  under_review: ["approved", "rejected", "paid"],
  approved: ["paid"],
  rejected: [],
};
type Refund = { status: string };
export function move(r: Refund, to: string) {
  if (!(transitions as Record<string, string[]>)[r.status]?.includes(to)) throw new Error(`${r.status} -> ${to}`);
  r.status = to;
}
