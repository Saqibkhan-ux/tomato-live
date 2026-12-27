// Load test using only the public API.
// BASE_URL=http://localhost:3000 ORDERS=200 RIDERS=100 npm run simulate
import { createHmac, randomUUID } from "node:crypto";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const SECRET = process.env.PAYMENT_WEBHOOK_SECRET ?? "whsec_aiopen_r2_test";
const ORDERS = Number(process.env.ORDERS ?? 200), RIDERS = Number(process.env.RIDERS ?? 100);
const SPREAD_MS = Number(process.env.SPREAD_SECONDS ?? 120) * 1000;
const near = { lat: 26.85, lng: 80.95 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let errors = 0;
const mine = new Set<string>(); // orders created by this run

async function call(path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) {
  try {
    const res = await fetch(BASE + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }), ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    if (res.status >= 500) errors++;
    return { ok: res.ok, data: (await res.json()) as any };
  } catch {
    errors++;
    return { ok: false, data: {} as any };
  }
}

async function main() {
  const actors = (await call("/api/eval/actors", undefined, { riders: RIDERS, restaurants: 10, customers: 20, near, rider_capacity: 2 })).data;
  if (!actors.riders) throw new Error("Could not create actors. Is ENABLE_EVAL_HOOKS=true?");

  const assigned = new Map<string, Set<string>>(); // order -> riders whose accept succeeded
  const load = new Map<string, number>();
  let delivered = 0, maxLoad = 0, stop = false;

  async function deliver(rider: any, orderId: string) {
    await sleep(3000);
    await call(`/api/orders/${orderId}/status`, rider.token, { status: "PICKED_UP" });
    await sleep(5000);
    load.set(rider.id, load.get(rider.id)! - 1); // before the request: the slot frees once the server commits
    if ((await call(`/api/orders/${orderId}/status`, rider.token, { status: "DELIVERED" })).ok && mine.has(orderId)) delivered++;
  }

  async function ride(rider: any) {
    let lat = near.lat + (Math.random() - 0.5) * 0.02, lng = near.lng + (Math.random() - 0.5) * 0.02, tick = 0;
    while (!stop) {
      if (tick++ % 5 === 0) {
        lat += (Math.random() - 0.5) * 0.001; lng += (Math.random() - 0.5) * 0.001;
        await call(`/api/riders/${rider.id}/location`, rider.token, { lat, lng });
      }
      for (const o of (await call(`/api/riders/${rider.id}/offers`, rider.token)).data.offers ?? []) {
        if (!(await call(`/api/riders/${rider.id}/offers/${o.offer_id}/accept`, rider.token, {})).ok) continue;
        assigned.set(o.order_id, (assigned.get(o.order_id) ?? new Set()).add(rider.id));
        load.set(rider.id, (load.get(rider.id) ?? 0) + 1);
        maxLoad = Math.max(maxLoad, load.get(rider.id)!);
        void deliver(rider, o.order_id);
      }
      await sleep(1000);
    }
  }

  async function order(i: number) {
    await sleep((SPREAD_MS / ORDERS) * i);
    const customer = actors.customers[i % 20], restaurant = actors.restaurants[i % 10];
    const o = (await call("/api/orders", customer.token,
      { restaurant_id: restaurant.id, items: [{ name: "Thali", qty: 1, price: 150 }] }, { "idempotency-key": randomUUID() })).data;
    mine.add(o.id);
    const raw = JSON.stringify({ id: randomUUID(), type: "payment.succeeded", data: { order_id: o.id, amount: o.total } });
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex");
    await call("/api/payments/webhook", undefined, raw, { "x-signature": `t=${t},v1=${sig}` });
    await call(`/api/orders/${o.id}/status`, restaurant.token, { status: "ACCEPTED" });
    await call(`/api/orders/${o.id}/status`, restaurant.token, { status: "READY" });
  }

  const started = Date.now();
  const riders = actors.riders.map(ride);
  await Promise.all(Array.from({ length: ORDERS }, (_, i) => order(i)));
  while (delivered < ORDERS && Date.now() - started < SPREAD_MS + 90_000) await sleep(1000);
  stop = true;
  await Promise.all(riders);

  const doubles = [...assigned.values()].filter((s) => s.size > 1).length;
  console.log({ orders: ORDERS, assigned: [...assigned.keys()].filter((id) => mine.has(id)).length, delivered, doubleAssignments: doubles, maxRiderLoad: maxLoad,
    serverOrNetworkErrors: errors, seconds: Math.round((Date.now() - started) / 1000) });
  process.exit(doubles === 0 && maxLoad <= 2 && delivered === ORDERS ? 0 : 1);
}
main();
