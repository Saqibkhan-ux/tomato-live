import Redis from "ioredis";
import { config } from "./config";

export const redis = new Redis(config.redisUrl, { lazyConnect: true });

const url = new URL(config.redisUrl);
// BullMQ opens its own connections, so it gets plain options
export const bullConnection = {
  host: url.hostname,
  port: Number(url.port || 6379),
  username: url.username || undefined,
  password: url.password ? decodeURIComponent(url.password) : undefined,
  tls: url.protocol === "rediss:" ? {} : undefined,
  maxRetriesPerRequest: null,
};
