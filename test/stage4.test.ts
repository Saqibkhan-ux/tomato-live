import { test, before, after } from "node:test";
import assert from "node:assert";
import { app } from "../src/app";
import { config } from "../src/config";
import { db, migrate } from "../src/db";
import { dispatchOrder } from "../src/dispatch";
import { redis } from "../src/redis";

let base = "", server: ReturnType<typeof app.listen>, a: any, id = "";
const near = { lat: Math.random() * 100 - 50, lng: Math.random() * 300 - 150 };
const call = async (path: string, actor: any, body?: unknown) => {
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", authorization: `Bearer ${actor?.token}`, "idempotency-key": "k" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: (await res.json()) as any };
};
before(async () => {
  await migrate();
  server = app.listen(0);
  base = `http://localhost:${(server.address() as any).port}`;
  a = (await call("/api/eval/actors", null, { riders: 1, restaurants: 1, customers: 2, near })).data;
  id = (await call("/api/orders", a.customers[0], { restaurant_id: a.restaurants[0].id, items: [{ name: "Dosa", price: 100 }] })).data.id;
});
after(async () => { server.close(); redis.disconnect(); await db.end(); });

test("support answers from real data, with or without the model", async () => {
  const ask = () => call("/api/support/ask", a.customers[0], { question: "Where is my order?", order_id: id });
  config.geminiKey = undefined;
  assert.match((await ask()).data.answer, /PLACED/);
  assert.equal((await call("/api/support/ask", a.customers[1], { question: "?", order_id: id })).status, 404);

  // fake Gemini: calls the tool, then invents a status, which must be rejected
  const realFetch = globalThis.fetch;
  let round = 0;
  globalThis.fetch = (async (url: any, init: any) => {
    if (!String(url).startsWith("https://generativelanguage.googleapis.com")) return realFetch(url, init);
    const parts = round++ === 0
      ? [{ functionCall: { id: "c1", name: "get_order", args: { order_id: id } } }]
      : [{ text: "It is DELIVERED." }];
    return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts } }] }));
  }) as typeof fetch;
  config.geminiKey = "test";
  const res = await ask();
  globalThis.fetch = realFetch;
  config.geminiKey = undefined;
  assert.equal(round, 2);
  assert.equal(res.data.source, "fallback");
  assert.equal(res.data.status, "PLACED");
});

test("tracking streams every status and the rider location", async () => {
  const stream = await fetch(`${base}/api/orders/${id}/track?token=${a.customers[0].token}`);
  const [rider] = a.riders, [restaurant] = a.restaurants;
  const move = async (status: string, actor: any) => assert.equal((await call(`/api/orders/${id}/status`, actor, { status })).status, 200);
  await db.query("UPDATE orders SET paid_at=now() WHERE id=$1", [id]);
  await move("ACCEPTED", restaurant);
  await move("READY", restaurant);
  await call(`/api/riders/${rider.id}/location`, rider, near);
  await dispatchOrder(id);
  const [offer] = (await call(`/api/riders/${rider.id}/offers`, rider)).data.offers;
  await call(`/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, rider, {});
  await new Promise((r) => setTimeout(r, 1500));
  await move("PICKED_UP", rider);
  await move("DELIVERED", rider);
  const text = await stream.text(); // resolves because the server ends the stream
  for (const s of ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED"]) assert.ok(text.includes(`"status":"${s}"`), s);
  assert.match(text, /"rider_location":\{"lat"/);
});
