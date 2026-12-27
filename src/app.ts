import express from "express";
import swaggerUi from "swagger-ui-express";
import { auth, requireRole } from "./auth";
import { config } from "./config";
import { db } from "./db";
import { AppError, errorHandler } from "./errors";
import { evalHooks } from "./eval";
import { orders } from "./orders";
import { payments } from "./payments";
import { riders } from "./riders";
import { support } from "./support";
import { track } from "./tracking";
import { openapi } from "./openapi";

export const app = express();
app.set("trust proxy", 1); // real client IP behind the host's proxy
// keep the raw bytes: the payment webhook signature is computed over them
app.use(express.json({ verify: (req, _res, buf) => { (req as any).rawBody = buf; } }));

app.get("/health", async (_req, res) => { await db.query("SELECT 1"); res.json({ ok: true }); });
app.get("/", (_req, res) => res.redirect("/docs"));
app.use("/docs", swaggerUi.serve, swaggerUi.setup(openapi));
app.use("/api/auth", auth);
// EventSource can't send headers, so the stream also accepts ?token=
app.get("/api/orders/:id/track", (req, _res, next) => {
  if (!req.headers.authorization && typeof req.query.token === "string") req.headers.authorization = `Bearer ${req.query.token}`;
  next();
}, requireRole("customer", "restaurant", "rider", "admin"), track);
app.use("/api/orders", orders);
app.use("/api/support", support);
app.use("/api/payments", payments);
app.use("/api/riders", riders);
app.get("/api/me", requireRole("customer", "restaurant", "rider", "admin"), async (_req, res) => {
  const { rows } = await db.query("SELECT id,role,email FROM users WHERE id=$1", [res.locals.user.id]);
  if (!rows[0]) throw new AppError(404, "NOT_FOUND", "User not found");
  res.json(rows[0]);
});
if (config.evalHooks) app.use("/api/eval", evalHooks);
app.use(() => { throw new AppError(404, "NOT_FOUND", "Route not found"); });
app.use(errorHandler);
