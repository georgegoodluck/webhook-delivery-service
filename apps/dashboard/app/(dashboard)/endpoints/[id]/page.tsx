import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton, ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { DeliveryTable } from "@/components/delivery-table";
import { EndpointFields } from "@/components/endpoint-fields";
import { Secret } from "@/components/secret";
import { SendEvent } from "@/components/send-event";
import { Time } from "@/components/time";
import {
  deleteEndpointAction,
  replayEndpointAction,
  setEnabledAction,
  updateEndpointAction,
} from "@/lib/actions";
import { api, load } from "@/lib/api";
import type { DeliverySummary, Endpoint, Page } from "@/lib/types";

export const metadata: Metadata = { title: "Endpoint" };

const VERIFY = `import { Webhook } from "standardwebhooks";

const event = new Webhook(process.env.WEBHOOK_SECRET)
  .verify(rawBody, request.headers);`;

export default async function EndpointPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const path = `/v1/endpoints/${encodeURIComponent(id)}`;
  const [endpoint, recent] = await Promise.all([
    load<Endpoint>(path),
    api<Page<DeliverySummary>>(`/v1/deliveries?limit=5&endpointId=${encodeURIComponent(id)}`),
  ]);
  const rotating =
    endpoint.previousSecretExpiresAt && Date.parse(endpoint.previousSecretExpiresAt) > Date.now();

  return (
    <div className="space-y-6">
      <AutoRefresh />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <Link href="/endpoints" className="link text-sm">
            Endpoints
          </Link>
          <h1 className="mt-1 text-xl font-semibold">
            {endpoint.description || "Unnamed endpoint"}
          </h1>
          <p className="mt-1 font-mono text-[13px] break-all text-muted">{endpoint.url}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {endpoint.enabled && (
            <ActionButton action={replayEndpointAction.bind(null, id)}>Replay failed</ActionButton>
          )}
          <ActionButton
            key={String(endpoint.enabled)}
            action={setEnabledAction.bind(null, id, !endpoint.enabled)}
          >
            {endpoint.enabled ? "Disable" : "Enable"}
          </ActionButton>
          <ActionButton action={deleteEndpointAction.bind(null, id)} confirm="Delete with history">
            Delete
          </ActionButton>
        </div>
      </div>

      {!endpoint.enabled && (
        <p role="status" className="panel border-bad px-5 py-3 text-sm">
          This endpoint is disabled and gets no events.{" "}
          {endpoint.disabledReason && `Reason: ${endpoint.disabledReason}.`}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="panel p-5">
          <h2 className="mb-4 font-semibold">Settings</h2>
          <ActionForm action={updateEndpointAction.bind(null, id)} submit="Save">
            <EndpointFields endpoint={endpoint} />
          </ActionForm>
        </section>
        <div className="space-y-5">
          <section className="panel p-5">
            <h2 className="mb-3 font-semibold">Signing secret</h2>
            <Secret endpointId={id} />
            {rotating && endpoint.previousSecretExpiresAt && (
              <p className="mt-3 text-sm text-muted">
                The previous secret also signs requests. It stops{" "}
                <Time at={endpoint.previousSecretExpiresAt} />.
              </p>
            )}
            <p className="mt-4 mb-2 text-sm text-muted">Check each request in your receiver:</p>
            <pre className="overflow-x-auto rounded-md bg-paper p-3 font-mono text-xs leading-relaxed">
              {VERIFY}
            </pre>
          </section>
          {endpoint.enabled && (
            <section className="panel p-5">
              <h2 className="mb-4 font-semibold">Send a test event</h2>
              <SendEvent endpointId={id} />
            </section>
          )}
        </div>
      </div>

      {recent.data.length > 0 && (
        <section>
          <h2 className="mb-3 font-semibold">Latest deliveries</h2>
          <DeliveryTable deliveries={recent.data} />
        </section>
      )}
    </div>
  );
}
