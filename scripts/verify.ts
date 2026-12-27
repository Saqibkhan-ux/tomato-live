// Checks M1-M7 against a running deployment. Takes about 2 minutes.
// BASE_URL=https://your-app.onrender.com npx tsx verify.ts
// Optional: ADMIN_EMAIL and ADMIN_PASSWORD to check ops delay reasons.
import { createHmac, randomUUID } from "node:crypto";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const SECRET = "whsec_aiopen_r2_test";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  -> " + JSON.stringify(detail)}`);
};

async function call(path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(BASE + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
}
// a random spot per run, so riders from other tests don't interfere
const spot = () => ({ lat: Math.random() * 100 - 50, lng: Math.random() * 300 - 150 });
const actorsAt = async (near: object, riders: number) =>
  (await call("/api/eval/actors", undefined, { riders, restaurants: 1, customers: 1, near, rider_capacity: 1 })).data;
const pay = (order: any, id: string, secret = SECRET, t = Math.floor(Date.now() / 1000)) => {
  const raw = JSON.stringify({ id, type: "payment.succeeded", data: { order_id: order.id, amount: order.total } });
  const sig = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return call("/api/payments/webhook", undefined, raw, { "x-signature": `t=${t},v1=${sig}` });
};
const newOrder = (a: any, key: string) => call("/api/orders", a.customers[0].token,
  { restaurant_id: a.restaurants[0].id, items: [{ name: "Dosa", qty: 1, price: 120 }] }, { "idempotency-key": key });
const move = (order: any, status: string, token: string) => call(`/api/orders/${order.id}/status`, token, { status });
const offers = async (r: any) => (await call(`/api/riders/${r.id}/offers`, r.token)).data.offers ?? [];
async function waitOffer(riders: any[], seconds: number) {
  for (let i = 0; i < seconds; i++, await sleep(1000))
    for (const rider of riders) {
      const [o] = await offers(rider);
      if (o) return { rider, ...o };
    }
}
const accept = (o: any) => call(`/api/riders/${o.rider.id}/offers/${o.offer_id}/accept`, o.rider.token, {});

async function main() {
  const near = spot();
  const a = await actorsAt(near, 2);
  if (!a.riders) return check("eval actors", false, a);
  const [customer] = a.customers, [restaurant] = a.restaurants;

  const noToken = await call(`/api/orders/${randomUUID()}`);
  check("M1 no token gives 401", noToken.status === 401 && !!noToken.data.error?.code, noToken);
  const wrongRole = await call("/api/orders", restaurant.token, {});
  check("M1 wrong role gives 403", wrongRole.status === 403, wrongRole);
  const bad = await call("/api/orders", customer.token, { items: [] }, { "idempotency-key": "x" });
  check("M1 bad input gives 400", bad.status === 400 && !!bad.data.error?.code, bad);

  const key = randomUUID();
  const [first, second] = await Promise.all([newOrder(a, key), newOrder(a, key)]);
  const order = first.data;
  check("M2 same Idempotency-Key makes one order", !!order.id && order.id === second.data.id, [first, second]);
  check("M2 illegal transition rejected", (await move(order, "DELIVERED", a.riders[0].token)).status >= 400);

  const stream = fetch(`${BASE}/api/orders/${order.id}/track?token=${customer.token}`,
    { signal: AbortSignal.timeout(100_000) }).then((r) => r.text()).catch((e) => String(e));

  check("M6 cannot accept before payment", (await move(order, "ACCEPTED", restaurant.token)).status === 409);
  const event = randomUUID();
  check("M6 forged signature rejected", (await pay(order, event, "wrong")).status === 401);
  check("M6 old timestamp rejected", (await pay(order, event, SECRET, 1000)).status === 401);
  const paid = await pay(order, event);
  check("M6 valid payment accepted", paid.status === 200, paid);
  check("M6 replay rejected", (await pay(order, event)).status === 409);

  const ask = await call("/api/support/ask", customer.token, { question: "Where is my order?", order_id: order.id });
  check("M7 answer uses the real status", ask.status === 200 && ask.data.status === "PLACED", ask);
  check("M7 answered by Gemini", ask.data.source === "gemini", ask.data);

  for (const r of a.riders) await call(`/api/riders/${r.id}/location`, r.token, near);
  await move(order, "ACCEPTED", restaurant.token);
  await move(order, "READY", restaurant.token);
  const offer = await waitOffer(a.riders, 10);
  check("M4 READY order is offered within 10s", !!offer);
  if (offer) {
    console.log("      waiting 32s to test a late accept...");
    await sleep(32_000);
    check("M4 late accept rejected", (await accept(offer)).status === 409);
    const other = a.riders.filter((r: any) => r.id !== offer.rider.id);
    for (const r of other) await call(`/api/riders/${r.id}/location`, r.token, near);
    const next = await waitOffer(other, 15);
    check("M4 offer moves to the next rider", !!next);
    if (next) {
      check("M4 accept works", (await accept(next)).status === 200);
      await call(`/api/riders/${next.rider.id}/location`, next.rider.token, { lat: near.lat + 0.002, lng: near.lng });
      await sleep(2500);
      await move(order, "PICKED_UP", next.rider.token);
      await move(order, "DELIVERED", next.rider.token);
      const text = await stream;
      const missing = ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED"].filter((s) => !text.includes(`"status":"${s}"`));
      check("M5 stream has every status", !missing.length, missing);
      check("M5 stream has rider location and ETA", /"rider_location":\{"lat"/.test(text) && /"eta_seconds":\d/.test(text));
    }
  }

  const near2 = spot(), b = await actorsAt(near2, 1);
  const [rider] = b.riders;
  await call(`/api/riders/${rider.id}/location`, rider.token, near2);
  console.log("      waiting 65s to test offline riders...");
  await sleep(65_000);
  const o2 = (await newOrder(b, randomUUID())).data;
  await pay(o2, randomUUID());
  await move(o2, "ACCEPTED", b.restaurants[0].token);
  await move(o2, "READY", b.restaurants[0].token);
  await sleep(5000);
  check("M3 silent rider gets no offer", (await offers(rider)).length === 0);
  await call(`/api/riders/${rider.id}/location`, rider.token, near2);
  check("M3 rider is offered again after a ping", !!(await waitOffer([rider], 10)));

  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = process.env;
  if (email && password) {
    const admin = await call("/api/auth/login", undefined, { email, password });
    const delays = await call("/api/support/delays", admin.data.token);
    check("M7 ops delay reasons", delays.status === 200 && Array.isArray(delays.data.orders), delays);
  } else console.log("SKIP  M7 ops delay reasons (set ADMIN_EMAIL and ADMIN_PASSWORD)");
}

main()
  .catch((e) => check("script finished", false, String(e)))
  .finally(() => { console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed"); process.exit(failed ? 1 : 0); });
