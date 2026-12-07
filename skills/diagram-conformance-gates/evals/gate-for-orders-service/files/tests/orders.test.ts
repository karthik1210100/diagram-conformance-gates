import { expect, test } from "bun:test";
import { findRecentOrders } from "../src/repo/orders";

test.skip("lists recent orders (needs DATABASE_URL)", async () => {
  expect(await findRecentOrders(1)).toBeArray();
});
