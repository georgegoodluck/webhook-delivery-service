import { ActionButton, ActionForm } from "@/components/action-form";
import { Timeline } from "@/components/timeline";
import { signInAction, startDemoAction } from "@/lib/actions";
import type { Attempt } from "@/lib/types";

const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1_000).toISOString();
const unavailable = '{"error":"Restarting, try again shortly"}';
const EXAMPLE: Attempt[] = [
  { number: 1, ok: false, statusCode: 503, startedAt: at(0) },
  { number: 2, ok: false, statusCode: 503, startedAt: at(2.2) },
  { number: 3, ok: true, statusCode: 200, startedAt: at(6.1) },
].map((a) => ({
  ...a,
  error: null,
  durationMs: a.ok ? 38 : 12,
  responseBody: a.ok ? '{"received":true}' : unavailable,
}));

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ expired?: string }>;
}) {
  const { expired } = await searchParams;
  return (
    <main className="mx-auto max-w-5xl px-5 py-12 sm:py-20">
      {expired && (
        <p role="status" className="panel mb-10 px-4 py-3 text-sm">
          Your session has ended. Start a new demo, or sign in again.
        </p>
      )}
      <div className="grid gap-12 md:grid-cols-[1.1fr_1fr] md:gap-16">
        <div>
          <p className="text-sm font-medium text-muted">Webhook Delivery Service</p>
          <h1 className="mt-3 text-4xl leading-[1.1] font-semibold tracking-tight sm:text-5xl">
            Webhooks that keep trying until they arrive
          </h1>
          <p className="mt-5 max-w-[46ch] text-lg text-muted">
            Publish an event once. Every endpoint gets a signed request, failures retry with growing
            waits, and each attempt is kept for you to inspect or replay.
          </p>
          <div className="mt-8">
            <ActionButton
              action={startDemoAction}
              className="button button-primary h-11 px-5 text-base"
            >
              Try the live demo
            </ActionButton>
            <p className="mt-3 text-sm text-muted">
              No sign-up. You get a private workspace for 24 hours, with one healthy, one flaky and
              one broken endpoint.
            </p>
          </div>
        </div>
        <section className="panel self-start p-6" aria-label="Example delivery">
          <p className="mb-5 flex items-baseline justify-between gap-4">
            <span className="font-mono text-sm">order.created</span>
            <span className="text-sm text-muted">to Inventory</span>
          </p>
          <Timeline attempts={EXAMPLE} status="delivered" nextAttemptAt={null} />
        </section>
      </div>
      <section className="mt-16 max-w-md border-t border-line pt-8">
        <h2 className="font-semibold">Have a workspace?</h2>
        <ActionForm action={signInAction} submit="Sign in" className="mt-3 space-y-3">
          <label className="label" htmlFor="key">
            API key
          </label>
          <input
            id="key"
            name="key"
            type="password"
            autoComplete="current-password"
            className="field font-mono"
            placeholder="wds_…"
          />
        </ActionForm>
      </section>
    </main>
  );
}
