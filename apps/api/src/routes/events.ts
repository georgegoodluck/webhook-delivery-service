import { events, publishEvent, takeToken } from "@webhooks/core";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../app.ts";
import { ApiError } from "../errors.ts";
import { eventType } from "./endpoints.ts";

const MAX_DEMO_EVENTS = 500;

const publishBody = z.object({
  type: eventType,
  data: z.record(z.string(), z.unknown()),
  endpointId: z.string().optional(),
});
const idempotencyKey = z.string().min(1).max(200).optional();

export const eventRoutes = (ctx: AppContext) => async (app: FastifyInstance) => {
  app.post("/v1/events", async (req, reply) => {
    const { workspace } = req;
    const body = publishBody.parse(req.body);
    const key = idempotencyKey.parse(req.headers["idempotency-key"]);

    // Without Redis there is no limit to check. Accepting the event matters more: Postgres
    // keeps it, and the sweeper queues it once Redis is back.
    const waitMs = await takeToken(
      ctx.redis,
      `publish:${workspace.id}`,
      workspace.publishRatePerSecond,
    ).catch(() => 0);
    if (waitMs > 0) {
      throw new ApiError(429, "rate_limited", "Too many events. Slow down and retry.", {
        "retry-after": String(Math.ceil(waitMs / 1000)),
      });
    }
    if (
      workspace.kind === "demo" &&
      (await ctx.db.$count(events, eq(events.workspaceId, workspace.id))) >= MAX_DEMO_EVENTS
    ) {
      throw new ApiError(409, "limit_reached", `A demo can send ${MAX_DEMO_EVENTS} events`);
    }

    const result = await publishEvent(ctx.db, ctx.queue, workspace, {
      ...body,
      idempotencyKey: key,
    });
    if (result.outcome === "key_conflict") {
      throw new ApiError(
        409,
        "idempotency_conflict",
        "This Idempotency-Key was already used for a different event",
      );
    }
    return reply
      .status(result.outcome === "created" ? 202 : 200)
      .header("idempotent-replayed", String(result.outcome === "duplicate"))
      .send({
        id: result.event.id,
        type: result.event.type,
        createdAt: result.event.createdAt,
        deliveryCount: result.deliveryCount,
      });
  });
};
