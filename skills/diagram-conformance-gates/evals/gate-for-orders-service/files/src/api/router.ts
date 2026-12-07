import { adminStats } from "./routes/admin";
import { health } from "./routes/health";
import { createOrder, listOrders } from "./routes/orders";

export async function router(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === "/health") return health();
  if (url.pathname === "/admin/stats") return adminStats();
  if (url.pathname === "/orders" && req.method === "POST") return createOrder(req);
  if (url.pathname === "/orders") return listOrders(url);
  return Response.json({ error: "Not found" }, { status: 404 });
}
