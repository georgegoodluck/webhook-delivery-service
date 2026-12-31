import { Fragment } from "react";
import { duration } from "@/lib/format";
import type { Attempt, Status } from "@/lib/types";
import { Time } from "./time";

/** Every attempt in order, with the wait between them drawn as part of the line. */
export function Timeline({
  attempts,
  status,
  nextAttemptAt,
}: {
  attempts: Attempt[];
  status: Status;
  nextAttemptAt: string | null;
}) {
  return (
    <ol>
      {attempts.map((a, i) => {
        const previous = attempts[i - 1];
        const waited = previous
          ? Date.parse(a.startedAt) - Date.parse(previous.startedAt) - previous.durationMs
          : 0;
        return (
          <Fragment key={a.number}>
            {previous && <Gap>waited {duration(waited)}</Gap>}
            <li className="grid grid-cols-[1.75rem_1fr] items-start gap-x-3">
              <Marker tone={a.ok ? "ok" : "bad"}>{a.number}</Marker>
              <div className="min-w-0 pt-0.5">
                <p className="flex flex-wrap items-baseline gap-x-3">
                  <span className={`font-medium ${a.ok ? "text-ok-ink" : "text-bad-ink"}`}>
                    {a.statusCode ? `HTTP ${a.statusCode}` : "No response"}
                  </span>
                  <span className="text-sm text-muted">answered in {duration(a.durationMs)}</span>
                </p>
                {(a.error || a.responseBody) && (
                  <pre className="mt-1 max-h-32 overflow-auto font-mono text-xs break-all whitespace-pre-wrap text-muted">
                    {a.error ?? a.responseBody}
                  </pre>
                )}
              </div>
            </li>
          </Fragment>
        );
      })}
      {(status === "pending" || status === "sending") && (
        <>
          {attempts.length > 0 && <Gap>backing off</Gap>}
          <li className="grid grid-cols-[1.75rem_1fr] items-center gap-x-3">
            <Marker tone="wait">{(attempts.at(-1)?.number ?? 0) + 1}</Marker>
            <p className="text-sm text-muted">
              {status === "sending" ? (
                "Sending now"
              ) : (
                <>Next attempt {nextAttemptAt && <Time at={nextAttemptAt} />}</>
              )}
            </p>
          </li>
        </>
      )}
    </ol>
  );
}

function Gap({ children }: { children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[1.75rem_1fr] items-center gap-x-3">
      <span aria-hidden className="mx-auto h-9 border-l border-dashed border-muted" />
      <span className="font-mono text-xs text-muted">{children}</span>
    </li>
  );
}

const TONES = {
  ok: "bg-ok text-surface",
  bad: "bg-bad text-surface",
  wait: "border border-dashed border-wait text-wait-ink",
};

function Marker({ tone, children }: { tone: keyof typeof TONES; children: React.ReactNode }) {
  return (
    <span
      className={`grid size-7 place-items-center rounded-md font-mono text-xs font-semibold ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}
