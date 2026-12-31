import { and, eq, lt, or, sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import { Agent, request } from "undici";
import type { SecretBox } from "./crypto.ts";
import type { Db } from "./db/client.ts";
import {
  attempts,
  type Delivery,
  deliveries,
  type Endpoint,
  endpoints,
  events,
  workspaces,
} from "./db/schema.ts";
import { newId } from "./ids.ts";
import { type DeliveryJob, type DeliveryQueue, enqueue } from "./queue.ts";
import { takeToken } from "./rate-limit.ts";
import { backoffMs, parseRetryAfter, policyFor } from "./retry.ts";
import { signedHeaders } from "./signing.ts";
import { assertAllowedUrl, isReceiverUrl, publicOnlyLookup, type TargetPolicy } from "./targets.ts";

const REQUEST_TIMEOUT_MS = 15_000;
/** Longer than the request timeout, so a lease only expires when its worker is really gone. */
const LEASE_MS = 60_000;
const MAX_RESPONSE_BYTES = 4_096;
/** An endpoint that dead-letters this many deliveries in a row is switched off. */
const DISABLE_AFTER_DEAD = 10;
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

export interface DeliverContext {
  db: Db;
  redis: Redis;
  queue: DeliveryQueue;
  secrets: SecretBox;
  targets: TargetPolicy;
}

export type DeliverOutcome =
  | { result: "delivered" | "retrying" | "dead" | "stale" }
  | { result: "rate_limited"; waitMs: number };

interface Response {
  statusCode?: number;
  error?: string;
  body?: string;
  retryAfterMs?: number | undefined;
}

const guardedAgent = new Agent({ connect: { lookup: publicOnlyLookup, timeout: 5_000 } });
const plainAgent = new Agent({ connect: { timeout: 5_000 } });

/** Makes one attempt at one delivery. Never throws for a receiver's failure, only for ours. */
export async function deliver(ctx: DeliverContext, job: DeliveryJob): Promise<DeliverOutcome> {
  const { db } = ctx;
  const [found] = await db
    .select({
      delivery: deliveries,
      endpoint: endpoints,
      event: events,
      workspaceKind: workspaces.kind,
    })
    .from(deliveries)
    .innerJoin(endpoints, eq(endpoints.id, deliveries.endpointId))
    .innerJoin(events, eq(events.id, deliveries.eventId))
    .innerJoin(workspaces, eq(workspaces.id, deliveries.workspaceId))
    .where(eq(deliveries.id, job.deliveryId));
  if (!found || found.delivery.attemptCount !== job.attempt - 1) return { result: "stale" };
  const { endpoint, event } = found;

  // Checked before claiming, so that waiting for a slot does not use up an attempt.
  if (endpoint.enabled) {
    const waitMs = await takeToken(ctx.redis, `endpoint:${endpoint.id}`, endpoint.ratePerSecond);
    if (waitMs > 0) return { result: "rate_limited", waitMs };
  }

  const delivery = await claim(db, job);
  if (!delivery) return { result: "stale" };

  if (!endpoint.enabled) {
    const closed = await db
      .update(deliveries)
      .set({
        status: "dead",
        lastError: "Endpoint is disabled",
        completedAt: new Date(),
        nextAttemptAt: null,
        leaseExpiresAt: null,
      })
      .where(stillOurs(delivery))
      .returning({ id: deliveries.id });
    return { result: closed.length ? "dead" : "stale" };
  }

  const startedAt = new Date();
  const start = performance.now();
  const response = await send(ctx, endpoint, event.id, {
    type: event.type,
    timestamp: event.createdAt.toISOString(),
    data: event.payload,
  });
  const durationMs = Math.round(performance.now() - start);
  const ok = response.statusCode !== undefined && isSuccess(response.statusCode);

  const next = planNext(delivery, found.workspaceKind, response, ok);
  const saved = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(deliveries)
      .set({ ...next, attemptCount: job.attempt, leaseExpiresAt: null })
      .where(stillOurs(delivery))
      .returning();
    if (!updated) return undefined;
    await tx.insert(attempts).values({
      id: newId("att"),
      deliveryId: delivery.id,
      workspaceId: delivery.workspaceId,
      number: job.attempt,
      ok,
      statusCode: response.statusCode ?? null,
      error: response.error ?? null,
      responseBody: response.body ?? null,
      durationMs,
      startedAt,
    });
    await updateEndpointHealth(tx, endpoint.id, updated.status, response.statusCode);
    return updated;
  });
  if (!saved) return { result: "stale" };
  if (saved.status === "pending") {
    await enqueue(ctx.queue, [saved]);
    return { result: "retrying" };
  }
  return { result: saved.status === "delivered" ? "delivered" : "dead" };
}

const isSuccess = (code: number) => code >= 200 && code < 300;

/**
 * Takes the delivery if this attempt is still the one to make. Only one worker can win, because
 * the update rechecks the status and the attempt number under the row lock.
 */
async function claim(db: Db, job: DeliveryJob): Promise<Delivery | undefined> {
  const now = new Date();
  const [row] = await db
    .update(deliveries)
    .set({ status: "sending", leaseExpiresAt: new Date(now.getTime() + LEASE_MS) })
    .where(
      and(
        eq(deliveries.id, job.deliveryId),
        eq(deliveries.attemptCount, job.attempt - 1),
        or(
          eq(deliveries.status, "pending"),
          and(eq(deliveries.status, "sending"), lt(deliveries.leaseExpiresAt, now)),
        ),
      ),
    )
    .returning();
  return row;
}

/** The lease timestamp acts as a fencing token: if another worker took over, it has changed. */
const stillOurs = (delivery: Delivery) =>
  and(
    eq(deliveries.id, delivery.id),
    eq(deliveries.status, "sending"),
    eq(deliveries.leaseExpiresAt, delivery.leaseExpiresAt as Date),
  );

function planNext(
  delivery: Delivery,
  kind: "standard" | "demo",
  response: Response,
  ok: boolean,
): Partial<Delivery> {
  if (ok) {
    return { status: "delivered", completedAt: new Date(), nextAttemptAt: null, lastError: null };
  }
  const made = delivery.attemptCount + 1;
  const lastError = response.error ?? `HTTP ${response.statusCode}`;
  // 410 Gone is the receiver saying "stop", so retrying would only be noise.
  if (response.statusCode === 410 || made >= delivery.attemptLimit) {
    return { status: "dead", completedAt: new Date(), nextAttemptAt: null, lastError };
  }
  const wait = Math.max(
    backoffMs(policyFor(kind), made - delivery.replayedAtAttempt),
    Math.min(response.retryAfterMs ?? 0, MAX_RETRY_AFTER_MS),
  );
  return { status: "pending", nextAttemptAt: new Date(Date.now() + wait), lastError };
}

async function updateEndpointHealth(
  tx: Pick<Db, "update">,
  endpointId: string,
  status: Delivery["status"],
  statusCode: number | undefined,
) {
  if (status === "delivered") {
    await tx
      .update(endpoints)
      .set({ consecutiveDead: 0 })
      .where(and(eq(endpoints.id, endpointId), sql`${endpoints.consecutiveDead} > 0`));
  } else if (status === "dead") {
    const gone = statusCode === 410;
    const failing = sql`${endpoints.consecutiveDead} + 1 >= ${DISABLE_AFTER_DEAD}`;
    await tx
      .update(endpoints)
      .set({
        consecutiveDead: sql`${endpoints.consecutiveDead} + 1`,
        enabled: gone ? false : sql`${endpoints.enabled} and not (${failing})`,
        disabledReason: gone
          ? "Receiver answered 410 Gone"
          : sql`case when ${failing} then ${`${DISABLE_AFTER_DEAD} deliveries in a row failed`} else ${endpoints.disabledReason} end`,
      })
      .where(eq(endpoints.id, endpointId));
  }
}

async function send(
  ctx: DeliverContext,
  endpoint: Endpoint,
  eventId: string,
  message: { type: string; timestamp: string; data: unknown },
): Promise<Response> {
  const body = JSON.stringify(message);
  const secrets = [ctx.secrets.open(endpoint.secretCiphertext)];
  if (
    endpoint.previousSecretCiphertext &&
    endpoint.previousSecretExpiresAt &&
    endpoint.previousSecretExpiresAt > new Date()
  ) {
    secrets.push(ctx.secrets.open(endpoint.previousSecretCiphertext));
  }

  try {
    // Checked on every send, not just on creation, because the policy can tighten later.
    assertAllowedUrl(endpoint.url, ctx.targets);
    const trusted = ctx.targets.allowPrivate || isReceiverUrl(endpoint.url, ctx.targets);
    // undici does not follow redirects by default. A redirect could point anywhere.
    const res = await request(endpoint.url, {
      method: "POST",
      dispatcher: trusted ? plainAgent : guardedAgent,
      headers: {
        "content-type": "application/json",
        "user-agent": "webhook-delivery-service/1.0",
        ...signedHeaders(secrets, eventId, Math.floor(Date.now() / 1000), body),
      },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const retryAfter = res.headers["retry-after"];
    return {
      statusCode: res.statusCode,
      body: await readPrefix(res.body),
      retryAfterMs: parseRetryAfter(Array.isArray(retryAfter) ? retryAfter[0] : retryAfter),
    };
  } catch (err) {
    return { error: describe(err) };
  }
}

/** Keeps the start of the response for debugging. A huge body must not fill memory or disk. */
async function readPrefix(stream: AsyncIterable<Buffer>): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_RESPONSE_BYTES) break;
  }
  // Postgres text cannot hold NUL bytes.
  return Buffer.concat(chunks)
    .subarray(0, MAX_RESPONSE_BYTES)
    .toString("utf8")
    .replaceAll("\0", "");
}

function describe(err: unknown): string {
  if (!(err instanceof Error)) return "Request failed";
  if (err.name === "TimeoutError") return `No response within ${REQUEST_TIMEOUT_MS / 1000}s`;
  const code = (err as NodeJS.ErrnoException).code;
  const text = err.message || code || "Request failed";
  return code && !text.includes(code) ? `${code}: ${text}` : text;
}
