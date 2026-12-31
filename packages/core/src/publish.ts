import { and, eq, inArray, sql } from "drizzle-orm";
import { sha256 } from "./crypto.ts";
import type { Db } from "./db/client.ts";
import { deliveries, type EventRow, endpoints, events, type Workspace } from "./db/schema.ts";
import { newId } from "./ids.ts";
import { type DeliveryQueue, enqueue } from "./queue.ts";
import { policyFor } from "./retry.ts";
import { withTimeout } from "./timeout.ts";

export interface PublishInput {
  type: string;
  data: unknown;
  idempotencyKey?: string | undefined;
  /** Limit the fan-out to one endpoint, for "send test event". */
  endpointId?: string | undefined;
}

export type PublishResult =
  | { outcome: "created" | "duplicate"; event: EventRow; deliveryCount: number }
  | { outcome: "key_conflict" };

/** JSON with sorted keys, so that key order does not change a fingerprint. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Stores the event and one delivery per matching endpoint in a single transaction, then queues
 * them. The delivery rows double as an outbox: if the process dies before the jobs reach Redis,
 * the sweeper finds the rows and queues them.
 */
export async function publishEvent(
  db: Db,
  queue: DeliveryQueue,
  workspace: Workspace,
  input: PublishInput,
): Promise<PublishResult> {
  const fingerprint = sha256(canonical([input.type, input.data, input.endpointId ?? null]));

  const created = await db.transaction(async (tx) => {
    const [event] = await tx
      .insert(events)
      .values({
        id: newId("evt"),
        workspaceId: workspace.id,
        type: input.type,
        payload: input.data,
        idempotencyKey: input.idempotencyKey ?? null,
        fingerprint,
      })
      .onConflictDoNothing({ target: [events.workspaceId, events.idempotencyKey] })
      .returning();
    if (!event) return null;

    const targets = await tx
      .select({ id: endpoints.id })
      .from(endpoints)
      .where(
        and(
          eq(endpoints.workspaceId, workspace.id),
          eq(endpoints.enabled, true),
          input.endpointId
            ? eq(endpoints.id, input.endpointId)
            : sql`(cardinality(${endpoints.eventTypes}) = 0 or ${input.type} = any(${endpoints.eventTypes}))`,
        ),
      );
    const now = new Date();
    const rows = targets.length
      ? await tx
          .insert(deliveries)
          .values(
            targets.map((target) => ({
              id: newId("dlv"),
              workspaceId: workspace.id,
              eventId: event.id,
              endpointId: target.id,
              attemptLimit: policyFor(workspace.kind).attempts,
              nextAttemptAt: now,
            })),
          )
          .returning()
      : [];
    return { event, rows };
  });

  if (created) {
    await enqueueOrLeaveToSweeper(queue, created.rows);
    return { outcome: "created", event: created.event, deliveryCount: created.rows.length };
  }

  const existing = await db.query.events.findFirst({
    where: and(
      eq(events.workspaceId, workspace.id),
      eq(events.idempotencyKey, input.idempotencyKey ?? ""),
    ),
  });
  if (!existing || existing.fingerprint !== fingerprint) return { outcome: "key_conflict" };
  return {
    outcome: "duplicate",
    event: existing,
    deliveryCount: await db.$count(deliveries, eq(deliveries.eventId, existing.id)),
  };
}

/** Puts dead deliveries back at the start of the retry schedule. Their history is kept. */
export async function replayDeliveries(
  db: Db,
  queue: DeliveryQueue,
  workspace: Workspace,
  filter: { deliveryId: string } | { endpointId: string },
): Promise<number> {
  const match =
    "deliveryId" in filter
      ? eq(deliveries.id, filter.deliveryId)
      : eq(deliveries.endpointId, filter.endpointId);
  const chosen = db
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(and(eq(deliveries.workspaceId, workspace.id), eq(deliveries.status, "dead"), match))
    .limit(1000);
  const rows = await db
    .update(deliveries)
    .set({
      status: "pending",
      attemptLimit: sql`${deliveries.attemptCount} + ${policyFor(workspace.kind).attempts}`,
      replayedAtAttempt: sql`${deliveries.attemptCount}`,
      nextAttemptAt: new Date(),
      completedAt: null,
      lastError: null,
    })
    // Repeating the status check makes two simultaneous replays queue one delivery, not two.
    .where(and(inArray(deliveries.id, chosen), eq(deliveries.status, "dead")))
    .returning();
  await enqueueOrLeaveToSweeper(queue, rows);
  return rows.length;
}

/** The rows are committed, so a Redis outage delays them but must not fail the request. */
async function enqueueOrLeaveToSweeper(
  queue: DeliveryQueue,
  rows: Parameters<typeof enqueue>[1],
): Promise<void> {
  try {
    await withTimeout(enqueue(queue, rows), 2_000);
  } catch (err) {
    console.error("could not queue deliveries, leaving them to the sweeper", err);
  }
}
