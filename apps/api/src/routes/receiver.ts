import type { FastifyInstance } from "fastify";
import { z } from "zod";

const params = z.object({ behaviour: z.enum(["healthy", "flaky", "down"]) });
const RECOVERS_AFTER_MS = 5_000;

/**
 * Receivers for the demo to deliver to. They keep no state, because anyone can call them.
 * "flaky" rejects an event until it is a few seconds old, so retries visibly succeed.
 */
export async function receiverRoutes(app: FastifyInstance) {
  app.post("/receiver/:behaviour", { logLevel: "warn" }, async (req, reply) => {
    const { behaviour } = params.parse(req.params);
    if (behaviour === "down") return reply.status(500).send({ error: "Database unavailable" });
    if (behaviour === "flaky") {
      const createdAt = Date.parse((req.body as { timestamp?: string } | null)?.timestamp ?? "");
      if (Date.now() - createdAt < RECOVERS_AFTER_MS) {
        return reply.status(503).send({ error: "Restarting, try again shortly" });
      }
    }
    return { received: true };
  });
}
