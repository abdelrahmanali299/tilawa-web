// Subscriptions live in one Upstash Redis hash ("tilawa:subs"): field = hash of the push endpoint,
// value = JSON record. Works with the Upstash Redis Marketplace integration on Vercel.
import { Redis } from "@upstash/redis";

const HASH = "tilawa:subs";

// Adapter with the four calls runDuePushes() needs. Takes any object with hset/hget/hkeys/hdel.
export function makeRedisAdapter(redis) {
  return {
    list: async () => (await redis.hkeys(HASH)) || [],
    get: async (key) => {
      const raw = await redis.hget(HASH, key);
      if (raw === null || raw === undefined) return null;
      return typeof raw === "string" ? JSON.parse(raw) : raw;
    },
    set: (key, value) => redis.hset(HASH, { [key]: JSON.stringify(value) }),
    del: (key) => redis.hdel(HASH, key),
  };
}

export function getRedis() {
  return new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
  });
}
