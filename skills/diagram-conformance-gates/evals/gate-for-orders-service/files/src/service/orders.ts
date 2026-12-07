import { countOrders, insertOrder } from "../repo/orders";

export async function placeOrder(customerId: number, sku: string, quantity: number) {
  if (quantity <= 0 || quantity > 50) throw new Error("quantity must be between 1 and 50");
  return insertOrder({ customerId, sku, quantity });
}

export const orderCount = () => countOrders();
