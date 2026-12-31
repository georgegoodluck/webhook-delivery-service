import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import type { Endpoint } from "@/lib/types";

export const metadata: Metadata = { title: "Endpoints" };

export default async function Endpoints() {
  const { data } = await api<{ data: Endpoint[] }>("/v1/endpoints");
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Endpoints</h1>
        <Link href="/endpoints/new" className="button button-primary">
          Add endpoint
        </Link>
      </div>
      {data.length === 0 && (
        <p className="panel px-5 py-10 text-center text-muted">
          No endpoints yet. Add the URL that should get your events.
        </p>
      )}
      <ul className="space-y-3">
        {data.map((e) => (
          <li key={e.id} className="panel relative px-5 py-4 hover:border-muted">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <Link
                href={`/endpoints/${e.id}`}
                className="font-medium after:absolute after:inset-0"
              >
                {e.description || "Unnamed endpoint"}
              </Link>
              <span className={`text-sm font-medium ${e.enabled ? "text-ok-ink" : "text-bad-ink"}`}>
                {e.enabled ? "Enabled" : "Disabled"}
              </span>
            </div>
            <p className="mt-1 truncate font-mono text-[13px] text-muted">{e.url}</p>
            <p className="mt-1.5 text-sm text-muted">
              {e.eventTypes.length ? e.eventTypes.join(", ") : "Every event"}, up to{" "}
              {e.ratePerSecond} a second
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
