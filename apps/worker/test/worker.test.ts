import {
  type DeliverContext,
  deliveries,
  type PublishInput,
  publishEvent,
  type Workspace,
} from "@webhooks/core";
import { seedEndpoint, seedWorkspace, startReceiver, testContext } from "@webhooks/core/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { startWorker } from "../src/worker.ts";

let ctx: DeliverContext & { close: () => Promise<void> };
const cleanup: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  ctx = await testContext();
});
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});
afterAll(() => ctx.close());

const input: PublishInput = { type: "order.created", data: { id: 1 } };
const countDelivered = (workspace: Workspace) =>
  ctx.db.$count(
    deliveries,
    and(eq(deliveries.workspaceId, workspace.id), eq(deliveries.status, "delivered")),
  );

it("retries through the queue until the receiver recovers", async () => {
  const target = await startReceiver((res, n) => res.writeHead(n < 2 ? 503 : 200).end());
  cleanup.push(target.close);
  const worker = startWorker(ctx);
  cleanup.push(worker.stop);
  const workspace = await seedWorkspace(ctx, { kind: "demo" });
  await seedEndpoint(ctx, workspace, { url: target.url });

  await publishEvent(ctx.db, ctx.queue, workspace, input);
  await expect.poll(() => countDelivered(workspace), { timeout: 8_000 }).toBe(1);
  expect(target.received).toHaveLength(2);
});

it("delivers everything within the endpoint's rate limit, across two workers", async () => {
  const target = await startReceiver();
  cleanup.push(target.close);
  const workspace = await seedWorkspace(ctx);
  await seedEndpoint(ctx, workspace, { url: target.url, ratePerSecond: 10 });
  const workers = [startWorker(ctx), startWorker(ctx)];
  cleanup.push(...workers.map((w) => w.stop));

  const start = performance.now();
  for (let i = 0; i < 30; i++) {
    await publishEvent(ctx.db, ctx.queue, workspace, { ...input, data: { i } });
  }
  await expect.poll(() => countDelivered(workspace), { timeout: 10_000 }).toBe(30);
  // A burst of 10, then 10 a second for the other 20.
  expect(performance.now() - start).toBeGreaterThan(1_800);
  expect(target.received).toHaveLength(30);
});

it("finishes the request in progress before stopping", async () => {
  const target = await startReceiver((res) => setTimeout(() => res.end("ok"), 500));
  cleanup.push(target.close);
  const worker = startWorker(ctx);
  const workspace = await seedWorkspace(ctx);
  await seedEndpoint(ctx, workspace, { url: target.url });
  await publishEvent(ctx.db, ctx.queue, workspace, input);
  await expect.poll(() => target.received.length).toBe(1);
  await worker.stop();
  expect(await countDelivered(workspace)).toBe(1);
});
