import { insertOrder } from "../repo/orders.js";
export const placeOrder = (sku: string) => insertOrder(sku);
