import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { StatusLabel } from "@/components/status";
import { Time } from "@/components/time";
import { Timeline } from "@/components/timeline";
import { replayDeliveryAction } from "@/lib/actions";
import { load } from "@/lib/api";
import type { DeliveryDetail } from "@/lib/types";

export const metadata: Metadata = { title: "Delivery" };

export default async function Delivery({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const delivery = await load<DeliveryDetail>(`/v1/deliveries/${encodeURIComponent(id)}`);
  const { event, endpoint } = delivery;
  const open = delivery.status === "pending" || delivery.status === "sending";
  const body = { type: event.type, timestamp: event.createdAt, data: event.payload };

  return (
    <div className="space-y-6">
      {open && <AutoRefresh everyMs={1_000} />}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/deliveries" className="link text-sm">
            Deliveries
          </Link>
          <h1 className="mt-1 font-mono text-xl font-semibold">{event.type}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
            <StatusLabel status={delivery.status} attemptCount={delivery.attemptCount} />
            <span>
              Created <Time at={delivery.createdAt} />
            </span>
          </div>
        </div>
        {delivery.status === "dead" && (
          <ActionButton
            action={replayDeliveryAction.bind(null, delivery.id)}
            className="button button-primary"
          >
            Replay
          </ActionButton>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="panel p-5">
          <h2 className="mb-5 font-semibold">Attempts</h2>
          <Timeline
            attempts={delivery.attempts}
            status={delivery.status}
            nextAttemptAt={delivery.nextAttemptAt}
          />
          {delivery.status === "dead" && (
            <p className="mt-5 border-t border-line pt-4 text-sm text-muted">
              {delivery.lastError}. No more attempts will be made unless you replay it.
            </p>
          )}
        </section>
        <div className="space-y-5">
          <section className="panel p-5">
            <h2 className="mb-3 font-semibold">Endpoint</h2>
            <Link href={`/endpoints/${endpoint.id}`} className="link">
              {endpoint.description || "Unnamed endpoint"}
            </Link>
            <p className="mt-1 font-mono text-[13px] break-all text-muted">{endpoint.url}</p>
          </section>
          <section className="panel p-5">
            <h2 className="mb-3 font-semibold">Request body</h2>
            <pre className="overflow-x-auto font-mono text-[13px] leading-relaxed">
              {JSON.stringify(body, null, 2)}
            </pre>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-t border-line pt-4 text-sm">
              <dt className="text-muted">Event id</dt>
              <dd className="font-mono text-[13px] break-all">{event.id}</dd>
              {event.idempotencyKey && (
                <>
                  <dt className="text-muted">Idempotency key</dt>
                  <dd className="font-mono text-[13px] break-all">{event.idempotencyKey}</dd>
                </>
              )}
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
