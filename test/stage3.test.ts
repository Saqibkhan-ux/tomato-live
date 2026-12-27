import { test, before, after } from "node:test";
import assert from "node:assert";
import { app } from "../src/app";
import { db, migrate } from "../src/db";
import { dispatchOrder, startDispatch, stopDispatch } from "../src/dispatch";
import { redis } from "../src/redis";

let base = "", server: ReturnType<typeof app.listen>;
before(async () => {
  await migrate();
  startDispatch();
  server = app.listen(0);
  base = `http://localhost:${(server.address() as any).port}`;
});
after(async () => { server.close(); await stopDispatch(); redis.disconnect(); await db.end(); });

const call = async (path: string, actor: any, body?: unknown) => {
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", authorization: `Bearer ${actor?.token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: (await res.json()) as any };
};

// each test gets its own patch of the map, so riders from other runs don't interfere
async function world(riders: number, capacity: number) {
  const near = { lat: Math.random() * 100 - 50, lng: Math.random() * 300 - 150 };
  const a = (await call("/api/eval/actors", null, { riders, restaurants: 1, customers: 1, near, rider_capacity: capacity })).data;
  for (const [i, r] of a.riders.entries())
    await call(`/api/riders/${r.id}/location`, r, { lat: near.lat + 0.001 * (i + 1) + 0.01, lng: near.lng });
  return a;
}
// insert a READY order directly; stage 2 already tests the HTTP path to READY
const readyOrder = async (a: any): Promise<string> => (await db.query(
  `INSERT INTO orders (customer_id,restaurant_id,status,items,total,paid_at,idempotency_key,request_hash)
   VALUES ($1,$2,'READY','[]',100,now(),gen_random_uuid(),'t') RETURNING id`,
  [a.customers[0].id, a.restaurants[0].id])).rows[0].id;
const offersFor = async (a: any) => (await Promise.all(a.riders.map(async (r: any) =>
  (await call(`/api/riders/${r.id}/offers`, r)).data.offers.map((o: any) => ({ ...o, rider: r }))))).flat() as any[];
const accept = (o: any) => call(`/api/riders/${o.rider.id}/offers/${o.offer_id}/accept`, o.rider, {});

test("late accept is rejected and the order moves to another rider", async () => {
  const a = await world(2, 1);
  const id = await readyOrder(a);
  await dispatchOrder(id);
  const [first] = await offersFor(a);
  await db.query("UPDATE offers SET expires_at = now() - interval '1 second' WHERE id=$1", [first.offer_id]);
  assert.equal((await accept(first)).status, 409);
  await dispatchOrder(id);
  const [second] = await offersFor(a);
  assert.notEqual(second.rider.id, first.rider.id);
  assert.equal((await accept(second)).status, 200);
});

test("parallel dispatch and accept never exceed capacity or double assign", async () => {
  const a = await world(5, 2);
  const ids = await Promise.all(Array.from({ length: 20 }, () => readyOrder(a)));
  await Promise.all([...ids, ...ids].map(dispatchOrder));
  await new Promise((r) => setTimeout(r, 3000));
  const offers = await offersFor(a);
  assert.equal(new Set(offers.map((o) => o.order_id)).size, offers.length);
  await Promise.all([...offers, ...offers].map(accept));
  const { rows } = await db.query("SELECT rider_id, count(*)::int AS n FROM orders WHERE id = ANY($1) AND rider_id IS NOT NULL GROUP BY rider_id", [ids]);
  assert.ok(rows.every((r) => r.n <= 2));
  assert.equal(rows.reduce((s, r) => s + r.n, 0), 10);
});

test("a rider silent for over 60s gets no offers", async () => {
  const a = await world(1, 1);
  await redis.zadd("riders:seen", Date.now() - 61_000, a.riders[0].id);
  await dispatchOrder(await readyOrder(a));
  assert.equal((await offersFor(a)).length, 0);
});
