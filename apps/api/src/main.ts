import { connectDb, connectRedis, createQueue, loadConfig, SecretBox } from "@webhooks/core";
import { buildApp } from "./app.ts";

const config = loadConfig();
const { db, close } = connectDb(config.DATABASE_URL, { ca: config.databaseCa });
const redis = connectRedis(config.REDIS_URL);
const queue = createQueue(redis);

const app = await buildApp({
  db,
  redis,
  queue,
  secrets: new SecretBox(config.ENCRYPTION_KEY),
  targets: {
    receiverBaseUrl: config.RECEIVER_BASE_URL,
    allowPrivate: config.ALLOW_PRIVATE_TARGETS,
  },
});
await app.listen({ port: config.PORT, host: "0.0.0.0" });

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await app.close(); // finishes the requests in progress
    await queue.close();
    redis.disconnect();
    await close();
  });
}
