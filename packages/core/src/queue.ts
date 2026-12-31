import { Queue } from "bullmq";
import { Redis } from "ioredis";

export const QUEUE_NAME = "deliveries";

/** `attempt` is the attempt this job should make. A mismatch with the row means it is stale. */
export interface DeliveryJob {
  deliveryId: string;
  attempt: number;
}

export interface DueDelivery {
  id: string;
  attemptCount: number;
  nextAttemptAt: Date | null;
}

export const connectRedis = (url: string) => {
  const redis = new Redis(url, { maxRetriesPerRequest: null });
  redis.on("error", (err) => console.error("redis error", err.message));
  return redis;
};

export const createQueue = (redis: Redis) =>
  new Queue<DeliveryJob>(QUEUE_NAME, {
    connection: redis,
    // Postgres holds the history. Removing finished jobs also frees their id for the sweeper.
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
  });

export type DeliveryQueue = ReturnType<typeof createQueue>;

/** The job id is derived from the attempt, so queueing the same attempt twice is a no-op. */
export async function enqueue(queue: DeliveryQueue, due: DueDelivery[], now = Date.now()) {
  if (due.length === 0) return;
  await queue.addBulk(
    due.map((d) => ({
      name: "deliver",
      data: { deliveryId: d.id, attempt: d.attemptCount + 1 },
      opts: {
        jobId: `${d.id}-${d.attemptCount + 1}`,
        delay: Math.max(0, (d.nextAttemptAt?.getTime() ?? now) - now),
      },
    })),
  );
}
