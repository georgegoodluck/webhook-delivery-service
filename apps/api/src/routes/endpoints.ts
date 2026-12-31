import {
  assertAllowedUrl,
  type Endpoint,
  endpoints,
  isReceiverUrl,
  newId,
  newSigningSecret,
  replayDeliveries,
  type Workspace,
} from "@webhooks/core";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../app.ts";
import { ApiError, notFound } from "../errors.ts";

const MAX_ENDPOINTS = 20;
const ROTATION_OVERLAP_MS = 24 * 60 * 60 * 1000;

export const eventType = z
  .string()
  .max(100)
  .regex(/^[a-z0-9_]+(\.[a-z0-9_]+)*$/, "Use lowercase words separated by dots, like invoice.paid");

const fields = z.object({
  url: z.url({ protocol: /^https?$/ }).max(2_000),
  description: z.string().max(200),
  eventTypes: z.array(eventType).max(50),
  ratePerSecond: z.number().int().min(1).max(100),
  enabled: z.boolean(),
});
const createBody = fields.partial({
  description: true,
  eventTypes: true,
  ratePerSecond: true,
  enabled: true,
});
const updateBody = fields.partial();
const idParams = z.object({ id: z.string() });

const present = (e: Endpoint) => ({
  id: e.id,
  url: e.url,
  description: e.description,
  eventTypes: e.eventTypes,
  ratePerSecond: e.ratePerSecond,
  enabled: e.enabled,
  disabledReason: e.disabledReason,
  previousSecretExpiresAt: e.previousSecretExpiresAt,
  createdAt: e.createdAt,
});

export const endpointRoutes = (ctx: AppContext) => async (app: FastifyInstance) => {
  const { db } = ctx;

  const owned = (workspace: Workspace, id: string) =>
    and(eq(endpoints.id, id), eq(endpoints.workspaceId, workspace.id));

  async function find(workspace: Workspace, id: string) {
    const row = await db.query.endpoints.findFirst({ where: owned(workspace, id) });
    if (!row) throw notFound("Endpoint");
    return row;
  }

  function checkUrl(workspace: Workspace, url: string) {
    // Without this, a public demo would let anyone send traffic to any site.
    if (workspace.kind === "demo" && !isReceiverUrl(url, ctx.targets)) {
      throw new ApiError(
        422,
        "blocked_url",
        `Demo workspaces can only send to ${ctx.targets.receiverBaseUrl}/receiver/healthy, /flaky or /down`,
      );
    }
    assertAllowedUrl(url, ctx.targets);
  }

  app.get("/v1/endpoints", async (req) => {
    const rows = await db.query.endpoints.findMany({
      where: eq(endpoints.workspaceId, req.workspace.id),
      orderBy: desc(endpoints.id),
    });
    return { data: rows.map(present) };
  });

  app.post("/v1/endpoints", async (req, reply) => {
    const body = createBody.parse(req.body);
    checkUrl(req.workspace, body.url);
    if (
      (await db.$count(endpoints, eq(endpoints.workspaceId, req.workspace.id))) >= MAX_ENDPOINTS
    ) {
      throw new ApiError(409, "limit_reached", `A workspace can have ${MAX_ENDPOINTS} endpoints`);
    }
    const secret = newSigningSecret();
    const [row] = await db
      .insert(endpoints)
      .values({
        ...body,
        id: newId("ep"),
        workspaceId: req.workspace.id,
        secretCiphertext: ctx.secrets.seal(secret),
      })
      .returning();
    return reply.status(201).send({ ...present(row as Endpoint), secret });
  });

  app.get("/v1/endpoints/:id", async (req) =>
    present(await find(req.workspace, idParams.parse(req.params).id)),
  );

  app.patch("/v1/endpoints/:id", async (req) => {
    const { id } = idParams.parse(req.params);
    const body = updateBody.parse(req.body);
    if (body.url) checkUrl(req.workspace, body.url);
    const current = await find(req.workspace, id);
    if (Object.keys(body).length === 0) return present(current);
    const [row] = await db
      .update(endpoints)
      .set({ ...body, ...(body.enabled ? { disabledReason: null, consecutiveDead: 0 } : {}) })
      .where(owned(req.workspace, id))
      .returning();
    if (!row) throw notFound("Endpoint");
    return present(row);
  });

  app.delete("/v1/endpoints/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const rows = await db
      .delete(endpoints)
      .where(owned(req.workspace, id))
      .returning({ id: endpoints.id });
    if (rows.length === 0) throw notFound("Endpoint");
    return reply.status(204).send();
  });

  app.get("/v1/endpoints/:id/secret", async (req) => {
    const row = await find(req.workspace, idParams.parse(req.params).id);
    return { secret: ctx.secrets.open(row.secretCiphertext) };
  });

  // Both secrets sign for a day, so a receiver can switch over without dropping a delivery.
  app.post("/v1/endpoints/:id/rotate-secret", async (req) => {
    const row = await find(req.workspace, idParams.parse(req.params).id);
    const secret = newSigningSecret();
    const previousSecretExpiresAt = new Date(Date.now() + ROTATION_OVERLAP_MS);
    const updated = await db
      .update(endpoints)
      .set({
        secretCiphertext: ctx.secrets.seal(secret),
        previousSecretCiphertext: row.secretCiphertext,
        previousSecretExpiresAt,
      })
      // Two rotations at once would otherwise lose the secret that receivers still use.
      .where(and(eq(endpoints.id, row.id), eq(endpoints.secretCiphertext, row.secretCiphertext)))
      .returning({ id: endpoints.id });
    if (updated.length === 0) {
      throw new ApiError(409, "conflict", "This secret was just rotated by another request");
    }
    return { secret, previousSecretExpiresAt };
  });

  app.post("/v1/endpoints/:id/replay", async (req) => {
    const row = await find(req.workspace, idParams.parse(req.params).id);
    if (!row.enabled) {
      throw new ApiError(409, "endpoint_disabled", "Enable the endpoint before replaying");
    }
    return {
      replayed: await replayDeliveries(db, ctx.queue, req.workspace, { endpointId: row.id }),
    };
  });
};
