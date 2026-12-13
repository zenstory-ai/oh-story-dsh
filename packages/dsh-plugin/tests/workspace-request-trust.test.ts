import { describe, expect, it } from "vitest";
import * as trust from "../src/workspace-request-trust.js";
import {
  assertTrustedWorkspaceAuthority,
  isBoundPreviewAssetRequest,
  isLoopbackAliasRequest,
  normalizePreviewAuthority
} from "../src/workspace-request-trust.js";

function request(headers: Record<string, string | undefined>) {
  return { headers };
}

describe("workspace browser trust", () => {
  it("keeps no trust list of its own: DSH's Connection decides which Hosts mint preview tokens", () => {
    // The forked Host/Origin fence (and its plugin-level trustedHosts list) is gone; only the
    // Host-bound token check and the deprecated option's syntax validation remain.
    expect(Object.keys(trust).sort()).toEqual([
      "assertTrustedWorkspaceAuthority",
      "isBoundPreviewAssetRequest",
      "isLoopbackAliasRequest",
      "normalizePreviewAuthority"
    ]);
  });

  it("isolates a preview only on a loopback alias of the minting Host, never on the DSH page's own or a remote authority", () => {
    expect(isLoopbackAliasRequest(request({ host: "localhost:3080" }), "127.0.0.1:3080")).toBe(true);
    expect(isLoopbackAliasRequest(request({ host: "127.0.0.1:3080" }), "localhost:3080")).toBe(true);
    // Same authority as the DSH page: the preview must stay opaque.
    expect(isLoopbackAliasRequest(request({ host: "127.0.0.1:3080" }), "127.0.0.1:3080")).toBe(false);
    // A remote deployment has no alias.
    expect(isLoopbackAliasRequest(request({ host: "studio.example.com" }), "studio.example.com")).toBe(false);
    expect(isLoopbackAliasRequest(request({ host: "localhost:3080" }), "studio.example.com:3080")).toBe(false);
    expect(isLoopbackAliasRequest(request({ host: "localhost:9999" }), "127.0.0.1:3080")).toBe(false);
    expect(isLoopbackAliasRequest(request({}), "127.0.0.1:3080")).toBe(false);
  });

  it("validates configured authorities without widening malformed entries", () => {
    expect(() => { assertTrustedWorkspaceAuthority("studio.internal:3080"); }).not.toThrow();
    for (const entry of ["studio.internal/path", "user@studio.internal", " studio.internal", "studio.internal:"]) {
      expect(() => { assertTrustedWorkspaceAuthority(entry); }).toThrow(/bare host\[:port\] authority/u);
    }
  });

  it("authorizes Host-bound preview tokens for remote authorities and loopback aliases while rejecting rebinding and third-party origins", () => {
    expect(normalizePreviewAuthority("Studio.Example.COM:8443")).toBe("studio.example.com:8443");
    expect(normalizePreviewAuthority("127.0.0.1:3080")).toBe("127.0.0.1:3080");
    expect(isBoundPreviewAssetRequest(request({
      host: "studio.example.com",
      origin: "https://studio.example.com"
    }), "studio.example.com")).toBe(true);
    expect(isBoundPreviewAssetRequest(request({
      host: "studio.example.com",
      origin: "null",
      "sec-fetch-site": "cross-site"
    }), "studio.example.com")).toBe(true);
    // Loopback alias swap (127.0.0.1 ↔ localhost ↔ [::1]) on the same port stays allowed.
    expect(isBoundPreviewAssetRequest(request({
      host: "localhost:3080",
      origin: "null"
    }), "127.0.0.1:3080")).toBe(true);
    expect(isBoundPreviewAssetRequest(request({
      host: "[::1]:3080",
      origin: "http://127.0.0.1:3080"
    }), "127.0.0.1:3080")).toBe(true);
    // Port mismatch, DNS rebinding, and third-party origins are rejected.
    expect(isBoundPreviewAssetRequest(request({ host: "localhost:9999" }), "127.0.0.1:3080")).toBe(false);
    expect(isBoundPreviewAssetRequest(request({ host: "evil.example", origin: "null" }), "studio.example.com")).toBe(false);
    expect(isBoundPreviewAssetRequest(request({
      host: "studio.example.com",
      origin: "https://evil.example"
    }), "studio.example.com")).toBe(false);
  });

  it("rejects non-bare authorities and CSP/header-injection payloads in Host headers", () => {
    const payloads = [
      "127.0.0.1:3080/;script-src *",
      "127.0.0.1:3080;script-src 'unsafe-eval'",
      "127.0.0.1:3080/path",
      "127.0.0.1:3080?x=1",
      "127.0.0.1:3080#frag",
      "user:pass@127.0.0.1:3080",
      "@127.0.0.1:3080",
      "127.0.0.1:3080\r\nX-Injected: 1",
      "127.0.0.1:3080,evil.example"
    ];
    for (const host of payloads) {
      expect(normalizePreviewAuthority(host), host).toBeUndefined();
      expect(isBoundPreviewAssetRequest(request({ host }), "127.0.0.1:3080"), host).toBe(false);
      expect(() => { assertTrustedWorkspaceAuthority(host); }, host).toThrow(/bare host\[:port\] authority/u);
    }
  });
});
