export type Status = "pending" | "sending" | "delivered" | "dead";

export interface Workspace {
  id: string;
  name: string;
  kind: "standard" | "demo";
  expiresAt: string | null;
}

export interface Endpoint {
  id: string;
  url: string;
  description: string;
  eventTypes: string[];
  ratePerSecond: number;
  enabled: boolean;
  disabledReason: string | null;
  previousSecretExpiresAt: string | null;
  createdAt: string;
}

export interface AttemptSummary {
  number: number;
  ok: boolean;
  statusCode: number | null;
  startedAt: string;
}

export interface Attempt extends AttemptSummary {
  error: string | null;
  responseBody: string | null;
  durationMs: number;
}

interface DeliveryBase {
  id: string;
  status: Status;
  attemptCount: number;
  attemptLimit: number;
  nextAttemptAt: string | null;
  completedAt: string | null;
  lastError: string | null;
  createdAt: string;
  endpoint: { id: string; url: string; description: string };
}

export interface DeliverySummary extends DeliveryBase {
  event: { id: string; type: string };
  attempts: AttemptSummary[];
}

export interface DeliveryDetail extends DeliveryBase {
  event: {
    id: string;
    type: string;
    createdAt: string;
    payload: unknown;
    idempotencyKey: string | null;
  };
  attempts: Attempt[];
}

export interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

export interface Stats {
  window: "1h" | "24h";
  bucketMs: number;
  statuses: Record<Status, number>;
  latencyMs: { p50: number | null; p95: number | null };
  series: { at: string; ok: number; failed: number }[];
}
