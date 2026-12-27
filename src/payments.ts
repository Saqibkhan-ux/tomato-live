import { createHmac, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { config } from "./config";
import { tx } from "./db";
import { AppError } from "./errors";

const TOLERANCE_SECONDS = 300;
const event = z.object({
  id: z.string().min(1).max(200),
  type: z.literal("payment.succeeded"),
  data: z.object({ order_id: z.uuid(), amount: z.number() }),
});

function verify(header: string | undefined, raw: Buffer | undefined) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/i.exec(header ?? "");
  if (!m || !raw) throw new AppError(401, "BAD_SIGNATURE", "Missing or malformed signature");
  const expected = createHmac("sha256", config.webhookSecret).update(`${m[1]}.`).update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(m[2], "hex")))
    throw new AppError(401, "BAD_SIGNATURE", "Signature mismatch");
  if (Math.abs(Date.now() / 1000 - Number(m[1])) > TOLERANCE_SECONDS)
    throw new AppError(401, "STALE_SIGNATURE", "Timestamp outside the allowed window");
}

export const payments = Router();
payments.post("/webhook", async (req, res) => {
  verify(req.header("x-signature"), (req as any).rawBody);
  const e = event.parse(req.body);
  await tx(async (c) => {
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [e.data.order_id])).rows[0];
    if (!o) throw new AppError(404, "NOT_FOUND", "Order not found");
    if (e.data.amount !== o.total) throw new AppError(422, "AMOUNT_MISMATCH", "Amount does not match order total");
    if (o.status === "CANCELLED") throw new AppError(409, "ORDER_CANCELLED", "Order is cancelled");
    const fresh = await c.query(
      "INSERT INTO payment_events (id,order_id) VALUES ($1,$2) ON CONFLICT (id) DO NOTHING", [e.id, o.id]);
    if (!fresh.rowCount) throw new AppError(409, "DUPLICATE_EVENT", "Event already processed");
    await c.query("UPDATE orders SET paid_at=COALESCE(paid_at,now()) WHERE id=$1", [o.id]);
  });
  res.json({ received: true });
});
