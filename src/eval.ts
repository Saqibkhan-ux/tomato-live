import { Router } from "express";
import { z } from "zod";
import { db } from "./db";
import { sign, Role } from "./auth";

const input = z.object({
  riders: z.number().int().min(0).max(1000),
  restaurants: z.number().int().min(0).max(1000),
  customers: z.number().int().min(0).max(1000),
  near: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  rider_capacity: z.number().int().min(1).max(10).default(2),
});

export const evalHooks = Router();
evalHooks.post("/actors", async (req, res) => {
  const b = input.parse(req.body);
  const create = async (role: Role, count: number) => {
    const { rows } = await db.query(
      `INSERT INTO users (role,lat,lng,capacity)
       SELECT $1, $2 + (random()-0.5)*0.02, $3 + (random()-0.5)*0.02, $4
       FROM generate_series(1,$5) RETURNING id`,
      [role, b.near.lat, b.near.lng, b.rider_capacity, count],
    );
    return rows.map((r) => ({ id: r.id as string, token: sign(r.id, role) }));
  };
  res.status(201).json({
    riders: (await create("rider", b.riders)).map((r) => ({ ...r, capacity: b.rider_capacity })),
    restaurants: await create("restaurant", b.restaurants),
    customers: await create("customer", b.customers),
  });
});
