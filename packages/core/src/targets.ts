import { lookup } from "node:dns";
import type { LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";

export interface TargetPolicy {
  receiverBaseUrl: string;
  allowPrivate: boolean;
}

export class BlockedTargetError extends Error {}

/** Only globally routable addresses: not loopback, RFC 1918, link-local or cloud metadata. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  // `process` unwraps IPv4-mapped IPv6, so ::ffff:169.254.169.254 cannot slip through.
  return ipaddr.process(address).range() === "unicast";
}

export const isReceiverUrl = (url: string, policy: TargetPolicy) =>
  new URL(url).href.startsWith(`${new URL(policy.receiverBaseUrl).origin}/receiver/`);

/** Checks what can be known from the URL alone. Names are checked again when connecting. */
export function assertAllowedUrl(raw: string, policy: TargetPolicy): void {
  const url = new URL(raw);
  if (url.username || url.password) throw new BlockedTargetError("URL must not hold credentials");
  if (isReceiverUrl(raw, policy)) return;
  if (policy.allowPrivate) {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new BlockedTargetError("URL must use http or https");
    }
    return;
  }
  if (url.protocol !== "https:") throw new BlockedTargetError("URL must use https");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (ipaddr.isValid(host) && !isPublicAddress(host)) {
    throw new BlockedTargetError("URL points to a private address");
  }
}

/**
 * DNS lookup that refuses private addresses. It runs as part of opening the socket, so the
 * address checked is the address used. Resolving first and connecting later would let a
 * hostname change its answer in between (DNS rebinding).
 */
export const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    const allowed = addresses.filter((a) => isPublicAddress(a.address));
    const first = allowed[0];
    if (!first) {
      return callback(new BlockedTargetError(`${hostname} resolves to a private address`), "", 0);
    }
    if (options.all) return callback(null, allowed);
    callback(null, first.address, first.family);
  });
};
