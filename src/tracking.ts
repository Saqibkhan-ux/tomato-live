import { Response, RequestHandler } from "express";
import { z } from "zod";
import { db } from "./db";
import { AppError } from "./errors";
import { snapshots } from "./snapshot";

type Sub = { orderId: string; res: Response; lastEvent: number; lastLocation: string; beat: number };
const subs = new Set<Sub>();
let timer: NodeJS.Timeout | undefined, busy = false;

const send = (res: Response, event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

// One loop serves every subscriber, so DB load doesn't grow with the number of viewers
async function tick() {
  const current = [...subs];
  const ids = [...new Set(current.map((s) => s.orderId))];
  if (!ids.length) return;
  const state = await snapshots(ids);
  const events = (await db.query(
    "SELECT id, order_id, status, at FROM order_events WHERE order_id = ANY($1::uuid[]) AND id > $2 ORDER BY id",
    [ids, Math.min(...current.map((s) => s.lastEvent))])).rows;

  for (const s of current) {
    const snap = state.get(s.orderId);
    if (!snap || !subs.has(s)) continue;
    // every status change is replayed in order, even if several happen between ticks
    for (const e of events.filter((e) => e.order_id === s.orderId && Number(e.id) > s.lastEvent)) {
      send(s.res, "status", { order_id: s.orderId, status: e.status, at: e.at });
      s.lastEvent = Number(e.id);
    }
    const location = JSON.stringify([snap.rider_location, snap.eta_seconds]);
    if (location !== s.lastLocation) { send(s.res, "location", snap); s.lastLocation = location; }
    if (snap.status === "DELIVERED" || snap.status === "CANCELLED") { subs.delete(s); s.res.end(); }
    else if (Date.now() - s.beat > 15000) { s.res.write(": ping\n\n"); s.beat = Date.now(); }
  }
}

function loop() {
  timer ??= setInterval(() => {
    if (!subs.size) { clearInterval(timer); timer = undefined; return; }
    if (busy) return;
    busy = true;
    tick().catch((e) => console.error("tracking:", e.message)).finally(() => { busy = false; });
  }, 1000);
}

export const track: RequestHandler = async (req, res) => {
  const id = z.uuid().safeParse(req.params.id);
  const u = res.locals.user;
  const o = id.success ? (await db.query("SELECT customer_id, restaurant_id, rider_id FROM orders WHERE id=$1", [id.data])).rows[0] : undefined;
  if (!o || (u.role !== "admin" && ![o.customer_id, o.restaurant_id, o.rider_id].includes(u.id)))
    throw new AppError(404, "NOT_FOUND", "Order not found");

  const last = (await db.query("SELECT id, status, at FROM order_events WHERE order_id=$1 ORDER BY id DESC LIMIT 1", [id.data])).rows[0];
  const snap = (await snapshots([id.data!])).get(id.data!)!;
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" });
  send(res, "status", { order_id: id.data, status: snap.status, at: last?.at });
  send(res, "location", snap);
  if (snap.status === "DELIVERED" || snap.status === "CANCELLED") return void res.end();

  const sub = { orderId: id.data!, res, lastEvent: Number(last?.id ?? 0), lastLocation: JSON.stringify([snap.rider_location, snap.eta_seconds]), beat: Date.now() };
  subs.add(sub);
  res.on("close", () => subs.delete(sub));
  loop();
};
