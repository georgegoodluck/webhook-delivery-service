import { asc, eq } from "drizzle-orm";
import { Webhook } from "standardwebhooks";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  attempts,
  type DeliverContext,
  type Delivery,
  deliver,
  deliveries,
  endpoints,
  type PublishInput,
  publishEvent,
  replayDeliveries,
  sweep,
  type Workspace,
} from "../src/index.ts";
import { seedEndpoint, seedWorkspace, startReceiver, testContext } from "./helpers.ts";

let ctx: DeliverContext & { close: () => Promise<void> };
const receivers: { close: () => Promise<void> }[] = [];

beforeAll(async () => {
  ctx = await testContext();
});
afterEach(async () => {
  await Promise.all(receivers.splice(0).map((r) => r.close()));
});
afterAll(() => ctx.close());

async function receiver(...args: Parameters<typeof startReceiver>) {
  const started = await startReceiver(...args);
  receivers.push(started);
  return started;
}

const input: PublishInput = { type: "invoice.paid", data: { amount: 4200 } };

async function publishOne(workspace: Workspace, overrides: Partial<PublishInput> = {}) {
  const result = await publishEvent(ctx.db, ctx.queue, workspace, { ...input, ...overrides });
  if (result.outcome === "key_conflict") throw new Error("unexpected conflict");
  const [row] = await ctx.db
    .select()
    .from(deliveries)
    .where(eq(deliveries.eventId, result.event.id));
  return row as Delivery;
}

async function read(id: string) {
  const [row] = await ctx.db.select().from(deliveries).where(eq(deliveries.id, id));
  return row as Delivery;
}

const setUp = async (url: string, kind: Workspace["kind"] = "standard") => {
  const workspace = await seedWorkspace(ctx, { kind });
  return { workspace, endpoint: await seedEndpoint(ctx, workspace, { url }) };
};

describe("publishing", () => {
  it("creates one delivery for each endpoint that wants the event", async () => {
    const workspace = await seedWorkspace(ctx);
    const url = "http://127.0.0.1:1/";
    const all = await seedEndpoint(ctx, workspace, { url });
    const match = await seedEndpoint(ctx, workspace, { url, eventTypes: ["invoice.paid"] });
    await seedEndpoint(ctx, workspace, { url, eventTypes: ["user.created"] });
    await seedEndpoint(ctx, workspace, { url, enabled: false });
    await seedEndpoint(ctx, await seedWorkspace(ctx), { url });

    const result = await publishEvent(ctx.db, ctx.queue, workspace, input);
    expect(result).toMatchObject({ outcome: "created", deliveryCount: 2 });
    const rows = await ctx.db
      .select()
      .from(deliveries)
      .where(eq(deliveries.workspaceId, workspace.id));
    expect(rows.map((r) => r.endpointId).sort()).toEqual([all.id, match.id].sort());
  });

  it("stores an event once when the same key arrives many times at once", async () => {
    const { workspace } = await setUp("http://127.0.0.1:1/");
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        publishEvent(ctx.db, ctx.queue, workspace, { ...input, idempotencyKey: "order-1" }),
      ),
    );
    expect(results.filter((r) => r.outcome === "created")).toHaveLength(1);
    expect(results.filter((r) => r.outcome === "duplicate")).toHaveLength(9);
    expect(await ctx.db.$count(deliveries, eq(deliveries.workspaceId, workspace.id))).toBe(1);
  });

  it("refuses a key reused for different data, and ignores key order", async () => {
    const { workspace } = await setUp("http://127.0.0.1:1/");
    const send = (data: unknown) =>
      publishEvent(ctx.db, ctx.queue, workspace, { type: "a", data, idempotencyKey: "k" });
    expect((await send({ a: 1, b: 2 })).outcome).toBe("created");
    expect((await send({ b: 2, a: 1 })).outcome).toBe("duplicate");
    expect((await send({ a: 1, b: 3 })).outcome).toBe("key_conflict");
  });
});

describe("delivering", () => {
  it("sends a signed request and records the attempt", async () => {
    const target = await receiver();
    const { workspace, endpoint } = await setUp(target.url);
    const delivery = await publishOne(workspace);

    expect(await deliver(ctx, { deliveryId: delivery.id, attempt: 1 })).toEqual({
      result: "delivered",
    });
    const [request] = target.received;
    const headers = request?.headers as Record<string, string>;
    expect(headers["webhook-id"]).toBe(delivery.eventId);
    expect(new Webhook(endpoint.secret).verify(request?.body ?? "", headers)).toMatchObject(input);

    const tries = await ctx.db.select().from(attempts).where(eq(attempts.deliveryId, delivery.id));
    expect(tries).toMatchObject([{ number: 1, ok: true, statusCode: 200, responseBody: "ok" }]);
    expect(await read(delivery.id)).toMatchObject({ status: "delivered", nextAttemptAt: null });
  });

  it("retries with growing waits, then gives up", async () => {
    const target = await receiver((res) => res.writeHead(500).end("broken"));
    const { workspace } = await setUp(target.url, "demo");
    const delivery = await publishOne(workspace);
    const waits: number[] = [];

    for (let attempt = 1; attempt <= 5; attempt++) {
      const before = Date.now();
      const { result } = await deliver(ctx, { deliveryId: delivery.id, attempt });
      expect(result).toBe(attempt < 5 ? "retrying" : "dead");
      const { nextAttemptAt } = await read(delivery.id);
      if (nextAttemptAt) waits.push(nextAttemptAt.getTime() - before);
    }
    for (const [i, expected] of [2_000, 4_000, 8_000, 16_000].entries()) {
      expect(waits[i]).toBeGreaterThanOrEqual(expected * 0.8);
      expect(waits[i]).toBeLessThanOrEqual(expected * 1.2 + 1_000);
    }
    expect(await read(delivery.id)).toMatchObject({ status: "dead", lastError: "HTTP 500" });
  });

  it("waits as long as Retry-After asks", async () => {
    const target = await receiver((res) => res.writeHead(429, { "retry-after": "600" }).end());
    const { workspace } = await setUp(target.url);
    const delivery = await publishOne(workspace);
    await deliver(ctx, { deliveryId: delivery.id, attempt: 1 });
    const wait = ((await read(delivery.id)).nextAttemptAt?.getTime() ?? 0) - Date.now();
    expect(wait).toBeGreaterThan(590_000);
  });

  it("stops at once and disables the endpoint on 410 Gone", async () => {
    const target = await receiver((res) => res.writeHead(410).end());
    const { workspace, endpoint } = await setUp(target.url);
    const [first, second] = [await publishOne(workspace), await publishOne(workspace)];
    expect((await deliver(ctx, { deliveryId: first.id, attempt: 1 })).result).toBe("dead");
    const row = await ctx.db.query.endpoints.findFirst({ where: eq(endpoints.id, endpoint.id) });
    expect(row).toMatchObject({ enabled: false, disabledReason: "Receiver answered 410 Gone" });

    expect((await deliver(ctx, { deliveryId: second.id, attempt: 1 })).result).toBe("dead");
    expect(target.received).toHaveLength(1);
  });

  it("does not follow redirects", async () => {
    const elsewhere = await receiver();
    const target = await receiver((res) => res.writeHead(302, { location: elsewhere.url }).end());
    const { workspace } = await setUp(target.url);
    const delivery = await publishOne(workspace);
    expect((await deliver(ctx, { deliveryId: delivery.id, attempt: 1 })).result).toBe("retrying");
    expect(elsewhere.received).toHaveLength(0);
  });

  it("keeps only the start of a large response", async () => {
    const target = await receiver((res) => res.end("x".repeat(1_000_000)));
    const { workspace } = await setUp(target.url);
    const delivery = await publishOne(workspace);
    expect((await deliver(ctx, { deliveryId: delivery.id, attempt: 1 })).result).toBe("delivered");
    const [row] = await ctx.db.select().from(attempts).where(eq(attempts.deliveryId, delivery.id));
    expect(row?.responseBody).toHaveLength(4096);
  });

  it("refuses private addresses when they are not allowed", async () => {
    const target = await receiver();
    const { workspace } = await setUp(target.url.replace("http:", "https:"));
    const delivery = await publishOne(workspace);
    const strict = { ...ctx, targets: { ...ctx.targets, allowPrivate: false } };
    await deliver(strict, { deliveryId: delivery.id, attempt: 1 });
    expect((await read(delivery.id)).lastError).toBe("URL points to a private address");
    expect(target.received).toHaveLength(0);
  });

  it("does not use up an attempt when the endpoint is at its rate limit", async () => {
    const target = await receiver();
    const workspace = await seedWorkspace(ctx);
    await seedEndpoint(ctx, workspace, { url: target.url, ratePerSecond: 1 });
    const [first, second] = [await publishOne(workspace), await publishOne(workspace)];
    await deliver(ctx, { deliveryId: first.id, attempt: 1 });
    const limited = await deliver(ctx, { deliveryId: second.id, attempt: 1 });
    expect(limited).toMatchObject({ result: "rate_limited" });
    expect(await read(second.id)).toMatchObject({ status: "pending", attemptCount: 0 });
  });
});

describe("recovering", () => {
  it("sends once when several workers get the same job", async () => {
    const target = await receiver((res) => setTimeout(() => res.end("ok"), 100));
    const { workspace } = await setUp(target.url);
    const delivery = await publishOne(workspace);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => deliver(ctx, { deliveryId: delivery.id, attempt: 1 })),
    );
    expect(results.map((r) => r.result).sort()).toEqual([
      "delivered",
      ...Array<string>(4).fill("stale"),
    ]);
    expect(target.received).toHaveLength(1);
  });

  it("queues committed deliveries again after Redis loses everything", async () => {
    const { workspace } = await setUp("http://127.0.0.1:1/");
    const delivery = await publishOne(workspace);
    await ctx.redis.flushdb();
    expect(await ctx.queue.getJob(`${delivery.id}-1`)).toBeUndefined();
    await sweep(ctx.db, ctx.queue, { graceMs: 0, now: new Date(Date.now() + 1000) });
    expect(await ctx.queue.getJob(`${delivery.id}-1`)).toBeDefined();
  });

  it("takes over from a worker that died, and ignores its late result", async () => {
    let release = () => {};
    const target = await receiver((res, request) => {
      if (request === 1) release = () => res.writeHead(500).end();
      else res.end("ok");
    });
    const { workspace } = await setUp(target.url);
    const delivery = await publishOne(workspace);

    const slow = deliver(ctx, { deliveryId: delivery.id, attempt: 1 });
    await expect.poll(() => target.received.length).toBe(1);
    await ctx.db
      .update(deliveries)
      .set({ leaseExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(deliveries.id, delivery.id));
    expect((await sweep(ctx.db, ctx.queue)).reclaimed).toBe(1);

    expect((await deliver(ctx, { deliveryId: delivery.id, attempt: 1 })).result).toBe("delivered");
    release();
    expect((await slow).result).toBe("stale");
    expect(await read(delivery.id)).toMatchObject({ status: "delivered", attemptCount: 1 });
  });

  it("replays a dead delivery from the start of the schedule and keeps its history", async () => {
    let healthy = false;
    const target = await receiver((res) => res.writeHead(healthy ? 200 : 500).end());
    const { workspace } = await setUp(target.url, "demo");
    const delivery = await publishOne(workspace);
    for (let attempt = 1; attempt <= 5; attempt++) {
      await deliver(ctx, { deliveryId: delivery.id, attempt });
    }

    const replays = await Promise.all([
      replayDeliveries(ctx.db, ctx.queue, workspace, { deliveryId: delivery.id }),
      replayDeliveries(ctx.db, ctx.queue, workspace, { deliveryId: delivery.id }),
    ]);
    expect(replays.sort()).toEqual([0, 1]);

    expect((await deliver(ctx, { deliveryId: delivery.id, attempt: 6 })).result).toBe("retrying");
    const wait = ((await read(delivery.id)).nextAttemptAt?.getTime() ?? 0) - Date.now();
    expect(wait).toBeLessThan(2_500);

    healthy = true;
    expect((await deliver(ctx, { deliveryId: delivery.id, attempt: 7 })).result).toBe("delivered");
    const tries = await ctx.db
      .select()
      .from(attempts)
      .where(eq(attempts.deliveryId, delivery.id))
      .orderBy(asc(attempts.number));
    expect(tries.map((t) => t.ok)).toEqual([false, false, false, false, false, false, true]);
  });

  it("disables an endpoint after ten dead deliveries in a row", async () => {
    const target = await receiver((res) => res.writeHead(500).end());
    const { workspace, endpoint } = await setUp(target.url);
    const isEnabled = async () =>
      (await ctx.db.query.endpoints.findFirst({ where: eq(endpoints.id, endpoint.id) }))?.enabled;
    for (let i = 1; i <= 10; i++) {
      expect(await isEnabled()).toBe(true);
      const delivery = await publishOne(workspace);
      await ctx.db
        .update(deliveries)
        .set({ attemptLimit: 1 })
        .where(eq(deliveries.id, delivery.id));
      await deliver(ctx, { deliveryId: delivery.id, attempt: 1 });
    }
    expect(await isEnabled()).toBe(false);
  });
});
