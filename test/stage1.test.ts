import { test, before, after } from "node:test";
import assert from "node:assert";
import { app } from "../src/app";
import { db, migrate } from "../src/db";
import { redis } from "../src/redis";

let base = "", server: ReturnType<typeof app.listen>;
before(async () => {
  await migrate();
  server = app.listen(0);
  base = `http://localhost:${(server.address() as any).port}`;
});
after(async () => { server.close(); redis.disconnect(); await db.end(); });

const post = (path: string, body: unknown) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("eval actors get working tokens with the right role", async () => {
  const res = await post("/api/eval/actors", { riders: 2, restaurants: 1, customers: 1, near: { lat: 26.85, lng: 80.95 }, rider_capacity: 2 });
  assert.equal(res.status, 201);
  const data: any = await res.json();
  assert.equal(data.riders.length, 2);
  assert.equal(data.riders[0].capacity, 2);
  const me: any = await (await fetch(base + "/api/me", { headers: { authorization: `Bearer ${data.riders[0].token}` } })).json();
  assert.equal(me.role, "rider");
});

test("register, login, and consistent errors", async () => {
  const user = { email: `a${Date.now()}@x.com`, password: "password123" };
  assert.equal((await post("/api/auth/register", { ...user, role: "customer" })).status, 201);
  assert.equal((await post("/api/auth/register", { ...user, role: "customer" })).status, 409);
  assert.equal((await post("/api/auth/login", user)).status, 200);
  const bad = await post("/api/auth/register", { ...user, role: "admin" });
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as any).error.code, "VALIDATION_ERROR");
  assert.equal((await fetch(base + "/api/me")).status, 401);
});
