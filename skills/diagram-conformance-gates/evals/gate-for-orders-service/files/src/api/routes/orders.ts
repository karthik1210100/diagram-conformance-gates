import { placeOrder } from "../../service/orders";
import { findRecentOrders } from "@/repo/orders";

export async function createOrder(req: Request): Promise<Response> {
  const body = (await req.json()) as { customerId?: number; sku?: string; quantity?: number };
  if (!body.customerId || !body.sku || !body.quantity) return Response.json({ error: "customerId, sku and quantity are required" }, { status: 400 });
  return Response.json(await placeOrder(body.customerId, body.sku, body.quantity), { status: 201 });
}

// Quick listing for the dashboard: went straight to the repository to save a hop.
export async function listOrders(url: URL): Promise<Response> {
  const limit = Math.min(Number(url.searchParams.get("limit") ?? 20), 100);
  return Response.json(await findRecentOrders(limit));
}
