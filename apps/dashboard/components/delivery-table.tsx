import Link from "next/link";
import type { DeliverySummary } from "@/lib/types";
import { AttemptTrack, StatusLabel } from "./status";
import { Time } from "./time";

export function DeliveryTable({ deliveries }: { deliveries: DeliverySummary[] }) {
  return (
    <div className="panel overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-muted">
          <tr className="border-b border-line [&>th]:px-4 [&>th]:py-2.5 [&>th]:font-medium">
            <th>Event</th>
            <th>Status</th>
            <th>Attempts</th>
            <th className="hidden md:table-cell">Endpoint</th>
            <th className="hidden text-right sm:table-cell">Created</th>
          </tr>
        </thead>
        <tbody>
          {deliveries.map((d) => (
            <tr
              key={d.id}
              className="relative border-b border-line last:border-0 hover:bg-paper [&>td]:px-4 [&>td]:py-3"
            >
              <td className="font-mono text-[13px]">
                {/* The link covers the row, so all of it can be clicked. */}
                <Link href={`/deliveries/${d.id}`} className="after:absolute after:inset-0">
                  {d.event.type}
                </Link>
              </td>
              <td>
                <StatusLabel status={d.status} attemptCount={d.attemptCount} />
              </td>
              <td>
                <AttemptTrack delivery={d} />
              </td>
              <td className="hidden max-w-64 truncate md:table-cell">
                {d.endpoint.description || d.endpoint.url}
              </td>
              <td className="hidden text-right whitespace-nowrap text-muted tabular-nums sm:table-cell">
                <Time at={d.createdAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
