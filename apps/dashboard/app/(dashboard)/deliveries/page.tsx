import type { Metadata } from "next";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { DeliveryTable } from "@/components/delivery-table";
import { api } from "@/lib/api";
import type { DeliverySummary, Page } from "@/lib/types";

export const metadata: Metadata = { title: "Deliveries" };

const FILTERS = [
  { value: undefined, label: "All" },
  { value: "pending", label: "Waiting" },
  { value: "delivered", label: "Delivered" },
  { value: "dead", label: "Failed" },
];

export default async function Deliveries({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; before?: string }>;
}) {
  const { status: wanted, before } = await searchParams;
  const status = FILTERS.find((f) => f.value === wanted)?.value;
  const query = (extra: Record<string, string | undefined>) =>
    new URLSearchParams(
      Object.entries(extra).filter((entry): entry is [string, string] => Boolean(entry[1])),
    ).toString();
  const { data, nextCursor } = await api<Page<DeliverySummary>>(
    `/v1/deliveries?${query({ status, before })}`,
  );

  return (
    <div className="space-y-5">
      {/* Older pages do not change much, and refreshing them would only cost queries. */}
      {!before && <AutoRefresh />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Deliveries</h1>
        <div className="flex gap-1 text-sm">
          {FILTERS.map((f) => (
            <Link
              key={f.label}
              href={`/deliveries?${query({ status: f.value })}`}
              aria-current={f.value === status ? "true" : undefined}
              className={`rounded-md px-3 py-1.5 ${f.value === status ? "bg-surface font-medium shadow-[inset_0_0_0_1px_var(--line)]" : "text-muted hover:text-ink"}`}
            >
              {f.label}
            </Link>
          ))}
        </div>
      </div>
      {data.length ? (
        <DeliveryTable deliveries={data} />
      ) : (
        <p className="panel px-5 py-10 text-center text-muted">
          {status ? "No deliveries with this status." : "Nothing sent yet."}
        </p>
      )}
      <div className="flex justify-between text-sm">
        {before ? (
          <Link href={`/deliveries?${query({ status })}`} className="link">
            Back to newest
          </Link>
        ) : (
          <span />
        )}
        {nextCursor && (
          <Link href={`/deliveries?${query({ status, before: nextCursor })}`} className="link">
            Older
          </Link>
        )}
      </div>
    </div>
  );
}
