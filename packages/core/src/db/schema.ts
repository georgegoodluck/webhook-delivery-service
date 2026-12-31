import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const at = (name: string) => timestamp(name, { withTimezone: true });

/** `demo` workspaces retry quickly, expire, and may only target the built-in receiver. */
export const workspaceKind = pgEnum("workspace_kind", ["standard", "demo"]);

export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: workspaceKind("kind").notNull().default("standard"),
  publishRatePerSecond: integer("publish_rate_per_second").notNull().default(50),
  expiresAt: at("expires_at"),
  createdAt: createdAt(),
});

export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** SHA-256 of the key. The key itself is shown once and never stored. */
    keyHash: text("key_hash").notNull(),
    revokedAt: at("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("api_keys_hash_idx").on(t.keyHash)],
);

export const endpoints = pgTable(
  "endpoints",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    description: text("description").notNull().default(""),
    /** Empty means "every event type". */
    eventTypes: text("event_types").array().notNull().default(sql`'{}'::text[]`),
    /** AES-256-GCM ciphertext: signing needs the plaintext, so a hash is not enough. */
    secretCiphertext: text("secret_ciphertext").notNull(),
    previousSecretCiphertext: text("previous_secret_ciphertext"),
    previousSecretExpiresAt: at("previous_secret_expires_at"),
    ratePerSecond: integer("rate_per_second").notNull().default(10),
    enabled: boolean("enabled").notNull().default(true),
    disabledReason: text("disabled_reason"),
    consecutiveDead: integer("consecutive_dead").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("endpoints_workspace_idx").on(t.workspaceId)],
);

export const events = pgTable(
  "events",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    idempotencyKey: text("idempotency_key"),
    /** Hash of type and payload, to catch one key reused for two different events. */
    fingerprint: text("fingerprint").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("events_idempotency_idx").on(t.workspaceId, t.idempotencyKey),
    index("events_workspace_created_idx").on(t.workspaceId, t.createdAt),
  ],
);

export const deliveryStatus = pgEnum("delivery_status", [
  "pending",
  "sending",
  "delivered",
  "dead",
]);

export const deliveries = pgTable(
  "deliveries",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    endpointId: text("endpoint_id")
      .notNull()
      .references(() => endpoints.id, { onDelete: "cascade" }),
    status: deliveryStatus("status").notNull().default("pending"),
    /** Total attempts ever made. Also the fencing token that stops stale jobs. */
    attemptCount: integer("attempt_count").notNull().default(0),
    /** Attempts allowed before dead-lettering. A replay raises it. */
    attemptLimit: integer("attempt_limit").notNull(),
    /** Attempts made before the latest replay, so backoff restarts from the beginning. */
    replayedAtAttempt: integer("replayed_at_attempt").notNull().default(0),
    nextAttemptAt: at("next_attempt_at"),
    /** Lease held while sending. Once past, another worker may take over. */
    leaseExpiresAt: at("lease_expires_at"),
    lastError: text("last_error"),
    completedAt: at("completed_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("deliveries_event_endpoint_idx").on(t.eventId, t.endpointId),
    index("deliveries_workspace_id_idx").on(t.workspaceId, t.id.desc()),
    index("deliveries_endpoint_idx").on(t.endpointId, t.id.desc()),
    index("deliveries_due_idx").on(t.nextAttemptAt).where(sql`status = 'pending'`),
    index("deliveries_lease_idx").on(t.leaseExpiresAt).where(sql`status = 'sending'`),
  ],
);

export const attempts = pgTable(
  "attempts",
  {
    id: text("id").primaryKey(),
    deliveryId: text("delivery_id")
      .notNull()
      .references(() => deliveries.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    ok: boolean("ok").notNull(),
    statusCode: integer("status_code"),
    error: text("error"),
    responseBody: text("response_body"),
    durationMs: integer("duration_ms").notNull(),
    startedAt: at("started_at").notNull(),
  },
  (t) => [
    uniqueIndex("attempts_delivery_number_idx").on(t.deliveryId, t.number),
    index("attempts_workspace_started_idx").on(t.workspaceId, t.startedAt),
  ],
);

export type Workspace = typeof workspaces.$inferSelect;
export type Endpoint = typeof endpoints.$inferSelect;
export type EventRow = typeof events.$inferSelect;
export type Delivery = typeof deliveries.$inferSelect;
export type Attempt = typeof attempts.$inferSelect;
