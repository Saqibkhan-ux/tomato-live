import { db } from "./db";

const PROMISE_MINUTES = 45;

// Rule-based and built only from stored timestamps, so ops can trust it
export async function classifyDelay(orderId: string) {
  const o = (await db.query(
    `SELECT o.status, o.paid_at, o.rider_id,
       extract(epoch FROM now()-o.created_at)/60 AS age,
       extract(epoch FROM now()-(SELECT max(at) FROM order_events e WHERE e.order_id=o.id))/60 AS in_status,
       (SELECT count(*)::int FROM offers f WHERE f.order_id=o.id AND f.status<>'ACCEPTED' AND f.expires_at<=now()) AS missed
     FROM orders o WHERE o.id=$1`, [orderId])).rows[0];
  if (!o || o.status === "DELIVERED" || o.status === "CANCELLED") return { late: false, reason: "NOT_APPLICABLE" };
  const mins = Number(o.in_status ?? o.age);
  const reason =
    o.status === "PLACED" && !o.paid_at && mins > 5 ? "PAYMENT_PENDING" :
    o.status === "PLACED" && mins > 5 ? "RESTAURANT_NOT_ACCEPTING" :
    o.status === "ACCEPTED" && mins > 20 ? "KITCHEN_DELAY" :
    o.status === "READY" && !o.rider_id && mins > 3 ? (o.missed ? "RIDERS_NOT_ACCEPTING" : "NO_RIDER_AVAILABLE") :
    o.status === "READY" && o.rider_id && mins > 10 ? "PICKUP_DELAY" :
    o.status === "PICKED_UP" && mins > 30 ? "DELIVERY_DELAY" : "NONE";
  return { late: reason !== "NONE" || Number(o.age) > PROMISE_MINUTES, reason, minutes_in_status: Math.round(mins) };
}
