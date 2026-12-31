import type { Endpoint } from "@/lib/types";

export function EndpointFields({ endpoint }: { endpoint?: Endpoint }) {
  return (
    <>
      <div>
        <label className="label" htmlFor="url">
          URL
        </label>
        <input
          id="url"
          name="url"
          type="url"
          required
          className="field font-mono text-[13px]"
          placeholder="https://example.com/webhooks"
          defaultValue={endpoint?.url}
        />
      </div>
      <div>
        <label className="label" htmlFor="description">
          Name
        </label>
        <input
          id="description"
          name="description"
          maxLength={200}
          className="field"
          placeholder="Billing"
          defaultValue={endpoint?.description}
        />
      </div>
      <div>
        <label className="label" htmlFor="eventTypes">
          Event types
        </label>
        <input
          id="eventTypes"
          name="eventTypes"
          aria-describedby="eventTypes-help"
          className="field font-mono text-[13px]"
          placeholder="order.created, invoice.paid"
          defaultValue={endpoint?.eventTypes.join(", ")}
        />
        <p id="eventTypes-help" className="mt-1.5 text-sm text-muted">
          Leave empty to get every event.
        </p>
      </div>
      <div>
        <label className="label" htmlFor="ratePerSecond">
          Most requests per second
        </label>
        <input
          id="ratePerSecond"
          name="ratePerSecond"
          type="number"
          min={1}
          max={100}
          required
          className="field w-28"
          defaultValue={endpoint?.ratePerSecond ?? 10}
        />
      </div>
    </>
  );
}
