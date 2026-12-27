import { Queue, Worker } from "bullmq";
import { config } from "./config";
import { db, tx } from "./db";
import { nearbyRiders, removeOffline } from "./locations";
import { bullConnection } from "./redis";

export const OFFER_SECONDS = 30;
let queue: Queue | undefined, worker: Worker | undefined, timer: NodeJS.Timeout | undefined;

export async function enqueueDispatch(orderId: string, delay = 0) {
  await queue?.add("dispatch", { orderId }, { delay, deduplication: delay ? undefined : { id: orderId }, removeOnComplete: true, removeOnFail: 100 });
}

// Safe to run any number of times, in parallel, for the same order
export async function dispatchOrder(orderId: string) {
  const offered = await tx(async (c) => {
    const o = (await c.query(
      `SELECT o.*, r.lat, r.lng FROM orders o JOIN users r ON r.id=o.restaurant_id
       WHERE o.id=$1 FOR UPDATE OF o`, [orderId])).rows[0];
    if (!o || o.status !== "READY" || o.rider_id || o.lat == null) return false;
    await c.query("UPDATE offers SET status='EXPIRED' WHERE order_id=$1 AND status='PENDING' AND expires_at <= clock_timestamp()", [orderId]);
    if ((await c.query("SELECT 1 FROM offers WHERE order_id=$1 AND status='PENDING'", [orderId])).rowCount) return false;

    const nearby = await nearbyRiders(o.lat, o.lng, config.radiusKm);
    // one query narrows the list to the nearest eligible riders, then each is locked and re-checked
    const eligible = (await c.query(
      `SELECT u.id FROM unnest($1::uuid[]) WITH ORDINALITY n(id,pos) JOIN users u ON u.id=n.id
       WHERE u.role='rider'
         AND u.active_orders + (SELECT count(*) FROM offers f WHERE f.rider_id=u.id AND f.status='PENDING' AND f.expires_at > now()) < u.capacity
         AND NOT EXISTS (SELECT 1 FROM offers f WHERE f.rider_id=u.id AND f.order_id=$2 AND f.expires_at > now() - interval '60 seconds')
       ORDER BY n.pos LIMIT 10`, [nearby, orderId])).rows;
    for (const { id: riderId } of eligible) {
      // SKIP LOCKED: never wait for a rider another dispatcher is looking at (no deadlocks)
      const rider = (await c.query(
        "SELECT capacity, active_orders FROM users WHERE id=$1 AND role='rider' FOR NO KEY UPDATE SKIP LOCKED", [riderId])).rows[0];
      if (!rider) continue;
      // pending offers reserve capacity; a rider who just ignored this order waits 60s
      const s = (await c.query(
        `SELECT count(*) FILTER (WHERE status='PENDING' AND expires_at > clock_timestamp())::int AS pending,
                count(*) FILTER (WHERE order_id=$2 AND expires_at > clock_timestamp() - interval '60 seconds')::int AS recent
         FROM offers WHERE rider_id=$1`, [riderId, orderId])).rows[0];
      if (s.recent || rider.active_orders + s.pending >= rider.capacity) continue;
      await c.query(
        `INSERT INTO offers (order_id,rider_id,expires_at)
         VALUES ($1,$2,clock_timestamp() + make_interval(secs => $3))`, [orderId, riderId, OFFER_SECONDS]);
      return true;
    }
    return false;
  });
  if (offered) await enqueueDispatch(orderId, OFFER_SECONDS * 1000 + 100); // timeout check
}

// Safety net: picks up orders with no rider found yet, or whose queue job was lost
async function reconcile() {
  await removeOffline();
  const { rows } = await db.query(
    `SELECT id FROM orders o WHERE status='READY' AND rider_id IS NULL AND NOT EXISTS
       (SELECT 1 FROM offers f WHERE f.order_id=o.id AND f.status='PENDING' AND f.expires_at > now())
     ORDER BY created_at LIMIT 500`);
  for (const r of rows) await enqueueDispatch(r.id);
}

export function startDispatch() {
  queue = new Queue("dispatch", { connection: bullConnection });
  worker = new Worker("dispatch", (job) => dispatchOrder(job.data.orderId), { connection: bullConnection, concurrency: 10 });
  worker.on("failed", (_job, err) => console.error("dispatch failed:", err.message));
  let busy = false;
  timer = setInterval(() => {
    if (busy) return;
    busy = true;
    reconcile().catch((e) => console.error("reconcile:", e.message)).finally(() => { busy = false; });
  }, 2000);
}

export async function stopDispatch() {
  clearInterval(timer);
  await worker?.close();
  await queue?.close();
}
