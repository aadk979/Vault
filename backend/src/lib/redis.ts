import IORedis from 'ioredis';
import { config } from '../config.js';

// BullMQ requires maxRetriesPerRequest: null on its connection.
export const redis = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });

export const bullConnection = { url: config.redisUrl } as const;

/**
 * Fixed-window rate limiter. Returns true if the action is allowed.
 * key e.g. `rl:login:<ip>`; limit per windowSec.
 */
export async function rateLimit(key: string, limit: number, windowSec: number): Promise<boolean> {
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, windowSec);
  return n <= limit;
}
