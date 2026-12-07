import type { PoolStats } from "../../repo/pool";
import { orderCount } from "../../service/orders";

export async function health(): Promise<Response> {
  const stats: PoolStats | undefined = undefined;
  return Response.json({ ok: true, orders: await orderCount(), stats });
}
