import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export class UnsafeUrlError extends Error {}

function privateV4(address: string) {
  const [a = 0, b = 0] = address.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function privateV6(address: string) {
  const value = address.toLowerCase();
  if (value === "::" || value === "::1") return true;
  if (value.startsWith("::ffff:")) return privateV4(value.slice(7));
  return /^(fc|fd|fe8|fe9|fea|feb)/.test(value);
}

export function isPrivateAddress(address: string) {
  return isIP(address) === 6 ? privateV6(address) : privateV4(address);
}

/**
 * A webhook may only call the public internet over HTTPS: no localhost, no
 * private network, no cloud metadata address. The host is resolved and every
 * address checked, at registration and again before each delivery (so a DNS
 * change cannot point it inside). `allowPrivate` is for local development.
 */
export async function assertPublicUrl(raw: string, options: { allowPrivate: boolean }) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("Not a valid URL");
  }
  if (url.username || url.password) throw new UnsafeUrlError("The URL must not contain a user name or password");
  if (url.protocol !== "https:" && !(options.allowPrivate && url.protocol === "http:")) {
    throw new UnsafeUrlError("The URL must use https");
  }
  if (options.allowPrivate) return url;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new UnsafeUrlError("The URL must point to a public address");
  }
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((row) => row.address);
  } catch {
    throw new UnsafeUrlError("The host name does not resolve");
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new UnsafeUrlError("The URL must point to a public address");
  }
  return url;
}
