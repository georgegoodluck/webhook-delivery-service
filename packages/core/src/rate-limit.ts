import type { Redis } from "ioredis";
import { withTimeout } from "./timeout.ts";

/**
 * Token bucket. Runs as one script so that several workers share a limit without racing, and
 * uses the Redis clock so that their own clocks need not agree.
 * Returns 0 when a token was taken, otherwise the milliseconds until the next one.
 */
const SCRIPT = `
local rate = tonumber(ARGV[1])
local burst = tonumber(ARGV[2])
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local state = redis.call('HMGET', KEYS[1], 'tokens', 'at')
local tokens = tonumber(state[1]) or burst
local at = tonumber(state[2]) or now
tokens = math.min(burst, tokens + math.max(0, now - at) * rate / 1000)
local wait = 0
if tokens >= 1 then tokens = tokens - 1 else wait = math.ceil((1 - tokens) * 1000 / rate) end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'at', now)
redis.call('PEXPIRE', KEYS[1], math.ceil(burst / rate * 1000) + 1000)
return wait
`;

/** Rejects within a second if Redis is down, so that callers can decide what to do instead. */
export async function takeToken(redis: Redis, key: string, rate: number, burst = rate) {
  return Number(await withTimeout(redis.eval(SCRIPT, 1, `rate:${key}`, rate, burst), 1_000));
}
