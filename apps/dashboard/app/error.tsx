"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <h1 className="text-2xl font-semibold">This page could not load</h1>
      <p className="mt-2 text-muted">The service may be restarting. Nothing you sent is lost.</p>
      <button type="button" className="button mt-5" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
