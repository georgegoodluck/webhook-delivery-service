import {
  connectRedis,
  createQueue,
  type DeliverContext,
  deliveries,
  sweep,
  workspaces,
} from "@webhooks/core";
import { testContext } from "@webhooks/core/testing";
import { eq } from "drizzle-orm";
import type { FastifyInstance, InjectOptions } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { createWorkspace } from "../src/workspaces.ts";

let ctx: DeliverContext & { close: () => Promise<void> };
let app: FastifyInstance;
let key: string;
let workspaceId: string;

beforeAll(async () => {
  ctx = await testContext();
  app = await buildApp(ctx, { logger: false });
});
beforeEach(async () => {
  const created = await createWorkspace(ctx.db, { name: "Acme" });
  key = created.apiKey;
  workspaceId = created.workspace.id;
});
afterAll(async () => {
  await app.close();
  await ctx.close();
});

const call = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  payload?: object,
  { apiKey = key, ...headers }: Record<string, string> = {},
) =>
  app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${apiKey}`, ...headers },
    ...(payload ? { payload } : {}),
  } as InjectOptions);

const createEndpoint = async (extra: object = {}) =>
  (await call("POST", "/v1/endpoints", { url: "http://127.0.0.1:1/hook", ...extra })).json();

describe("authentication", () => {
  it("refuses missing, unknown and expired keys", async () => {
    expect((await app.inject("/v1/endpoints")).statusCode).toBe(401);
    expect((await call("GET", "/v1/endpoints", undefined, { apiKey: "wds_no" })).statusCode).toBe(
      401,
    );
    await ctx.db
      .update(workspaces)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(workspaces.id, workspaceId));
    expect((await call("GET", "/v1/endpoints")).statusCode).toBe(401);
  });

  it("hides one workspace's data from another", async () => {
    const endpoint = await createEndpoint();
    await call("POST", "/v1/events", { type: "a.b", data: {} });
    const [delivery] = (await call("GET", "/v1/deliveries")).json().data;
    const other = { apiKey: (await createWorkspace(ctx.db, { name: "Other" })).apiKey };

    const requests = [
      call("GET", `/v1/endpoints/${endpoint.id}`, undefined, other),
      call("GET", `/v1/endpoints/${endpoint.id}/secret`, undefined, other),
      call("PATCH", `/v1/endpoints/${endpoint.id}`, { enabled: false }, other),
      call("DELETE", `/v1/endpoints/${endpoint.id}`, undefined, other),
      call("POST", `/v1/endpoints/${endpoint.id}/rotate-secret`, undefined, other),
      call("POST", `/v1/endpoints/${endpoint.id}/replay`, undefined, other),
      call("GET", `/v1/deliveries/${delivery.id}`, undefined, other),
      call("POST", `/v1/deliveries/${delivery.id}/replay`, undefined, other),
    ];
    for (const response of await Promise.all(requests)) expect(response.statusCode).toBe(404);
    expect((await call("GET", "/v1/deliveries", undefined, other)).json().data).toEqual([]);
    expect((await call("GET", "/v1/endpoints", undefined, other)).json().data).toEqual([]);
  });
});

describe("endpoints", () => {
  it("creates, updates and deletes", async () => {
    const created = await createEndpoint({ eventTypes: ["invoice.paid"] });
    expect(created).toMatchObject({ enabled: true, ratePerSecond: 10 });
    expect(created.secret).toMatch(/^whsec_/);
    expect((await call("GET", `/v1/endpoints/${created.id}`)).json().secret).toBeUndefined();

    const url = `/v1/endpoints/${created.id}`;
    expect((await call("PATCH", url, { enabled: false })).json().enabled).toBe(false);
    expect((await call("DELETE", url)).statusCode).toBe(204);
    expect((await call("GET", url)).statusCode).toBe(404);
  });

  it("rotates the secret", async () => {
    const created = await createEndpoint();
    const rotated = (await call("POST", `/v1/endpoints/${created.id}/rotate-secret`)).json();
    expect(rotated.secret).not.toBe(created.secret);
    expect((await call("GET", `/v1/endpoints/${created.id}/secret`)).json().secret).toBe(
      rotated.secret,
    );
  });

  it.each([
    { url: "not a url" },
    { url: "ftp://example.com" },
    { url: "https://example.com", eventTypes: ["Bad Type"] },
    { url: "https://example.com", ratePerSecond: 0 },
  ])("refuses %j", async (body) => {
    expect((await call("POST", "/v1/endpoints", body)).statusCode).toBe(422);
  });
});

describe("events", () => {
  it("answers a repeated request with the first event", async () => {
    await createEndpoint();
    const send = (data: object) =>
      call("POST", "/v1/events", { type: "order.created", data }, { "idempotency-key": "abc" });
    const [first, second] = [await send({ id: 1 }), await send({ id: 1 })];
    expect([first.statusCode, second.statusCode]).toEqual([202, 200]);
    expect(second.json()).toEqual(first.json());
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect((await send({ id: 2 })).statusCode).toBe(409);
  });

  it("limits how fast a workspace can publish", async () => {
    await ctx.db
      .update(workspaces)
      .set({ publishRatePerSecond: 2 })
      .where(eq(workspaces.id, workspaceId));
    const codes = [];
    for (let i = 0; i < 4; i++) {
      const response = await call("POST", "/v1/events", { type: "a.b", data: {} });
      codes.push(response.statusCode);
      if (response.statusCode === 429) expect(response.headers["retry-after"]).toBe("1");
    }
    expect(codes).toEqual([202, 202, 429, 429]);
  });
});

describe("while Redis is down", () => {
  it("still accepts events, which are queued once it is back", async () => {
    await createEndpoint();
    const redis = connectRedis("redis://127.0.0.1:1");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const queue = createQueue(redis);
    queue.on("error", () => {});
    const offline = await buildApp({ ...ctx, redis, queue }, { logger: false });
    const response = await offline.inject({
      method: "POST",
      url: "/v1/events",
      headers: { authorization: `Bearer ${key}` },
      payload: { type: "a.b", data: {} },
    });
    expect(response.statusCode).toBe(202);
    expect((await offline.inject("/readyz")).statusCode).toBe(503);
    await offline.close();
    redis.disconnect();
    errors.mockRestore();

    const [delivery] = (await call("GET", "/v1/deliveries")).json().data;
    await sweep(ctx.db, ctx.queue, { now: new Date(Date.now() + 60_000) });
    expect(await ctx.queue.getJob(`${delivery.id}-1`)).toBeDefined();
  });
});

describe("deliveries", () => {
  it("pages without repeating or skipping", async () => {
    await createEndpoint();
    for (let i = 0; i < 5; i++) await call("POST", "/v1/events", { type: "a.b", data: { i } });
    const seen: string[] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
      const suffix: string = cursor ? `&before=${cursor}` : "";
      const page = (await call("GET", `/v1/deliveries?limit=2${suffix}`)).json();
      seen.push(...page.data.map((d: { id: string }) => d.id));
      cursor = page.nextCursor;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect([...seen].sort().reverse()).toEqual(seen);
  });

  it("replays only dead deliveries", async () => {
    await createEndpoint();
    await call("POST", "/v1/events", { type: "a.b", data: {} });
    const [delivery] = (await call("GET", "/v1/deliveries")).json().data;
    const url = `/v1/deliveries/${delivery.id}`;
    expect((await call("POST", `${url}/replay`)).statusCode).toBe(409);
    await ctx.db.update(deliveries).set({ status: "dead" }).where(eq(deliveries.id, delivery.id));
    expect((await call("POST", `${url}/replay`)).json()).toEqual({ replayed: 1 });
    expect((await call("GET", url)).json()).toMatchObject({ status: "pending" });
  });

  it("reports totals", async () => {
    await createEndpoint();
    await call("POST", "/v1/events", { type: "a.b", data: {} });
    const stats = (await call("GET", "/v1/stats?window=24h")).json();
    expect(stats.statuses).toEqual({ pending: 1, sending: 0, delivered: 0, dead: 0 });
    expect(stats.series).toHaveLength(48);
  });
});

describe("demo", () => {
  it("starts with three receivers and can only send to them", async () => {
    const { apiKey } = (await app.inject({ method: "POST", url: "/v1/demo" })).json();
    const list = (await call("GET", "/v1/endpoints", undefined, { apiKey })).json().data;
    expect(list).toHaveLength(3);
    const outside = { url: "https://example.com/hook" };
    for (const response of [
      await call("POST", "/v1/endpoints", outside, { apiKey }),
      await call("PATCH", `/v1/endpoints/${list[0].id}`, outside, { apiKey }),
    ]) {
      expect(response.statusCode).toBe(422);
      expect(response.json().error.code).toBe("blocked_url");
    }
  });

  it("limits how many one address can start", async () => {
    const start = () =>
      app.inject({
        method: "POST",
        url: "/v1/demo",
        headers: { "x-forwarded-for": "203.0.113.9" },
      });
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await start()).statusCode);
    expect(codes).toEqual([201, 201, 201, 201, 201, 429]);
  });

  it("has a flaky receiver that recovers", async () => {
    const send = (timestamp: Date) =>
      app.inject({ method: "POST", url: "/receiver/flaky", payload: { timestamp } });
    expect((await send(new Date())).statusCode).toBe(503);
    expect((await send(new Date(Date.now() - 6000))).statusCode).toBe(200);
  });
});
