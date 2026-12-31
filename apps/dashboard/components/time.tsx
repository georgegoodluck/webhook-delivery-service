"use client";

import { useEffect, useState } from "react";
import { duration } from "@/lib/format";

/** "12 s ago" or "in 3 s", kept current, with the exact local time on hover. */
export function Time({ at }: { at: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const then = new Date(at);
  const seconds = Math.round((then.getTime() - now) / 1_000);
  const label =
    Math.abs(seconds) < 1 ? "now" : seconds > 0 ? `in ${span(seconds)}` : `${span(-seconds)} ago`;
  return (
    <time dateTime={at} title={then.toLocaleString()} suppressHydrationWarning>
      {label}
    </time>
  );
}

const span = (seconds: number) => (seconds < 60 ? `${seconds} s` : duration(seconds * 1_000));
