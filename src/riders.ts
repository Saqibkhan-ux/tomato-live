import { Router, Response } from "express";
import { z } from "zod";
import { requireRole } from "./auth";
import { db, tx } from "./db";
import { AppError } from "./errors";
import { savePing } from "./locations";

const self = (res: Response, id: unknown) => {
  if (res.locals.user.id !== id) throw new AppError(403, "FORBIDDEN", "Riders can only act for themselves");
  return res.locals.user.id as string;
};

export const riders = Router();
riders.use("/:id", requireRole("rider"));

riders.post("/:id/location", async (req, res) => {
  const id = self(res, req.params.id);
  const { lat, lng } = z.object({ lat: z.number().min(-85).max(85), lng: z.number().min(-180).max(180) }).parse(req.body);
  await savePing(id, lat, lng); // Redis only: no Postgres write on the hot path
  res.json({ ok: true });
});

riders.get("/:id/offers", async (req, res) => {
  const { rows } = await db.query(
    "SELECT id AS offer_id, order_id FROM offers WHERE rider_id=$1 AND status='PENDING' AND expires_at > now()",
    [self(res, req.params.id)]);
  res.json({ offers: rows });
});

riders.post("/:id/offers/:offerId/accept", async (req, res) => {
  const riderId = self(res, req.params.id);
  const offer = z.uuid().safeParse(req.params.offerId);
  const notFound = new AppError(404, "NOT_FOUND", "Offer not found");
  if (!offer.success) throw notFound;

  const orderId = await tx(async (c) => {
    const found = (await c.query("SELECT order_id FROM offers WHERE id=$1 AND rider_id=$2", [offer.data, riderId])).rows[0];
    if (!found) throw notFound;
    // lock order first: same lock order as dispatch and status changes
    await c.query("SELECT 1 FROM orders WHERE id=$1 FOR UPDATE", [found.order_id]);
    const current = (await c.query("SELECT status, expires_at > clock_timestamp() AS live FROM offers WHERE id=$1", [offer.data])).rows[0];
    if (current.status === "ACCEPTED") return found.order_id; // retry of a successful accept
    if (current.status !== "PENDING" || !current.live) throw new AppError(409, "OFFER_EXPIRED", "Offer is no longer open");
    await c.query("UPDATE offers SET status='ACCEPTED' WHERE id=$1", [offer.data]);
    const order = await c.query(
      "UPDATE orders SET rider_id=$2 WHERE id=$1 AND rider_id IS NULL AND status='READY'", [found.order_id, riderId]);
    if (!order.rowCount) throw new AppError(409, "ORDER_UNAVAILABLE", "Order is no longer available");
    const rider = await c.query(
      "UPDATE users SET active_orders=active_orders+1 WHERE id=$1 AND active_orders < capacity", [riderId]);
    if (!rider.rowCount) throw new AppError(409, "AT_CAPACITY", "You are at capacity");
    return found.order_id;
  });
  res.json({ accepted: true, order_id: orderId });
});
