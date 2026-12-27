import { redis } from "./redis";

const GEO = "riders:geo";   // latest position per rider
const SEEN = "riders:seen"; // last ping time per rider
export const OFFLINE_AFTER_MS = 60_000;

export async function savePing(riderId: string, lat: number, lng: number) {
  await redis.multi().geoadd(GEO, lng, lat, riderId).zadd(SEEN, Date.now(), riderId).exec();
}

// nearest first, online riders only
export async function nearbyRiders(lat: number, lng: number, radiusKm: number): Promise<string[]> {
  const ids = (await redis.call("GEOSEARCH", GEO, "FROMLONLAT", lng, lat,
    "BYRADIUS", radiusKm, "km", "ASC", "COUNT", 1000)) as string[];
  if (!ids.length) return [];
  const seen = (await redis.call("ZMSCORE", SEEN, ...ids)) as (string | null)[];
  const cutoff = Date.now() - OFFLINE_AFTER_MS;
  return ids.filter((_, i) => Number(seen[i]) >= cutoff);
}

// atomic, so a ping arriving mid-sweep is never lost
export const removeOffline = () => redis.eval(
  `local ids = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', ARGV[1], 'LIMIT', 0, 1000)
   for _, id in ipairs(ids) do redis.call('ZREM', KEYS[1], id); redis.call('ZREM', KEYS[2], id) end
   return #ids`,
  2, GEO, SEEN, Date.now() - OFFLINE_AFTER_MS);
