import { createHash } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireRole, Role } from "./auth";
import { db, tx } from "./db";
import { enqueueDispatch } from "./dispatch";
import { AppError } from "./errors";

const newOrder = z.object({
  restaurant_id: z.uuid(),
  items: z.array(z.object({
    name: z.string().min(1).max(100),
    qty: z.number().int().min(1).max(50).default(1),
    price: z.number().int().min(1).max(100000),
  })).min(1).max(50),
});

export const toOrder = (o: any) => ({
  id: o.id, status: o.status, total: o.total, items: o.items, paid: !!o.paid_at,
  customer_id: o.customer_id, restaurant_id: o.restaurant_id, rider_id: o.rider_id,
});

type Status = "PLACED" | "ACCEPTED" | "READY" | "PICKED_UP" | "DELIVERED" | "CANCELLED";
// from -> to -> roles allowed to make the move
const transitions: Record<Status, Partial<Record<Status, Role[]>>> = {
  PLACED: { ACCEPTED: ["restaurant"], CANCELLED: ["customer", "restaurant", "admin"] },
  ACCEPTED: { READY: ["restaurant"], CANCELLED: ["restaurant", "admin"] },
  READY: { PICKED_UP: ["rider"], CANCELLED: ["admin"] },
  PICKED_UP: { DELIVERED: ["rider"] },
  DELIVERED: {},
  CANCELLED: {},
};

const canSee = (o: any, u: { id: string; role: Role }) =>
  u.role === "admin" || [o.customer_id, o.restaurant_id, o.rider_id].includes(u.id);
const orderId = (raw: unknown) => {
  const r = z.uuid().safeParse(raw);
  if (!r.success) throw new AppError(404, "NOT_FOUND", "Order not found");
  return r.data;
};

export const orders = Router();

orders.post("/", requireRole("customer"), async (req, res) => {
  const key = z.string().min(1).max(200).safeParse(req.headers["idempotency-key"]);
  if (!key.success) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header required");
  const body = newOrder.parse(req.body);
  const hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const total = body.items.reduce((sum, i) => sum + i.qty * i.price, 0);
  const customer = res.locals.user.id;

  const r = await db.query("SELECT 1 FROM users WHERE id=$1 AND role='restaurant'", [body.restaurant_id]);
  if (!r.rowCount) throw new AppError(422, "UNKNOWN_RESTAURANT", "Restaurant not found");

  // The unique (customer_id, idempotency_key) constraint decides who wins a race
  let { rows } = await db.query(
    `INSERT INTO orders (customer_id,restaurant_id,items,total,idempotency_key,request_hash)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (customer_id,idempotency_key) DO NOTHING RETURNING *`,
    [customer, body.restaurant_id, JSON.stringify(body.items), total, key.data, hash],
  );
  if (!rows[0]) {
    ({ rows } = await db.query("SELECT * FROM orders WHERE customer_id=$1 AND idempotency_key=$2", [customer, key.data]));
    if (rows[0].request_hash !== hash)
      throw new AppError(422, "IDEMPOTENCY_KEY_REUSED", "Key was already used with a different body");
  }
  res.status(201).json(toOrder(rows[0]));
});

orders.get("/:id", requireRole("customer", "restaurant", "rider", "admin"), async (req, res) => {
  const { rows } = await db.query("SELECT * FROM orders WHERE id=$1", [orderId(req.params.id)]);
  if (!rows[0] || !canSee(rows[0], res.locals.user)) throw new AppError(404, "NOT_FOUND", "Order not found");
  res.json(toOrder(rows[0]));
});

orders.post("/:id/status", requireRole("customer", "restaurant", "rider", "admin"), async (req, res) => {
  const id = orderId(req.params.id);
  const { status } = z.object({ status: z.enum(["ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"]) }).parse(req.body);
  const user = res.locals.user;

  const updated = await tx(async (c) => {
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!o || !canSee(o, user)) throw new AppError(404, "NOT_FOUND", "Order not found");
    const roles = transitions[o.status as Status][status];
    if (!roles) throw new AppError(409, "ILLEGAL_TRANSITION", `Cannot go from ${o.status} to ${status}`);
    if (!roles.includes(user.role)) throw new AppError(403, "FORBIDDEN", "Your role cannot make this change");
    if (status === "ACCEPTED" && !o.paid_at) throw new AppError(409, "PAYMENT_REQUIRED", "Order is not paid yet");

    const next = (await c.query("UPDATE orders SET status=$2 WHERE id=$1 RETURNING *", [id, status])).rows[0];
    if (status === "CANCELLED" || status === "DELIVERED") {
      await c.query("UPDATE offers SET status='EXPIRED' WHERE order_id=$1 AND status='PENDING'", [id]);
      if (o.rider_id) await c.query("UPDATE users SET active_orders=active_orders-1 WHERE id=$1", [o.rider_id]);
    }
    return next;
  });
  // queued, never dispatched inside the request; the reconciler covers a failed enqueue
  if (status === "READY") enqueueDispatch(id).catch((e) => console.error("enqueue:", e.message));
  res.json(toOrder(updated));
});
