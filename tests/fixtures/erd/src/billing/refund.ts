declare const db: any, prisma: any, users: any;
export async function refund(userId: number, email: string) {
  // UPDATE users SET ... (a comment, not a write)
  await db.update(users).set({ email }).where({ id: userId });
  await prisma.user.update({ where: { id: userId }, data: { name: "x" } });
  await db.select().from(users);
  await db.insert(orders);
}
declare const orders: any;
