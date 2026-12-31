import type { AttemptSummary, DeliverySummary, Status } from "@/lib/types";

const LOOK = {
  delivered: { label: "Delivered", mark: "✓", className: "text-ok-ink" },
  retrying: { label: "Retrying", mark: "↻", className: "text-wait-ink" },
  pending: { label: "Queued", mark: "·", className: "text-muted" },
  sending: { label: "Sending", mark: "→", className: "text-accent" },
  dead: { label: "Failed", mark: "✕", className: "text-bad-ink" },
};

export function StatusLabel({ status, attemptCount }: { status: Status; attemptCount: number }) {
  const look = LOOK[status === "pending" && attemptCount > 0 ? "retrying" : status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm font-medium ${look.className}`}>
      <span aria-hidden className="w-3 text-center">
        {look.mark}
      </span>
      {look.label}
    </span>
  );
}

const outcome = (a: AttemptSummary) => (a.statusCode ? String(a.statusCode) : "no response");

/** One square per attempt allowed: filled once made, hollow while still available. */
export function AttemptTrack({ delivery }: { delivery: DeliverySummary }) {
  const made = delivery.attempts.slice(-12);
  const left =
    delivery.status === "pending" || delivery.status === "sending"
      ? delivery.attemptLimit - delivery.attemptCount
      : 0;
  const label = `${delivery.attemptCount} of ${delivery.attemptLimit} attempts made`;
  return (
    <span role="img" aria-label={label} className="inline-flex gap-1">
      {made.map((a) => (
        <span
          key={a.number}
          title={`Attempt ${a.number}: ${outcome(a)}`}
          className={`h-3.5 w-2 rounded-[2px] ${a.ok ? "bg-ok" : "bg-bad"}`}
        />
      ))}
      {Array.from({ length: left }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: identical placeholders
          key={i}
          className={`h-3.5 w-2 rounded-[2px] border ${i === 0 ? "border-wait" : "border-line"}`}
        />
      ))}
    </span>
  );
}
