"use client";

import { useState, useTransition } from "react";
import { type FormState, revealSecretAction, rotateSecretAction } from "@/lib/actions";

export function Secret({ endpointId }: { endpointId: string }) {
  const [state, setState] = useState<FormState>({});
  const [asking, setAsking] = useState(false);
  const [busy, start] = useTransition();
  const run = (action: (id: string) => Promise<FormState>) =>
    start(async () => setState(await action(endpointId)));
  return (
    <div className="space-y-3">
      <code className="field block overflow-x-auto font-mono text-[13px] whitespace-nowrap">
        {state.message ?? "whsec_••••••••••••••••••••••••••••••••"}
      </code>
      <div className="flex flex-wrap gap-2">
        {state.message ? (
          <button type="button" className="button" onClick={() => setState({})}>
            Hide
          </button>
        ) : (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => run(revealSecretAction)}
          >
            Reveal
          </button>
        )}
        <button
          type="button"
          className="button"
          disabled={busy}
          onBlur={() => setAsking(false)}
          onClick={() => {
            if (asking) run(rotateSecretAction);
            setAsking(!asking);
          }}
        >
          {asking ? "Yes, make a new secret" : "Rotate"}
        </button>
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-bad-ink">
          {state.error}
        </p>
      )}
    </div>
  );
}
