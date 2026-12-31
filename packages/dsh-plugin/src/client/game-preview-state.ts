import { message, type I18n, type PlainKey, type UiText } from "./i18n.js";

/** What the out-of-band probe learned about the build the frame is showing. */
export type PreviewProbeResult = "pending" | "ok" | "failed";

export interface GamePreviewObservation {
  /** The iframe fired `load`. It also fires for an HTTP error page, so it never proves the build works. */
  readonly frameLoaded: boolean;
  readonly frameError: boolean;
  readonly probe: PreviewProbeResult;
  /** The Agent is writing into this project's files right now. */
  readonly building: boolean;
  /** A newer build exists than the one the creator accepted. */
  readonly pending: boolean;
  readonly isolated: boolean;
  /** Files are missing while the Session still runs: the build is not finished, not broken. */
  readonly unfinished?: boolean | undefined;
  /** Optional runtime JS error or resource failure reported from the preview frame. */
  readonly runtimeError?: string | null | undefined;
}

export interface GamePreviewStatus {
  readonly tone: "error" | "building" | "ready" | "loading";
  readonly label: PlainKey;
}

export interface GamePreviewErrorPayload {
  readonly type?: unknown;
  readonly message?: unknown;
  readonly filename?: unknown;
  readonly lineno?: unknown;
  readonly colno?: unknown;
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : undefined;
}

/** A game file by its path in the build: the signed preview address says nothing to a creator. */
function withoutPreviewAddress(text: string): string {
  return text.replace(/https?:\/\/[^\s"'()]+?\/oh-story\/game-preview\/[^/\s]+\/([^\s"'()?#:]*)(?:[?#][^\s"'():]*)?/gu, (_address, path: string) => {
    try { return decodeURIComponent(path); }
    catch { return path; }
  });
}

/** What a preview reports for a file the page asked for and did not get. */
const MISSING_FILE = /^Resource failed to load: (.+)$/su;

/** Whether every error is a file the page asked for and did not get, as while the Agent still writes them. */
export function onlyMissingFiles(errors: readonly string[]): boolean {
  return errors.length > 0 && errors.every((error) => MISSING_FILE.test(error));
}

/** An error as the creator reads it: a missing file by its name, anything else in the game's own words. */
export function runtimeErrorText(error: string): UiText {
  const file = MISSING_FILE.exec(error)?.[1];
  return file === undefined ? error : message("game.preview.error.missingFile", { file });
}

export function normalizeRuntimeError(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = withoutPreviewAddress(value.trim());
    return trimmed === "" ? null : trimmed.slice(0, 400);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const payload = value as GamePreviewErrorPayload;
  const reported = typeof payload.message === "string" ? withoutPreviewAddress(payload.message.trim()) : "";
  if (reported === "") return null;
  if (MISSING_FILE.test(reported)) return reported.slice(0, 400);
  const filename = typeof payload.filename === "string" ? withoutPreviewAddress(payload.filename.trim()) : "";
  const lineno = positiveInteger(payload.lineno);
  const colno = positiveInteger(payload.colno);
  let location = "";
  if (filename !== "") {
    if (lineno !== undefined) {
      location = `${filename}:${String(lineno)}${colno === undefined ? "" : `:${String(colno)}`}`;
    } else if (!reported.includes(filename)) {
      location = filename;
    }
  } else if (lineno !== undefined) {
    location = `line ${String(lineno)}${colno === undefined ? "" : `:${String(colno)}`}`;
  }
  const formatted = location === "" ? reported : `${reported} (${location})`;
  return formatted.slice(0, 400);
}

export function clearRuntimeError(): null {
  return null;
}

export function appendRuntimeError(
  errors: readonly string[],
  next: string | null | undefined,
  limit = 10
): readonly string[] {
  const normalized = normalizeRuntimeError(next);
  if (normalized === null) return errors;
  const max = Math.max(1, Math.trunc(limit));
  if (errors.includes(normalized)) return errors;
  const combined = [...errors, normalized];
  return combined.length > max ? combined.slice(combined.length - max) : combined;
}

export function formatRuntimeErrorPrompt({ t }: I18n, title: string, runtimeError: string): string {
  return t("game.preview.error.prompt", { title, error: runtimeErrorText(runtimeError) });
}

export function formatRuntimeErrorsPrompt(i18n: I18n, title: string, errors: readonly string[]): string {
  const cleaned = errors
    .map((item) => normalizeRuntimeError(item))
    .filter((item): item is string => item !== null);
  if (cleaned.length <= 1) {
    return formatRuntimeErrorPrompt(i18n, title, cleaned[0] ?? "");
  }
  const numbered = cleaned.map((item, index) => `${String(index + 1)}. ${i18n.text(runtimeErrorText(item))}`).join("\n");
  return i18n.t("game.preview.error.promptSeveral", { title, count: cleaned.length, errors: numbered });
}

/** 讨论试玩, with the scene on screen; without one the creator finishes the sentence. */
export function discussPlayPrompt({ t }: I18n, title: string, scene: string | undefined): string {
  return scene === undefined
    ? t("game.preview.discuss.prompt", { title })
    : t("game.preview.discuss.scenePrompt", { title, scene: scene.replace(/[。，；]$/u, "") });
}

/**
 * The status line describes the build on screen. A probe or runtime failure while the Agent rewrites
 * the files, or for a build that a newer one has already replaced, says nothing about what to
 * do next, so building and a waiting new version take precedence over a failure.
 */
export function gamePreviewStatus(state: GamePreviewObservation): GamePreviewStatus {
  const failed = state.frameError || state.probe === "failed";
  const runtimeError = normalizeRuntimeError(state.runtimeError);
  if (state.building) return { tone: "building", label: "game.preview.building" };
  if (state.pending) return { tone: state.frameLoaded && !failed && runtimeError === null ? "ready" : "loading", label: "game.preview.newReady" };
  if (state.unfinished === true) return { tone: "building", label: "game.preview.unfinished" };
  if (failed) return { tone: "error", label: "game.preview.failed" };
  if (runtimeError !== null) return { tone: "error", label: "game.preview.crashed" };
  if (state.frameLoaded) {
    return { tone: "ready", label: state.isolated ? "game.preview.loaded" : "game.preview.loadedNoSaves" };
  }
  return { tone: "loading", label: "game.preview.loading" };
}

/**
 * The preview runs on the other loopback alias (127.0.0.1 ↔ localhost) under both http: and https:
 * so its storage is isolated from DSH. A `fetch` there is cross-site, and the route rightly refuses
 * cross-site reads, so the probe asks the same route on the page's own origin, which serves the same bytes.
 */
export function previewUrls(path: string, version: string, revision: number, origin: string): {
  readonly href: string;
  readonly probeHref: string;
  readonly isolated: boolean;
} {
  const parsedOrigin = new URL(origin);
  const url = new URL(path, parsedOrigin);
  url.searchParams.set("build", version);
  url.searchParams.set("reload", String(revision));
  const probeHref = url.toString();
  if (url.protocol === "http:" || url.protocol === "https:") {
    if (url.hostname === "127.0.0.1") url.hostname = "localhost";
    else if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  }
  return { href: url.toString(), probeHref, isolated: url.origin !== parsedOrigin.origin };
}
