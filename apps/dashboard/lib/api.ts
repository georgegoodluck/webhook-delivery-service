import "server-only";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import type { Workspace } from "./types";

const API_URL = process.env.API_URL ?? "http://localhost:4000";
const SESSION = "session";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Options {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
}

async function request<T>(path: string, key: string | undefined, options: Options): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    method: options.method ?? "GET",
    cache: "no-store",
    headers: {
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  }).catch(() => {
    throw new ApiError(503, "The API cannot be reached right now. Try again shortly.");
  });
  if (response.status === 204) return undefined as T;
  const json = await response.json();
  if (!response.ok) {
    throw new ApiError(response.status, json.error?.message ?? "The request failed");
  }
  return json;
}

/** Calls the API as the signed-in workspace. The key stays on the server. */
export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const key = (await cookies()).get(SESSION)?.value;
  if (!key) redirect("/");
  try {
    return await request<T>(path, key, options);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/?expired=1");
    throw err;
  }
}

/** For pages: a missing record shows the 404 page. */
export async function load<T>(path: string): Promise<T> {
  try {
    return await api<T>(path);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
}

export const getWorkspace = cache(() => api<Workspace>("/v1/workspace"));

export async function startDemo() {
  // The API limits demos per visitor, so it needs the visitor's address, not this server's.
  const forwarded = (await headers()).get("x-forwarded-for")?.split(",").at(-1)?.trim();
  const { apiKey } = await request<{ apiKey: string }>("/v1/demo", undefined, {
    method: "POST",
    ...(forwarded ? { headers: { "x-forwarded-for": forwarded } } : {}),
  });
  await saveSession(apiKey);
}

export async function signIn(key: string) {
  await request("/v1/workspace", key, {});
  await saveSession(key);
}

async function saveSession(key: string) {
  const secure = (await headers()).get("x-forwarded-proto") === "https";
  (await cookies()).set(SESSION, key, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
}

export async function signOut() {
  (await cookies()).delete(SESSION);
}
