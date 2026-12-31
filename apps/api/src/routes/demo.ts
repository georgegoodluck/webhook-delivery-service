import { endpoints, newId, newSigningSecret, takeToken } from "@webhooks/core";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../app.ts";
import { ApiError } from "../errors.ts";
import { createWorkspace } from "../workspaces.ts";

const RECEIVERS = [
  { behaviour: "healthy", description: "Billing (always answers 200)" },
  { behaviour: "flaky", description: "Inventory (fails, then recovers)" },
  { behaviour: "down", description: "Legacy CRM (always fails)" },
];

export const demoRoutes = (ctx: AppContext) => async (app: FastifyInstance) => {
  app.post("/v1/demo", async (req, reply) => {
    // Five at once, then one a minute for each address.
    const waitMs = await takeToken(ctx.redis, `demo:${req.ip}`, 1 / 60, 5).catch(() => {
      throw new ApiError(503, "unavailable", "Demos cannot start right now. Try again shortly.");
    });
    if (waitMs > 0) {
      throw new ApiError(429, "rate_limited", "Too many demos started. Try again in a minute.", {
        "retry-after": String(Math.ceil(waitMs / 1000)),
      });
    }
    const { workspace, apiKey } = await ctx.db.transaction(async (tx) => {
      const created = await createWorkspace(tx, {
        name: "Demo workspace",
        kind: "demo",
        publishRatePerSecond: 5,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
      await tx.insert(endpoints).values(
        RECEIVERS.map((receiver) => ({
          id: newId("ep"),
          workspaceId: created.workspace.id,
          url: `${ctx.targets.receiverBaseUrl}/receiver/${receiver.behaviour}`,
          description: receiver.description,
          secretCiphertext: ctx.secrets.seal(newSigningSecret()),
        })),
      );
      return created;
    });
    return reply.status(201).send({ apiKey, expiresAt: workspace.expiresAt });
  });
};
