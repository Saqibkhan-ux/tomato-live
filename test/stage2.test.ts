import { test, before, after } from "node:test";
import assert from "node:assert";
import { createHmac, randomUUID } from "node:crypto";
import { app } from "../src/app";
import { config } from "../src/config";
import { db, migrate } from "../src/db";

let base = "", server: ReturnType<typeof app.listen>, a: any;
before(async () => {
  await migrate();
  server = app.listen(0);
  base = `http://localhost:${(server.address() as any).port}`;
  a = await (await post("/api/eval/actors", { riders: 1, restaurants: 1, customers: 1, near: { lat: 26.85, lng: 80.95 } })).json();
});
after(async () => { server.close(); await db.end(); });

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const as = (actor: any) => ({ authorization: `Bearer ${actor.token}` });
const create = (key: string, price = 150) => post("/api/orders",
  { restaurant_id: a.restaurants[0].id, items: [{ name: "Dosa", qty: 2, price }] },
  { ...as(a.customers[0]), "idempotency-key": key });
const pay = (order: any, id: string, secret = config.webhookSecret, t = Math.floor(Date.now() / 1000)) => {
  const raw = JSON.stringify({ id, type: "payment.succeeded", data: { order_id: order.id, amount: order.total } });
  const sig = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return post("/api/payments/webhook", raw, { "x-signature": `t=${t},v1=${sig}` });
};

test("parallel creates with one key make one order", async () => {
  const key = randomUUID();
  const orders: any[] = await Promise.all((await Promise.all([1, 2, 3, 4, 5].map(() => create(key)))).map((r) => r.json()));
  assert.equal(new Set(orders.map((o) => o.id)).size, 1);
  assert.equal(orders[0].total, 300);
  assert.equal((await create(key, 999)).status, 422);
});

test("webhook and state machine", async () => {
  const order: any = await (await create(randomUUID())).json();
  const move = (status: string, actor = a.restaurants[0]) => post(`/api/orders/${order.id}/status`, { status }, as(actor));
  assert.equal((await move("ACCEPTED")).status, 409); // unpaid
  const event = randomUUID();
  assert.equal((await pay(order, event, "wrong")).status, 401);
  assert.equal((await pay(order, event, config.webhookSecret, 1000)).status, 401);
  assert.equal((await pay(order, event)).status, 200);
  assert.equal((await pay(order, event)).status, 409); // replay
  assert.equal((await move("READY")).status, 409); // skips ACCEPTED
  assert.equal((await move("ACCEPTED", a.customers[0])).status, 403);
  assert.equal((await move("ACCEPTED")).status, 200);
  assert.equal((await move("READY")).status, 200);
  assert.equal((await move("CANCELLED", a.customers[0])).status, 403); // only admin after READY
});
