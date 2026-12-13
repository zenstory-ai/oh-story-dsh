import { useLayoutEffect, useRef } from "react";
import { moduleStylesheet } from "./dsh-dom-contract.js";
import { ohStoryEndpointUrl } from "./workbench-ui.js";

const WORKBENCH_STYLESHEET_ID = "oh-story-workbench-css";
/** The registration key `scripts/build-dsh-plugin.ts` emits the stylesheet under in `meta().stylesheets`. */
const WORKBENCH_STYLESHEET_PLUGIN = "@oh-story/dsh";
const WORKBENCH_STYLESHEET_PATH = "workbench.css";
const MAX_STYLESHEET_RETRIES = 3;

function scheduleWorkbenchStylesheetRetry(doc: Document, failedLink: HTMLLinkElement, attempt: number): void {
  if (attempt >= MAX_STYLESHEET_RETRIES || failedLink.dataset.ohStoryCssRetrying === "1") return;
  failedLink.dataset.ohStoryCssRetrying = "1";
  const baseUrl = ohStoryEndpointUrl("workbench.css");
  globalThis.setTimeout(() => {
    if (doc.head == null) return;
    const current = doc.getElementById(WORKBENCH_STYLESHEET_ID);
    if (current !== null && current !== failedLink) return;
    if (current !== null) current.remove();
    const nextAttempt = attempt + 1;
    const next = doc.createElement("link");
    next.id = WORKBENCH_STYLESHEET_ID;
    next.rel = "stylesheet";
    next.dataset.ohStoryCssRetries = String(nextAttempt);
    const retryUrl = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}retry=${String(nextAttempt)}`;
    next.href = retryUrl;
    attachWorkbenchStylesheetListeners(doc, next, nextAttempt);
    doc.head.appendChild(next);
  }, 600 * (attempt + 1));
}

function attachWorkbenchStylesheetListeners(doc: Document, link: HTMLLinkElement, attempt: number): void {
  if (link.dataset.ohStoryCssObserved === "1") return;
  link.dataset.ohStoryCssObserved = "1";
  link.addEventListener("load", () => {
    link.dataset.ohStoryCssState = "loaded";
  }, { once: true });
  link.addEventListener("error", () => {
    link.dataset.ohStoryCssState = "error";
    scheduleWorkbenchStylesheetRetry(doc, link, attempt);
  }, { once: true });
}

/**
 * Ensure the shared external workbench stylesheet is linked once in `<head>`.
 * On 0.2.2-rc.5 the Host's `webserver/index-inject` injects `#oh-story-workbench-css` on initial HTML
 * load (0.2.3-alpha.4+ hosts install the meta stylesheet instead and inject nothing; see
 * `hostInstallsModuleStylesheets`). This fallback handles dynamic plugin reloads, non-injected
 * hosts, and transient 401/503 retries without bundling CSS into JS.
 */
export function ensureWorkbenchStylesheet(doc: Document | null | undefined): void {
  if (doc?.head == null || typeof doc.getElementById !== "function" || typeof doc.createElement !== "function") return;
  const existing = doc.getElementById(WORKBENCH_STYLESHEET_ID);
  // DSH 0.2.3-alpha.4 and later install the registration's `meta().stylesheets` as a `<style>`
  // before any component mounts; the link (and the index-injected copy, which those Hosts no longer emit) is only for 0.2.2-rc.5,
  // whose module loader ignores `meta`. Exit: delete the link path with 0.2.2 support.
  if (typeof CSS === "object" && moduleStylesheet(doc, WORKBENCH_STYLESHEET_PLUGIN, WORKBENCH_STYLESHEET_PATH) !== null) {
    existing?.remove();
    return;
  }
  if (existing !== null) {
    if (existing instanceof HTMLLinkElement) {
      if (existing.dataset.ohStoryCssState === "loaded" || existing.sheet !== null) {
        existing.dataset.ohStoryCssState = "loaded";
        return;
      }
      const retries = Number.parseInt(existing.dataset.ohStoryCssRetries ?? "0", 10) || 0;
      if (existing.dataset.ohStoryCssState === "error") {
        scheduleWorkbenchStylesheetRetry(doc, existing, retries);
        return;
      }
      attachWorkbenchStylesheetListeners(doc, existing, retries);
      const perf = typeof globalThis.performance === "object" && typeof globalThis.performance.getEntriesByName === "function"
        ? globalThis.performance.getEntriesByName(existing.href)
        : [];
      if (doc.readyState === "complete" && existing.sheet === null && perf.length > 0) {
        existing.dataset.ohStoryCssState = "error";
        scheduleWorkbenchStylesheetRetry(doc, existing, retries);
      }
    }
    return;
  }
  const link = doc.createElement("link");
  link.id = WORKBENCH_STYLESHEET_ID;
  link.rel = "stylesheet";
  link.dataset.ohStoryCssRetries = "0";
  link.href = ohStoryEndpointUrl("workbench.css");
  attachWorkbenchStylesheetListeners(doc, link, 0);
  doc.head.appendChild(link);
}

export function useWorkbenchStylesheet(doc?: Document | null): void {
  useLayoutEffect(() => {
    ensureWorkbenchStylesheet(doc ?? (typeof globalThis.document === "object" ? globalThis.document : undefined));
  }, [doc]);
}

export function OnceWorkbenchStylesheet() {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    ensureWorkbenchStylesheet(ref.current?.ownerDocument ?? (typeof globalThis.document === "object" ? globalThis.document : undefined));
  }, []);
  return <span ref={ref} className="oh-story-bridge-marker" aria-hidden />;
}
