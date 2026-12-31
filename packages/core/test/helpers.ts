import { randomBytes } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import {
  connectDb,
  connectRedis,
  createQueue,
  type DeliverContext,
  endpoints,
  newId,
  newSigningSecret,
  runMigrations,
  SecretBox,
  type Workspace,
  workspaces,
} from "../src/index.ts";

const POSTGRES = process.env.TEST_POSTGRES_URL ?? "postgres://postgres:postgres@localhost:5432";
const REDIS = process.env.TEST_REDIS_URL ?? "redis://localhost:6379";

/** Real Postgres and Redis, with a database each per test process so that files run in parallel. */
export async function testContext(): Promise<DeliverContext & { close: () => Promise<void> }> {
  const slot = Number(process.env.VITEST_POOL_ID ?? 1);
  const name = `webhooks_test_${slot}`;
  const admin = new pg.Client(`${POSTGRES}/postgres`);
  await admin.connect();
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();

  const { db, close } = connectDb(`${POSTGRES}/${name}`);
  await runMigrations(db);
  // Database 0 is left alone, since local development uses it.
  const redis = connectRedis(`${REDIS}/${1 + (slot % 15)}`);
  await redis.flushdb();
  const queue = createQueue(redis);
  return {
    db,
    redis,
    queue,
    secrets: new SecretBox(randomBytes(32).toString("base64")),
    targets: { receiverBaseUrl: "http://receiver.test", allowPrivate: true },
    async close() {
      await queue.close();
      redis.disconnect();
      await close();
    },
  };
}

export async function seedWorkspace(
  ctx: DeliverContext,
  values: Partial<Workspace> = {},
): Promise<Workspace> {
  const [row] = await ctx.db
    .insert(workspaces)
    .values({ id: newId("ws"), name: "Test", ...values })
    .returning();
  return row as Workspace;
}

export async function seedEndpoint(
  ctx: DeliverContext,
  workspace: Workspace,
  values: Partial<typeof endpoints.$inferInsert> & { url: string },
) {
  const secret = newSigningSecret();
  const [row] = await ctx.db
    .insert(endpoints)
    .values({
      id: newId("ep"),
      workspaceId: workspace.id,
      secretCiphertext: ctx.secrets.seal(secret),
      ratePerSecond: 100,
      ...values,
    })
    .returning();
  if (!row) throw new Error("endpoint was not created");
  return { ...row, secret };
}

export interface Received {
  headers: IncomingHttpHeaders;
  body: string;
}

/** An HTTP server that records what it gets. `respond` sees the 1-based request number. */
export async function startReceiver(
  respond: (res: ServerResponse, request: number) => void = (res) => res.end("ok"),
) {
  const received: Received[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    received.push({ headers: req.headers, body: Buffer.concat(chunks).toString() });
    respond(res, received.length);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    received,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
