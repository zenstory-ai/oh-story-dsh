import type { KeyboardEvent as ReactKeyboardEvent } from "react";

/** Roving-focus keyboard contract shared by every workbench tablist. */
export function handleTabKey<T extends string>(
  event: ReactKeyboardEvent<HTMLButtonElement>,
  values: readonly T[],
  current: T,
  select: (value: T) => void
): void {
  const currentIndex = values.indexOf(current);
  if (currentIndex < 0) return;
  let index: number | undefined;
  if (event.key === "Home") index = 0;
  else if (event.key === "End") index = values.length - 1;
  else if (event.key === "ArrowRight") index = (currentIndex + 1) % values.length;
  else if (event.key === "ArrowLeft") index = (currentIndex - 1 + values.length) % values.length;
  if (index === undefined) return;
  event.preventDefault();
  const value = values[index];
  if (value === undefined) return;
  select(value);
  event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role='tab']")[index]?.focus();
}

/** A question that is still open moves when another section is shown. The arrow keys that walk the tabs must not lose their place to it. */
export function isWalkingTabs(): boolean {
  return document.activeElement?.closest("[role='tab']") != null;
}

/**
 * Close transient workbench UI on Escape. DSH stops the running Turn on two Escapes that reach its
 * bubbling `window` listener without `preventDefault`, so this listens on `document`, which runs first.
 * An open modal owns Escape, so `panel` ignores it unless it is inside that modal.
 */
export function onEscape(panel: () => Element | null, close: () => void): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const element = panel();
    const modals = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')];
    if (modals.length > 0 && !modals.some((modal) => modal.contains(element))) return;
    event.preventDefault();
    close();
  };
  document.addEventListener("keydown", onKeyDown);
  return () => { document.removeEventListener("keydown", onKeyDown); };
}

/**
 * Resolve a canonical `/api/oh-story/*` endpoint relative to `document.baseURI` when running on
 * HTTP(S) so mount-prefix proxies, Electron IPC, and Web Workers work natively, falling back
 * cleanly to a root-relative path in non-HTTP / jsdom environments.
 */
export function ohStoryEndpointUrl(path: string): string {
  const relative = `api/oh-story/${path.replace(/^\/+/u, "")}`;
  const baseUri = typeof document === "object" && document !== null && typeof document.baseURI === "string"
    ? document.baseURI
    : undefined;
  if (baseUri !== undefined) {
    try {
      const parsedBase = new URL(baseUri);
      if (parsedBase.protocol === "http:" || parsedBase.protocol === "https:") {
        return new URL(relative, parsedBase).toString();
      }
    } catch {
      // Fall back below when document.baseURI is unavailable or non-HTTP.
    }
  }
  const origin = typeof globalThis.location === "object" && globalThis.location !== null && typeof globalThis.location.origin === "string"
    ? globalThis.location.origin
    : undefined;
  if (origin !== undefined && origin !== "null") {
    try {
      const parsedOrigin = new URL(origin);
      if (parsedOrigin.protocol === "http:" || parsedOrigin.protocol === "https:") {
        return new URL(`/${relative}`, parsedOrigin).toString();
      }
    } catch {
      // Fall back to root-relative path string below.
    }
  }
  return `/${relative}`;
}

/**
 * The listing request. A proxy that serves DSH under a path strips that path before the Host sees the
 * request, so the browser reports it: a game preview's Content-Security-Policy must name it.
 */
export function workspaceEndpoint(sessionId: string): string {
  const { pathname } = new URL(ohStoryEndpointUrl("workspace"), "http://localhost");
  const base = pathname.slice(0, -"api/oh-story/workspace".length);
  return `${endpoint("workspace", sessionId)}${base === "/" ? "" : `&base=${encodeURIComponent(base)}`}`;
}

export function endpoint(path: string, sessionId: string, file?: string, version?: string): string {
  const base = ohStoryEndpointUrl(path);
  const params = new URLSearchParams();
  params.set("sessionId", sessionId);
  if (file !== undefined) params.set("path", file);
  if (version !== undefined && version !== "") params.set("version", version);
  const query = params.toString();
  return query === "" ? base : `${base}${base.includes("?") ? "&" : "?"}${query}`;
}
