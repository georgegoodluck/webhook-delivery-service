import {
  apiKeys,
  BlockedTargetError,
  type Db,
  type DeliveryQueue,
  type SecretBox,
  sha256,
  type TargetPolicy,
  type Workspace,
  withTimeout,
  workspaces,
} from "@webhooks/core";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { ZodError, z } from "zod";
import { ApiError } from "./errors.ts";
import { deliveryRoutes } from "./routes/deliveries.ts";
import { demoRoutes } from "./routes/demo.ts";
import { endpointRoutes } from "./routes/endpoints.ts";
import { eventRoutes } from "./routes/events.ts";
import { receiverRoutes } from "./routes/receiver.ts";
import { workspaceRoutes } from "./routes/workspace.ts";

declare module "fastify" {
  interface FastifyRequest {
    workspace: Workspace;
  }
}

export interface AppContext {
  db: Db;
  redis: Redis;
  queue: DeliveryQueue;
  secrets: SecretBox;
  targets: TargetPolicy;
}

export async function buildApp(ctx: AppContext, { logger = true } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: logger ? { redact: ["req.headers.authorization"] } : false,
    bodyLimit: 256 * 1024,
    // Only Caddy and the dashboard connect directly. Trust that one hop, and nothing before it.
    trustProxy: (_address, hop) => hop === 0,
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ApiError) {
      return reply
        .status(err.status)
        .headers(err.headers)
        .send({ error: { code: err.code, message: err.message } });
    }
    if (err instanceof ZodError) {
      return reply
        .status(422)
        .send({ error: { code: "invalid_request", message: z.prettifyError(err) } });
    }
    if (err instanceof BlockedTargetError) {
      return reply.status(422).send({ error: { code: "blocked_url", message: err.message } });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    return reply.status(status).send({
      error:
        status >= 500
          ? { code: "internal", message: "Something went wrong on our side" }
          : { code: "bad_request", message: (err as Error).message },
    });
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.status(404).send({ error: { code: "not_found", message: "No such route" } }),
  );

  // Liveness says the process runs. Readiness says it can do its job.
  app.get("/healthz", async () => ({ ok: true }));
  app.get("/readyz", async (_req, reply) => {
    try {
      await Promise.all([ctx.db.execute(sql`select 1`), withTimeout(ctx.redis.ping(), 1_000)]);
      return { ok: true };
    } catch {
      return reply.status(503).send({ ok: false });
    }
  });

  await app.register(receiverRoutes);
  await app.register(demoRoutes(ctx));
  await app.register(async (v1) => {
    v1.addHook("onRequest", async (req) => {
      req.workspace = await authenticate(ctx.db, req.headers.authorization);
    });
    await v1.register(workspaceRoutes(ctx));
    await v1.register(endpointRoutes(ctx));
    await v1.register(eventRoutes(ctx));
    await v1.register(deliveryRoutes(ctx));
  });
  return app;
}

async function authenticate(db: Db, header: string | undefined): Promise<Workspace> {
  const key = header?.match(/^Bearer (\S+)$/i)?.[1];
  const [row] = key
    ? await db
        .select({ workspace: workspaces })
        .from(apiKeys)
        .innerJoin(workspaces, eq(workspaces.id, apiKeys.workspaceId))
        .where(
          and(
            eq(apiKeys.keyHash, sha256(key)),
            isNull(apiKeys.revokedAt),
            or(isNull(workspaces.expiresAt), gt(workspaces.expiresAt, sql`now()`)),
          ),
        )
    : [];
  if (!row) throw new ApiError(401, "unauthorized", "Missing, unknown or expired API key");
  return row.workspace;
}
