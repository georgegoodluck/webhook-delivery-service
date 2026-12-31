import { randomBytes } from "node:crypto";
import { Webhook } from "standardwebhooks";
import { describe, expect, it } from "vitest";
import {
  assertAllowedUrl,
  backoffMs,
  isPublicAddress,
  newId,
  newSigningSecret,
  parseRetryAfter,
  publicOnlyLookup,
  SecretBox,
  STANDARD_POLICY,
  signedHeaders,
  verifySignature,
} from "../src/index.ts";

describe("signing", () => {
  const body = JSON.stringify({ type: "invoice.paid", data: { amount: 4200 } });
  const now = Math.floor(Date.now() / 1000);

  it("is accepted by the reference Standard Webhooks library", () => {
    const secret = newSigningSecret();
    const headers = signedHeaders([secret], "evt_1", now, body);
    expect(new Webhook(secret).verify(body, headers)).toEqual(JSON.parse(body));
    expect(() => new Webhook(secret).verify(`${body} `, headers)).toThrow();
  });

  it("lets a receiver verify with the old or the new secret during a rotation", () => {
    const [current, previous] = [newSigningSecret(), newSigningSecret()];
    const headers = signedHeaders([current, previous], "evt_1", now, body);
    for (const secret of [current, previous]) {
      expect(() => new Webhook(secret).verify(body, headers)).not.toThrow();
    }
    expect(() => new Webhook(newSigningSecret()).verify(body, headers)).toThrow();
  });

  it("rejects a tampered body, another secret and an old request", () => {
    const secret = newSigningSecret();
    const h = signedHeaders([secret], "evt_1", now, body);
    const headers = {
      id: h["webhook-id"],
      timestamp: h["webhook-timestamp"],
      signature: h["webhook-signature"],
    };
    expect(verifySignature(secret, headers, body)).toBe(true);
    expect(verifySignature(secret, headers, `${body} `)).toBe(false);
    expect(verifySignature(newSigningSecret(), headers, body)).toBe(false);
    expect(verifySignature(secret, headers, body, { now: (now + 301) * 1000 })).toBe(false);
  });
});

describe("retry schedule", () => {
  it("grows, then stops at the cap", () => {
    const middle = () => 0.5;
    const waits = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => backoffMs(STANDARD_POLICY, n, middle) / 1000);
    expect(waits).toEqual([5, 25, 125, 625, 3125, 15625, 21600, 21600]);
  });

  it("keeps jitter within 20%", () => {
    expect(backoffMs(STANDARD_POLICY, 1, () => 0)).toBe(4000);
    expect(backoffMs(STANDARD_POLICY, 1, () => 1)).toBe(6000);
  });

  it("reads Retry-After as seconds or as a date", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfter("120", now)).toBe(120_000);
    expect(parseRetryAfter("Thu, 01 Jan 2026 00:00:30 GMT", now)).toBe(30_000);
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter(undefined, now)).toBeUndefined();
  });
});

describe("target checks", () => {
  const policy = { receiverBaseUrl: "http://api:4000", allowPrivate: false };

  it.each([
    "127.0.0.1",
    "10.0.0.5",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254", // cloud metadata
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:169.254.169.254",
  ])("treats %s as private", (address) => expect(isPublicAddress(address)).toBe(false));

  it.each(["8.8.8.8", "2606:4700:4700::1111"])("treats %s as public", (address) =>
    expect(isPublicAddress(address)).toBe(true),
  );

  it.each([
    "http://example.com/hook",
    "https://127.0.0.1/hook",
    "https://2130706433/hook", // 127.0.0.1 as an integer
    "https://0x7f.1/hook",
    "https://[::1]/hook",
    "https://[::ffff:10.0.0.1]/hook",
    "https://user:pass@example.com/hook",
    "http://api:4000/v1/events",
    "http://api:4000/receiver/../v1/events",
  ])("refuses %s", (url) => expect(() => assertAllowedUrl(url, policy)).toThrow());

  it.each(["https://example.com/hook", "http://api:4000/receiver/healthy"])("allows %s", (url) =>
    expect(() => assertAllowedUrl(url, policy)).not.toThrow(),
  );

  it("refuses a hostname that resolves to a private address", async () => {
    const error = await new Promise((resolve) => publicOnlyLookup("localhost", {}, resolve));
    expect(String(error)).toContain("private address");
  });
});

it("encrypts secrets and detects tampering", () => {
  const box = new SecretBox(randomBytes(32).toString("base64"));
  const sealed = box.seal("whsec_abc");
  expect(sealed).not.toContain("whsec");
  expect(box.open(sealed)).toBe("whsec_abc");
  const raw = Buffer.from(sealed, "base64");
  raw[raw.length - 1] = (raw.at(-1) ?? 0) ^ 1;
  expect(() => box.open(raw.toString("base64"))).toThrow();
});

it("makes ids that sort by time", () => {
  const ids = [1, 1_000, 1_700_000_000_000, 1_700_000_000_001].map((t) => newId("evt", t));
  expect([...ids].sort()).toEqual(ids);
});
