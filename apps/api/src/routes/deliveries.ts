import {
  attempts,
  deliveries,
  deliveryStatus,
  endpoints,
  events,
  replayDeliveries,
} from "@webhooks/core";
import { and, asc, desc, eq, inArray, lt } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../app.ts";
import { ApiError, notFound } from "../errors.ts";

const listQuery = z.object({
  status: z.enum(deliveryStatus.enumValues).optional(),
  endpointId: z.string().optional(),
  before: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const idParams = z.object({ id: z.string() });

export const deliveryRoutes = (ctx: AppContext) => async (app: FastifyInstance) => {
  const { db } = ctx;

  const columns = {
    id: deliveries.id,
    status: deliveries.status,
    attemptCount: deliveries.attemptCount,
    attemptLimit: deliveries.attemptLimit,
    nextAttemptAt: deliveries.nextAttemptAt,
    completedAt: deliveries.completedAt,
    lastError: deliveries.lastError,
    createdAt: deliveries.createdAt,
    event: { id: events.id, type: events.type },
    endpoint: { id: endpoints.id, url: endpoints.url, description: endpoints.description },
  };

  app.get("/v1/deliveries", async (req) => {
    const q = listQuery.parse(req.query);
    const rows = await db
      .select(columns)
      .from(deliveries)
      .innerJoin(events, eq(events.id, deliveries.eventId))
      .innerJoin(endpoints, eq(endpoints.id, deliveries.endpointId))
      .where(
        and(
          eq(deliveries.workspaceId, req.workspace.id),
          q.status && eq(deliveries.status, q.status),
          q.endpointId ? eq(deliveries.endpointId, q.endpointId) : undefined,
          // Ids are time-ordered, so the last id seen is a cursor that new rows cannot shift.
          q.before ? lt(deliveries.id, q.before) : undefined,
        ),
      )
      .orderBy(desc(deliveries.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const tries = page.length
      ? await db
          .select({
            deliveryId: attempts.deliveryId,
            number: attempts.number,
            ok: attempts.ok,
            statusCode: attempts.statusCode,
            startedAt: attempts.startedAt,
          })
          .from(attempts)
          .where(
            inArray(
              attempts.deliveryId,
              page.map((d) => d.id),
            ),
          )
          .orderBy(asc(attempts.number))
      : [];
    const byDelivery = Map.groupBy(tries, (t) => t.deliveryId);
    return {
      data: page.map((d) => ({ ...d, attempts: byDelivery.get(d.id) ?? [] })),
      nextCursor: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null,
    };
  });

  app.get("/v1/deliveries/:id", async (req) => {
    const { id } = idParams.parse(req.params);
    const [row] = await db
      .select({
        ...columns,
        event: {
          id: events.id,
          type: events.type,
          createdAt: events.createdAt,
          payload: events.payload,
          idempotencyKey: events.idempotencyKey,
        },
      })
      .from(deliveries)
      .innerJoin(events, eq(events.id, deliveries.eventId))
      .innerJoin(endpoints, eq(endpoints.id, deliveries.endpointId))
      .where(and(eq(deliveries.id, id), eq(deliveries.workspaceId, req.workspace.id)));
    if (!row) throw notFound("Delivery");
    const tries = await db
      .select({
        number: attempts.number,
        ok: attempts.ok,
        statusCode: attempts.statusCode,
        error: attempts.error,
        responseBody: attempts.responseBody,
        durationMs: attempts.durationMs,
        startedAt: attempts.startedAt,
      })
      .from(attempts)
      .where(eq(attempts.deliveryId, id))
      .orderBy(asc(attempts.number));
    return { ...row, attempts: tries };
  });

  app.post("/v1/deliveries/:id/replay", async (req) => {
    const { id } = idParams.parse(req.params);
    const [row] = await db
      .select({ status: deliveries.status, enabled: endpoints.enabled })
      .from(deliveries)
      .innerJoin(endpoints, eq(endpoints.id, deliveries.endpointId))
      .where(and(eq(deliveries.id, id), eq(deliveries.workspaceId, req.workspace.id)));
    if (!row) throw notFound("Delivery");
    if (!row.enabled) {
      throw new ApiError(409, "endpoint_disabled", "Enable the endpoint before replaying");
    }
    const replayed = await replayDeliveries(db, ctx.queue, req.workspace, { deliveryId: id });
    if (replayed === 0) {
      throw new ApiError(409, "not_dead", "Only failed deliveries can be replayed");
    }
    return { replayed };
  });
};
