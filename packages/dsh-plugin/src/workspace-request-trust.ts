import type { IncomingHttpHeaders } from "node:http";

interface WorkspaceTrustRequest {
  readonly headers: IncomingHttpHeaders | Headers;
}

function header(headers: IncomingHttpHeaders | Headers, name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const value = headers[name];
  return typeof value === "string" ? value : undefined;
}

function hasUnsafeAuthorityChar(authority: string): boolean {
  if (/[\s;,@'"/\\?#]/u.test(authority)) return true;
  for (let index = 0; index < authority.length; index += 1) {
    const code = authority.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

function parseAuthority(authority: string, scheme: "http:" | "https:" = "http:"): URL | undefined {
  if (authority === "" || hasUnsafeAuthorityChar(authority)) return undefined;
  try {
    const parsed = new URL(`${scheme}//${authority}`);
    if (
      parsed.username !== ""
      || parsed.password !== ""
      || parsed.pathname !== "/"
      || parsed.search !== ""
      || parsed.hash !== ""
      || parsed.hostname === ""
    ) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

function canonicalAuthority(entry: string, url: URL): string {
  const other = url.protocol === "http:" ? "https:" : "http:";
  const port = url.port !== "" ? url.port : new URL(`${other}//${entry}`).port;
  return port === "" ? url.hostname : `${url.hostname}:${port}`;
}

function isLoopbackHostname(hostname: string): boolean {
  if (hostname === "localhost" || hostname === "[::1]") return true;
  const parts = hostname.split(".");
  return parts.length === 4
    && parts[0] === "127"
    && parts.every((part) => /^\d{1,3}$/u.test(part) && Number(part) <= 255);
}

function isSameAuthorityOrigin(origin: string, host: string): boolean {
  let originUrl: URL;
  try { originUrl = new URL(origin); }
  catch { return false; }
  const scheme = originUrl.protocol === "https:" ? "https:"
    : originUrl.protocol === "http:" ? "http:"
      : undefined;
  if (scheme === undefined) return false;
  const hostUrl = parseAuthority(host, scheme);
  return hostUrl !== undefined && originUrl.host === hostUrl.host;
}

/**
 * Validate a deprecated `trustedHosts` entry at plugin load, so a malformed list still fails loudly
 * during its deprecation release instead of being ignored silently.
 */
export function assertTrustedWorkspaceAuthority(entry: string): void {
  const url = parseAuthority(entry);
  if (url !== undefined && canonicalAuthority(entry, url) === entry.toLocaleLowerCase()) return;
  throw new Error(`oh-story: trustedHosts entry ${JSON.stringify(entry)} is not a bare host[:port] authority`);
}

/** Normalize a bare `host[:port]` authority for signing into a game preview token. */
export function normalizePreviewAuthority(
  authority: string | undefined,
  protocol: "http:" | "https:" = "http:"
): string | undefined {
  if (authority === undefined) return undefined;
  const trimmed = authority.trim();
  if (trimmed === "") return undefined;
  const parsed = parseAuthority(trimmed, protocol);
  return parsed === undefined ? undefined : canonicalAuthority(trimmed, parsed);
}

function matchesBoundPreviewAuthority(
  incomingAuthority: string,
  boundAuthority: string,
  protocol: "http:" | "https:" = "http:"
): boolean {
  const incoming = parseAuthority(incomingAuthority, protocol);
  const bound = parseAuthority(boundAuthority, protocol);
  if (incoming === undefined || bound === undefined) return false;
  if (incoming.host === bound.host) return true;
  return isLoopbackHostname(incoming.hostname)
    && isLoopbackHostname(bound.hostname)
    && incoming.port === bound.port;
}

/**
 * Authorize a `/oh-story/game-preview/<signed-token>/<path...>` request whose
 * verified HMAC token binds the minting request's normalized `Host` (`boundHost`).
 * Accepts the exact bound authority or a loopback alias on the same port
 * (`127.0.0.1` ↔ `localhost` ↔ `[::1]`) while rejecting third-party origins and
 * DNS-rebound hosts. The bound authority is the one DSH's Connection admitted when it served the
 * authenticated workspace request that minted the token, so this check needs no trust list of its
 * own: `client-connection.trustedHosts` decides which Hosts can mint.
 *
 * Accepted `Origin`s: none (a navigation or no-cors load), `null` (an opaque sandboxed frame), the
 * request's own authority, or a loopback alias on the same port.
 */
export function isBoundPreviewAssetRequest(
  request: WorkspaceTrustRequest,
  boundHost: string,
  protocol: "http:" | "https:" = "http:"
): boolean {
  const authority = header(request.headers, "host");
  if (authority === undefined) return false;
  if (!matchesBoundPreviewAuthority(authority, boundHost, protocol)) return false;
  const origin = header(request.headers, "origin");
  if (origin === undefined || origin === "null") return true;
  if (isSameAuthorityOrigin(origin, authority)) return true;
  try {
    const originUrl = new URL(origin);
    if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") return false;
    const hostUrl = parseAuthority(authority, originUrl.protocol);
    return hostUrl !== undefined
      && isLoopbackHostname(hostUrl.hostname)
      && isLoopbackHostname(originUrl.hostname)
      && originUrl.port === hostUrl.port;
  } catch {
    return false;
  }
}

/**
 * True when the request addresses a loopback alias of the bound authority rather than the bound
 * authority itself: `localhost:3080` for a token minted on `127.0.0.1:3080`. That origin differs
 * from the DSH page's, so the preview may keep its own origin there. A remote deployment has no
 * alias, so its previews are never isolated this way.
 */
export function isLoopbackAliasRequest(
  request: WorkspaceTrustRequest,
  boundHost: string,
  protocol: "http:" | "https:" = "http:"
): boolean {
  const authority = header(request.headers, "host");
  if (authority === undefined) return false;
  const incoming = parseAuthority(authority, protocol);
  const bound = parseAuthority(boundHost, protocol);
  return incoming !== undefined
    && bound !== undefined
    && incoming.host !== bound.host
    && matchesBoundPreviewAuthority(authority, boundHost, protocol);
}
