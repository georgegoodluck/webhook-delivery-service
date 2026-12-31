"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiError, api, signIn, signOut, startDemo } from "./api";
import type { Endpoint } from "./types";

export interface FormState {
  error?: string;
  message?: string;
}

/** Turns the API's errors into form messages. Anything else, redirects included, passes through. */
async function attempt(run: () => Promise<FormState>): Promise<FormState> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ApiError) return { error: err.message };
    throw err;
  }
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export async function startDemoAction(): Promise<FormState> {
  const failed = await attempt(async () => {
    await startDemo();
    return {};
  });
  if (failed.error) return failed;
  redirect("/overview");
}

export async function signInAction(_: FormState, form: FormData): Promise<FormState> {
  const key = text(form, "key");
  if (!key) return { error: "Enter your API key" };
  const failed = await attempt(async () => {
    await signIn(key);
    return {};
  });
  if (failed.error) return failed;
  redirect("/overview");
}

export async function signOutAction() {
  await signOut();
  redirect("/");
}

export async function sendEventAction(_: FormState, form: FormData): Promise<FormState> {
  let data: unknown;
  try {
    data = JSON.parse(text(form, "data"));
  } catch {
    return { error: "The payload is not valid JSON" };
  }
  const endpointId = text(form, "endpointId");
  return attempt(async () => {
    const { deliveryCount } = await api<{ deliveryCount: number }>("/v1/events", {
      method: "POST",
      body: { type: text(form, "type"), data, ...(endpointId ? { endpointId } : {}) },
      headers: { "idempotency-key": randomUUID() },
    });
    revalidatePath("/", "layout");
    if (deliveryCount === 0) return { error: "Sent, but no enabled endpoint wants this event" };
    return {
      message: `Sent to ${deliveryCount} ${deliveryCount === 1 ? "endpoint" : "endpoints"}`,
    };
  });
}

function endpointBody(form: FormData) {
  return {
    url: text(form, "url"),
    description: text(form, "description"),
    eventTypes: text(form, "eventTypes")
      .split(/[\s,]+/)
      .filter(Boolean),
    ratePerSecond: Number(text(form, "ratePerSecond")),
  };
}

export async function createEndpointAction(_: FormState, form: FormData): Promise<FormState> {
  let id = "";
  const failed = await attempt(async () => {
    const created = await api<Endpoint>("/v1/endpoints", {
      method: "POST",
      body: endpointBody(form),
    });
    id = created.id;
    return {};
  });
  if (failed.error) return failed;
  redirect(`/endpoints/${id}`);
}

export async function updateEndpointAction(
  id: string,
  _: FormState,
  form: FormData,
): Promise<FormState> {
  return attempt(async () => {
    await api(`/v1/endpoints/${id}`, { method: "PATCH", body: endpointBody(form) });
    revalidatePath("/", "layout");
    return { message: "Saved" };
  });
}

export async function setEnabledAction(id: string, enabled: boolean): Promise<FormState> {
  return attempt(async () => {
    await api(`/v1/endpoints/${id}`, { method: "PATCH", body: { enabled } });
    revalidatePath("/", "layout");
    return { message: enabled ? "Enabled" : "Disabled" };
  });
}

export async function deleteEndpointAction(id: string): Promise<FormState> {
  const failed = await attempt(async () => {
    await api(`/v1/endpoints/${id}`, { method: "DELETE" });
    return {};
  });
  if (failed.error) return failed;
  redirect("/endpoints");
}

export async function revealSecretAction(id: string): Promise<FormState> {
  return attempt(async () => {
    const { secret } = await api<{ secret: string }>(`/v1/endpoints/${id}/secret`);
    return { message: secret };
  });
}

export async function rotateSecretAction(id: string): Promise<FormState> {
  return attempt(async () => {
    const { secret } = await api<{ secret: string }>(`/v1/endpoints/${id}/rotate-secret`, {
      method: "POST",
    });
    revalidatePath("/", "layout");
    return { message: secret };
  });
}

export async function replayDeliveryAction(id: string): Promise<FormState> {
  return attempt(async () => {
    await api(`/v1/deliveries/${id}/replay`, { method: "POST" });
    revalidatePath("/", "layout");
    return { message: "Queued again" };
  });
}

export async function replayEndpointAction(id: string): Promise<FormState> {
  return attempt(async () => {
    const { replayed } = await api<{ replayed: number }>(`/v1/endpoints/${id}/replay`, {
      method: "POST",
    });
    revalidatePath("/", "layout");
    return {
      message: replayed === 0 ? "Nothing to replay" : `Queued ${replayed} again`,
    };
  });
}
