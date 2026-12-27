import { db } from "./db";
import { etaSeconds, Point } from "./eta";
import { redis } from "./redis";

const point = (lat: number | null, lng: number | null): Point | null => (lat == null || lng == null ? null : { lat, lng });

// Current truth for many orders: one SQL query plus one Redis call
export async function snapshots(ids: string[]) {
  const { rows } = await db.query(
    `SELECT o.id, o.status, o.rider_id, o.paid_at, r.lat AS rlat, r.lng AS rlng, c.lat AS clat, c.lng AS clng,
       (SELECT min(at) FROM order_events e WHERE e.order_id=o.id AND e.status='ACCEPTED') AS accepted_at
     FROM orders o JOIN users r ON r.id=o.restaurant_id JOIN users c ON c.id=o.customer_id
     WHERE o.id = ANY($1::uuid[])`, [ids]);
  const riderIds = rows.map((o) => o.rider_id).filter(Boolean);
  const positions = riderIds.length ? await redis.geopos("riders:geo", ...riderIds) : [];
  const where = new Map(riderIds.map((id, i) => [id, positions[i] ? point(Number(positions[i]![1]), Number(positions[i]![0])) : null]));
  return new Map(rows.map((o) => {
    const done = o.status === "DELIVERED" || o.status === "CANCELLED";
    const rider = done ? null : where.get(o.rider_id) ?? null;
    return [o.id as string, {
      order_id: o.id as string, status: o.status as string, paid: !!o.paid_at, rider_assigned: !!o.rider_id, rider_location: rider,
      eta_seconds: etaSeconds(o.status, o.accepted_at, point(o.rlat, o.rlng), point(o.clat, o.clng), rider),
    }];
  }));
}
