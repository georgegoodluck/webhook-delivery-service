import type { Metadata } from "next";
import Link from "next/link";
import { AttemptsChart } from "@/components/attempts-chart";
import { AutoRefresh } from "@/components/auto-refresh";
import { DeliveryTable } from "@/components/delivery-table";
import { SendEvent } from "@/components/send-event";
import { api } from "@/lib/api";
import { duration } from "@/lib/format";
import type { DeliverySummary, Page, Stats } from "@/lib/types";

export const metadata: Metadata = { title: "Overview" };

export default async function Overview({
  searchParams,
}: {
  searchParams: Promise<{ window?: string }>;
}) {
  const window = (await searchParams).window === "24h" ? "24h" : "1h";
  const [stats, recent] = await Promise.all([
    api<Stats>(`/v1/stats?window=${window}`),
    api<Page<DeliverySummary>>("/v1/deliveries?limit=8"),
  ]);
  const { statuses, latencyMs } = stats;
  const finished = statuses.delivered + statuses.dead;

  return (
    <div className="space-y-8">
      <AutoRefresh />
      <h1 className="sr-only">Overview</h1>
      <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
        <section className="panel flex flex-col p-5">
          <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
            <Figure
              label="Delivered"
              value={finished ? `${Math.floor((statuses.delivered / finished) * 100)}%` : "–"}
            />
            <Figure label="In progress" value={statuses.pending + statuses.sending} />
            <Figure label="Failed" value={statuses.dead} href="/deliveries?status=dead" />
            <Figure
              label="Response, p95"
              value={latencyMs.p95 === null ? "–" : duration(latencyMs.p95)}
            />
          </dl>
          <div className="mt-6 flex-1 border-t border-line pt-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-semibold">Attempts</h2>
              <div className="flex gap-1 text-sm">
                <WindowLink value="1h" current={window} />
                <WindowLink value="24h" current={window} />
              </div>
            </div>
            <AttemptsChart stats={stats} />
          </div>
        </section>
        <section className="panel p-5">
          <h2 className="mb-4 font-semibold">Send an event</h2>
          <SendEvent />
        </section>
      </div>
      <section>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="font-semibold">Latest deliveries</h2>
          <Link href="/deliveries" className="link text-sm">
            See all
          </Link>
        </div>
        {recent.data.length ? (
          <DeliveryTable deliveries={recent.data} />
        ) : (
          <p className="panel px-5 py-10 text-center text-muted">
            Nothing sent yet. Send an event and watch it go out here.
          </p>
        )}
      </section>
    </div>
  );
}

function Figure({ label, value, href }: { label: string; value: string | number; href?: string }) {
  return (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">
        {href ? (
          <Link href={href} className="hover:text-accent">
            {value}
          </Link>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

function WindowLink({ value, current }: { value: "1h" | "24h"; current: string }) {
  const selected = value === current;
  return (
    <Link
      href={`/overview?window=${value}`}
      aria-current={selected ? "true" : undefined}
      scroll={false}
      className={`rounded-md px-2.5 py-1 ${selected ? "bg-paper font-medium" : "text-muted hover:text-ink"}`}
    >
      {value === "1h" ? "Hour" : "Day"}
    </Link>
  );
}
