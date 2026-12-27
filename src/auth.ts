import { Router, RequestHandler } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { config } from "./config";
import { db } from "./db";
import { AppError } from "./errors";
import { rateLimit } from "./ratelimit";

export type Role = "customer" | "restaurant" | "rider" | "admin";
export const sign = (id: string, role: Role) =>
  jwt.sign({ sub: id, role }, config.jwtSecret, { expiresIn: "12h" });

export const requireRole = (...roles: Role[]): RequestHandler => (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer /, "");
  if (!token) throw new AppError(401, "UNAUTHENTICATED", "Bearer token required");
  let user: { sub: string; role: Role };
  try {
    user = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] }) as typeof user;
  } catch {
    throw new AppError(401, "UNAUTHENTICATED", "Invalid or expired token");
  }
  if (!roles.includes(user.role)) throw new AppError(403, "FORBIDDEN", "Not allowed for this role");
  res.locals.user = { id: user.sub, role: user.role };
  next();
};

const credentials = z.object({ email: z.email().toLowerCase(), password: z.string().min(8).max(72) });
export const auth = Router();
auth.use(rateLimit("auth", 30));

auth.post("/register", async (req, res) => {
  const body = credentials.extend({
    role: z.enum(["customer", "restaurant", "rider"]), // admins are seeded from env only
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  }).parse(req.body);
  const { rows } = await db.query(
    `INSERT INTO users (role,email,password_hash,lat,lng) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (email) DO NOTHING RETURNING id`,
    [body.role, body.email, await bcrypt.hash(body.password, 10), body.lat, body.lng],
  );
  if (!rows[0]) throw new AppError(409, "EMAIL_TAKEN", "Email already registered");
  res.status(201).json({ id: rows[0].id, token: sign(rows[0].id, body.role) });
});

auth.post("/login", async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const { rows } = await db.query("SELECT id,role,password_hash FROM users WHERE email=$1", [email]);
  if (!rows[0] || !(await bcrypt.compare(password, rows[0].password_hash)))
    throw new AppError(401, "BAD_CREDENTIALS", "Wrong email or password");
  res.json({ id: rows[0].id, token: sign(rows[0].id, rows[0].role) });
});
