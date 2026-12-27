import { RequestHandler } from "express";
import { AppError } from "./errors";
import { redis } from "./redis";

// Fixed window counter in Redis, keyed by signed-in user, else by IP
export const rateLimit = (name: string, max: number, seconds = 60): RequestHandler => async (req, res, next) => {
  const key = `rl:${name}:${res.locals.user?.id ?? req.ip}`;
  const [[, count]] = (await redis.multi().incr(key).expire(key, seconds, "NX").exec()) as [null, number][];
  if (count > max) throw new AppError(429, "RATE_LIMITED", "Too many requests, try again shortly");
  next();
};
