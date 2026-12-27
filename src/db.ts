import { Pool } from "pg";
import bcrypt from "bcryptjs";
import { config } from "./config";

export const db = new Pool({ connectionString: config.databaseUrl, max: 20 });

const schema = `
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN ('customer','restaurant','rider','admin')),
  email text UNIQUE,
  password_hash text,
  lat double precision,
  lng double precision,
  capacity int NOT NULL DEFAULT 2 CHECK (capacity > 0),
  active_orders int NOT NULL DEFAULT 0 CHECK (active_orders >= 0 AND active_orders <= capacity),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES users(id),
  restaurant_id uuid NOT NULL REFERENCES users(id),
  rider_id uuid REFERENCES users(id),
  status text NOT NULL DEFAULT 'PLACED'
    CHECK (status IN ('PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED')),
  items jsonb NOT NULL,
  total int NOT NULL CHECK (total > 0),
  paid_at timestamptz,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  rider_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','EXPIRED')),
  expires_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_offer_per_order ON offers(order_id) WHERE status = 'PENDING';
CREATE TABLE IF NOT EXISTS payment_events (
  id text PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS offers_rider ON offers(rider_id, status);
CREATE INDEX IF NOT EXISTS offers_order ON offers(order_id);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status, created_at);
CREATE TABLE IF NOT EXISTS order_events (
  id bigserial PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id),
  status text NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS order_events_order ON order_events(order_id, id);
CREATE OR REPLACE FUNCTION log_order_status() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO order_events (order_id, status) VALUES (NEW.id, NEW.status);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE OR REPLACE TRIGGER orders_status_log AFTER INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION log_order_status();`;

export async function migrate() {
  await db.query(schema);
  if (config.adminEmail && config.adminPassword) {
    await db.query(
      "INSERT INTO users (role,email,password_hash) VALUES ('admin',$1,$2) ON CONFLICT (email) DO NOTHING",
      [config.adminEmail.toLowerCase(), await bcrypt.hash(config.adminPassword, 10)],
    );
  }
}

export async function tx<T>(fn: (c: import("pg").PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
