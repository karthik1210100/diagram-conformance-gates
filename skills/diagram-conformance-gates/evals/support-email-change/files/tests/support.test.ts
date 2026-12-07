import { beforeEach, describe, expect, test } from "bun:test";
import { router } from "../src/http/router";
import { type Db, openDb } from "../src/store/db";

let db: Db;
let app: (req: Request) => Promise<Response>;

beforeEach(() => {
  db = openDb();
  db.exec(`
    INSERT INTO users (id, email, name, role) VALUES (1, 'ana@example.com', 'Ana', 'customer'), (2, 'sam@example.com', 'Sam', 'support'), (3, 'bo@example.com', 'Bo', 'customer');
    INSERT INTO sessions (token, user_id) VALUES ('support-token', 2), ('customer-token', 1);
    INSERT INTO tickets (user_id, subject) VALUES (1, 'Cannot sign in');
  `);
  app = router(db);
});

const get = (path: string, token?: string) =>
  app(new Request(`http://test${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }));

describe("GET /support/customers/:id", () => {
  test("shows the customer and their tickets to support", async () => {
    const res = await get("/support/customers/1", "support-token");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.customer.email).toBe("ana@example.com");
    expect(body.tickets).toHaveLength(1);
  });

  test("refuses anyone who is not support", async () => {
    expect((await get("/support/customers/1")).status).toBe(401);
    expect((await get("/support/customers/1", "customer-token")).status).toBe(403);
  });
});
