"use client";

import { useState } from "react";
import type { Stats } from "@/lib/types";

const HEIGHT = 168;
const clock = (at: string) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * Successes rise from the baseline and failures hang below it, so the two are told apart by
 * position as well as by color.
 */
export function AttemptsChart({ stats }: { stats: Stats }) {
  const [active, setActive] = useState<number | null>(null);
  const { series } = stats;
  const maxOk = Math.max(1, ...series.map((s) => s.ok));
  const maxFailed = Math.max(1, ...series.map((s) => s.failed));
  const unit = (HEIGHT - 2) / (maxOk + maxFailed);
  const shown = active === null ? undefined : series[active];
  const total = (key: "ok" | "failed") => series.reduce((sum, s) => sum + s[key], 0);

  return (
    <figure>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm">
        <span className="text-muted" suppressHydrationWarning>
          {shown ? clock(shown.at) : stats.window === "1h" ? "Last hour" : "Last 24 hours"}
        </span>
        <span className="flex gap-4 tabular-nums">
          <Key className="bg-ok" label="Succeeded" value={shown?.ok ?? total("ok")} />
          <Key className="bg-bad" label="Failed" value={shown?.failed ?? total("failed")} />
        </span>
      </figcaption>
      <div
        className="mt-3 flex"
        style={{ height: HEIGHT }}
        onPointerLeave={() => setActive(null)}
        role="img"
        aria-label={`${total("ok")} attempts succeeded and ${total("failed")} failed`}
      >
        {series.map((s, i) => (
          <div
            key={s.at}
            onPointerEnter={() => setActive(i)}
            className={`flex flex-1 flex-col px-px ${active === i ? "bg-line/50" : ""}`}
          >
            <div
              className="flex items-end border-b border-muted/50"
              style={{ height: maxOk * unit }}
            >
              <div className="w-full rounded-t-[3px] bg-ok" style={{ height: s.ok * unit }} />
            </div>
            <div className="w-full rounded-b-[3px] bg-bad" style={{ height: s.failed * unit }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-xs text-muted">
        <span suppressHydrationWarning>{series[0] && clock(series[0].at)}</span>
        <span>now</span>
      </div>
    </figure>
  );
}

function Key({ className, label, value }: { className: string; label: string; value: number }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={`size-2.5 rounded-[2px] ${className}`} />
      <span className="text-muted">{label}</span>
      <span className="font-medium">{value}</span>
    </span>
  );
}
