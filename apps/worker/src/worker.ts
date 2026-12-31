import {
  type DeliverContext,
  type DeliveryJob,
  deleteExpiredWorkspaces,
  deliver,
  QUEUE_NAME,
  sweep,
} from "@webhooks/core";
import { DelayedError, Worker } from "bullmq";

const SWEEP_EVERY_MS = 15_000;

export function startWorker(ctx: DeliverContext, { concurrency = 25 } = {}) {
  const worker = new Worker<DeliveryJob>(
    QUEUE_NAME,
    async (job, token) => {
      const outcome = await deliver(ctx, job.data);
      if (outcome.result === "rate_limited") {
        // Goes back in the queue instead of waiting here, so that one slow endpoint cannot
        // hold the slots that other endpoints need.
        await job.moveToDelayed(Date.now() + outcome.waitMs, token);
        throw new DelayedError();
      }
      return outcome.result;
    },
    { connection: ctx.redis, concurrency },
  );
  worker.on("error", (err) => console.error("worker error", err.message));
  // A job only fails on our own errors, such as a lost database. The sweeper will retry it.
  worker.on("failed", (job, err) => console.error("job failed", job?.id, err.message));

  let sweeping: Promise<void> | undefined;
  const runSweep = () => {
    sweeping ??= (async () => {
      try {
        const { reclaimed, overdue } = await sweep(ctx.db, ctx.queue);
        if (reclaimed) console.warn(`took over ${reclaimed} abandoned deliveries`);
        if (overdue) console.warn(`checked ${overdue} overdue deliveries`);
        await deleteExpiredWorkspaces(ctx.db);
      } catch (err) {
        console.error("sweep failed", err);
      } finally {
        sweeping = undefined;
      }
    })();
  };
  runSweep();
  const timer = setInterval(runSweep, SWEEP_EVERY_MS);

  return {
    /** Stops taking jobs and waits for the requests in progress. */
    async stop() {
      clearInterval(timer);
      await worker.close();
      await sweeping;
    },
  };
}
