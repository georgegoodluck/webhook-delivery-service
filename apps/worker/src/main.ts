import { connectDb, connectRedis, createQueue, loadConfig, SecretBox } from "@webhooks/core";
import { startWorker } from "./worker.ts";

const config = loadConfig();
const { db, close } = connectDb(config.DATABASE_URL, {
  max: Math.min(config.WORKER_CONCURRENCY, 20),
  ca: config.databaseCa,
});
const redis = connectRedis(config.REDIS_URL);
const queue = createQueue(redis);
const worker = startWorker(
  {
    db,
    redis,
    queue,
    secrets: new SecretBox(config.ENCRYPTION_KEY),
    targets: {
      receiverBaseUrl: config.RECEIVER_BASE_URL,
      allowPrivate: config.ALLOW_PRIVATE_TARGETS,
    },
  },
  { concurrency: config.WORKER_CONCURRENCY },
);
console.log("worker started");

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await worker.stop();
    await queue.close();
    redis.disconnect();
    await close();
  });
}
