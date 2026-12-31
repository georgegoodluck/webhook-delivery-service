"use client";

import { useState } from "react";
import { sendEventAction } from "@/lib/actions";
import { ActionForm } from "./action-form";

const SAMPLES: Record<string, object> = {
  "order.created": { orderId: "ord_1042", total: 18500, currency: "NGN" },
  "invoice.paid": { invoiceId: "inv_311", amount: 4200, currency: "USD" },
  "user.signed_up": { userId: "usr_77", plan: "free" },
};
const pretty = (type: string) => JSON.stringify(SAMPLES[type], null, 2);

/** Sends to every matching endpoint, or to one when `endpointId` is given. */
export function SendEvent({ endpointId }: { endpointId?: string }) {
  const [type, setType] = useState("order.created");
  const [data, setData] = useState(pretty("order.created"));
  return (
    <ActionForm action={sendEventAction} submit="Send event">
      {endpointId && <input type="hidden" name="endpointId" value={endpointId} />}
      <div>
        <label className="label" htmlFor="event-type">
          Event type
        </label>
        <select
          id="event-type"
          name="type"
          className="field font-mono"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setData(pretty(e.target.value));
          }}
        >
          {Object.keys(SAMPLES).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="event-data">
          Payload
        </label>
        <textarea
          id="event-data"
          name="data"
          rows={5}
          spellCheck={false}
          className="field font-mono text-[13px]"
          value={data}
          onChange={(e) => setData(e.target.value)}
        />
      </div>
    </ActionForm>
  );
}
