export interface RetryPolicy {
  attempts: number;
  baseMs: number;
  factor: number;
  capMs: number;
}

/** About 17 hours in total: long enough to outlast a bad deploy or an overnight outage. */
export const STANDARD_POLICY: RetryPolicy = {
  attempts: 9,
  baseMs: 5_000,
  factor: 5,
  capMs: 6 * 60 * 60 * 1000,
};

/** Seconds rather than hours, so someone trying the demo sees the whole lifecycle. */
export const DEMO_POLICY: RetryPolicy = { attempts: 5, baseMs: 2_000, factor: 2, capMs: 30_000 };

export const policyFor = (kind: "standard" | "demo") =>
  kind === "demo" ? DEMO_POLICY : STANDARD_POLICY;

/**
 * Wait after the nth failure (1-based). Jitter of ±20% stops deliveries that failed together,
 * such as during one receiver outage, from all coming back at the same instant.
 */
export function backoffMs(policy: RetryPolicy, failures: number, random = Math.random): number {
  const wait = Math.min(policy.capMs, policy.baseMs * policy.factor ** (failures - 1));
  return Math.round(wait * (0.8 + random() * 0.4));
}

/** Reads Retry-After, given as seconds or as an HTTP date. */
export function parseRetryAfter(value: string | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}
