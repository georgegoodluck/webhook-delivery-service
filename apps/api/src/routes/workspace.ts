import { attempts, deliveries, deliveryStatus } from "@webhooks/core";
import { and, count, eq, gte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../app.ts";

const WINDOWS = {
  "1h": { bucketMs: 60_000, buckets: 60 },
  "24h": { bucketMs: 30 * 60_000, buckets: 48 },
};
const statsQuery = z.object({ window: z.enum(["1h", "24h"]).default("1h") });

export const workspaceRoutes = (ctx: AppContext) => async (app: FastifyInstance) => {
  const { db } = ctx;

  app.get("/v1/workspace", async ({ workspace }) => ({
    id: workspace.id,
    name: workspace.name,
    kind: workspace.kind,
    expiresAt: workspace.expiresAt,
  }));

  app.get("/v1/stats", async ({ workspace, query }) => {
    const { window } = statsQuery.parse(query);
    const { bucketMs, buckets } = WINDOWS[window];
    const firstBucket = (Math.floor(Date.now() / bucketMs) - buckets + 1) * bucketMs;
    const since = new Date(firstBucket);
    const recent = and(eq(attempts.workspaceId, workspace.id), gte(attempts.startedAt, since));
    const bucket = sql<number>`floor((extract(epoch from ${attempts.startedAt}) * 1000 - ${firstBucket}::bigint) / ${bucketMs}::bigint)::int`;

    const [statuses, series, [latency]] = await Promise.all([
      db
        .select({ status: deliveries.status, n: count() })
        .from(deliveries)
        .where(eq(deliveries.workspaceId, workspace.id))
        .groupBy(deliveries.status),
      db
        .select({
          bucket,
          ok: sql<number>`count(*) filter (where ${attempts.ok})::int`,
          failed: sql<number>`count(*) filter (where not ${attempts.ok})::int`,
        })
        .from(attempts)
        .where(recent)
        .groupBy(sql`1`),
      db
        .select({
          p50: sql<
            number | null
          >`percentile_cont(0.5) within group (order by ${attempts.durationMs})`,
          p95: sql<
            number | null
          >`percentile_cont(0.95) within group (order by ${attempts.durationMs})`,
        })
        .from(attempts)
        .where(recent),
    ]);

    const byBucket = new Map(series.map((s) => [s.bucket, s]));
    const byStatus = new Map(statuses.map((s) => [s.status, s.n]));
    return {
      window,
      bucketMs,
      statuses: Object.fromEntries(deliveryStatus.enumValues.map((s) => [s, byStatus.get(s) ?? 0])),
      latencyMs: { p50: latency?.p50 ?? null, p95: latency?.p95 ?? null },
      series: Array.from({ length: buckets }, (_, i) => ({
        at: new Date(firstBucket + i * bucketMs),
        ok: byBucket.get(i)?.ok ?? 0,
        failed: byBucket.get(i)?.failed ?? 0,
      })),
    };
  });
};
