"use client";

import { type ReactNode, startTransition, useActionState, useState, useTransition } from "react";
import type { FormState } from "@/lib/actions";

export function Feedback({ state }: { state: FormState }) {
  return (
    <p
      role="status"
      className={`text-sm empty:hidden ${state.error ? "text-bad-ink" : "text-ok-ink"}`}
    >
      {state.error ?? state.message}
    </p>
  );
}

/** A form whose action reports back in place. */
export function ActionForm({
  action,
  submit,
  children,
  className = "space-y-4",
}: {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  submit: string;
  children: ReactNode;
  className?: string;
}) {
  const [state, run, busy] = useActionState(action, {});
  return (
    // onSubmit rather than `action`, because React resets an `action` form, losing what was typed.
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        startTransition(() => run(form));
      }}
    >
      {children}
      <div className="flex min-h-9 flex-wrap items-center gap-3">
        <button type="submit" className="button button-primary" disabled={busy}>
          {submit}
        </button>
        <Feedback state={state} />
      </div>
    </form>
  );
}

/** A button that runs one action and shows how it went. */
export function ActionButton({
  action,
  children,
  confirm,
  className = "button",
}: {
  action: () => Promise<FormState>;
  children: ReactNode;
  /** When set, a second click on a button with this label is needed. */
  confirm?: string;
  className?: string;
}) {
  const [busy, start] = useTransition();
  const [state, setState] = useState<FormState>({});
  const [asking, setAsking] = useState(false);
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <button
        type="button"
        className={asking ? "button border-bad text-bad-ink" : className}
        disabled={busy}
        onBlur={() => setAsking(false)}
        onClick={() => {
          if (confirm && !asking) return setAsking(true);
          setAsking(false);
          start(async () => setState((await action()) ?? {}));
        }}
      >
        {asking ? confirm : children}
      </button>
      <Feedback state={state} />
    </span>
  );
}
