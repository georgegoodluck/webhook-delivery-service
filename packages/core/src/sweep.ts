import { and, asc, eq, isNotNull, lt, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { deliveries, workspaces } from "./db/schema.ts";
import { type DeliveryQueue, enqueue } from "./queue.ts";

/**
 * Repairs what a crash can leave behind. Safe to run on every worker at once: jobs are
 * deduplicated by id and claims are fenced by attempt number.
 */
export async function sweep(
  db: Db,
  queue: DeliveryQueue,
  { graceMs = 10_000, limit = 1000, now = new Date() } = {},
) {
  // 1. A worker died mid-request. Its attempt was never recorded, so make it again.
  const reclaimed = await db
    .update(deliveries)
    .set({ status: "pending", nextAttemptAt: now, leaseExpiresAt: null })
    .where(and(eq(deliveries.status, "sending"), lt(deliveries.leaseExpiresAt, now)))
    .returning();
  await enqueue(queue, reclaimed);

  // 2. Rows that are due but may have no job: Redis lost data, or a process died before queueing.
  const overdue = await db
    .select()
    .from(deliveries)
    .where(
      and(
        eq(deliveries.status, "pending"),
        lt(deliveries.nextAttemptAt, new Date(now.getTime() - graceMs)),
      ),
    )
    .orderBy(asc(deliveries.nextAttemptAt))
    .limit(limit);
  await enqueue(queue, overdue);

  return { reclaimed: reclaimed.length, overdue: overdue.length };
}

export async function deleteExpiredWorkspaces(db: Db): Promise<number> {
  const rows = await db
    .delete(workspaces)
    .where(and(isNotNull(workspaces.expiresAt), lt(workspaces.expiresAt, sql`now()`)))
    .returning({ id: workspaces.id });
  return rows.length;
}
