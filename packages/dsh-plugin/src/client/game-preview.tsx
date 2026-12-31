import { useEffect, useRef, useState } from "react";
import { appendRuntimeError, discussPlayPrompt, formatRuntimeErrorsPrompt, gamePreviewStatus, normalizeRuntimeError, onlyMissingFiles, previewUrls, runtimeErrorText } from "./game-preview-state.js";
import type { GameProject } from "./game-workspace-types.js";
import { useI18n, type PlainKey } from "./i18n.js";
import { CloseIcon, GameSparkIcon, RefreshIcon } from "./workbench-icons.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

/**
 * An iframe fires `load`, not `error`, when a navigation commits an HTTP error response, so the
 * frame's own events cannot tell a working preview from the route's JSON error body. Probe the
 * same build out of band (on the page's own origin, see previewUrls) and report a non-OK or
 * non-HTML answer as a real failure.
 */
function PreviewProbe({ href, onResult }: { readonly href: string; readonly onResult: (href: string, result: "ok" | "failed") => void }) {
  // Hold the callback in a ref so an inline arrow from the caller cannot re-trigger the probe.
  const resultRef = useRef(onResult);
  useEffect(() => { resultRef.current = onResult; }, [onResult]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(href, { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return;
        // Only the headers count; a body left unread would hold its connection to DSH.
        void response.body?.cancel();
        const type = response.headers.get("content-type") ?? "";
        resultRef.current(href, response.ok && type.includes("text/html") ? "ok" : "failed");
      })
      .catch(() => { if (!controller.signal.aborted) resultRef.current(href, "failed"); });
    return () => { controller.abort(); };
  }, [href]);
  return null;
}

/** A build this old is complete enough to show: the Agent writes the next file of one within a moment. */
const SETTLED_BUILD_MS = 1_200;
/** How long the game gets to say which scene it shows; a page still starting up does not answer. */
const SCENE_ANSWER_MS = 250;

export function GamePreview({ project, building, sessionRunning = false, visible = true, onDiscuss }: {
  readonly project: GameProject;
  readonly building: boolean;
  readonly sessionRunning?: boolean | undefined;
  /** 试玩 is on screen. */
  readonly visible?: boolean | undefined;
  readonly onDiscuss: (prompt: string) => void;
}) {
  const i18n = useI18n();
  const { t, text } = i18n;
  const shellRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFullscreenFocus = useRef(false);
  const [focused, setFocused] = useState(false);
  // The game starts when the creator first opens 试玩, and is theirs once they click into it.
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);
  const [played, setPlayed] = useState(false);
  if (focused && !played) setPlayed(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [runtimeErrors, setRuntimeErrors] = useState<readonly string[]>([]);
  const [errorsExpanded, setErrorsExpanded] = useState(false);
  const [probe, setProbe] = useState<{ readonly href: string; readonly result: "ok" | "failed" }>();
  const [revision, setRevision] = useState(0);
  const lastPlayable = useRef<GameProject>(project);
  if (project.previewReady) lastPlayable.current = project;
  const [acceptedVersion, setLoadedVersion] = useState<string | undefined>(project.previewReady ? project.previewVersion : undefined);
  const [acceptedPreviewUrl, setAcceptedPreviewUrl] = useState<string | undefined>(project.previewReady ? project.previewUrl : undefined);
  const loadedVersion = acceptedVersion ?? project.previewVersion;
  useEffect(() => {
    if (project.previewReady && acceptedVersion === undefined) {
      setLoadedVersion(project.previewVersion);
      setAcceptedPreviewUrl(project.previewUrl);
    }
  }, [acceptedVersion, project.previewReady, project.previewUrl, project.previewVersion]);
  // Nobody has touched this build yet, so a newer one takes its place, along with the errors of the old.
  const outdated = !played && project.previewReady && acceptedVersion !== undefined && acceptedVersion !== project.previewVersion;
  useEffect(() => {
    if (!outdated || building) return;
    const adopt = (): void => {
      setLoaded(false);
      setLoadError(false);
      setRuntimeErrors([]);
      setErrorsExpanded(false);
      setLoadedVersion(project.previewVersion);
      setAcceptedPreviewUrl(project.previewUrl);
    };
    if (!opened) { adopt(); return; }
    const timer = globalThis.setTimeout(adopt, SETTLED_BUILD_MS);
    return () => { globalThis.clearTimeout(timer); };
  }, [building, opened, outdated, project.previewUrl, project.previewVersion]);
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenNotice, setFullscreenNotice] = useState<PlainKey>();
  useEffect(() => {
    const document = shellRef.current?.ownerDocument;
    if (document === undefined) return;
    const sync = (): void => {
      const active = shellRef.current !== null && document.fullscreenElement === shellRef.current;
      setIsFullscreen(active);
      if (document.fullscreenElement !== null || !restoreFullscreenFocus.current) return;
      restoreFullscreenFocus.current = false;
      fullscreenButtonRef.current?.focus();
    };
    document.addEventListener("fullscreenchange", sync);
    return () => { document.removeEventListener("fullscreenchange", sync); };
  }, []);
  useEffect(() => {
    // Clicks inside the frame never reach the iframe element's own focus events; only this window's do.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = (): void => {
      globalThis.clearTimeout(timer);
      timer = globalThis.setTimeout(() => { setFocused(iframeRef.current !== null && document.activeElement === iframeRef.current); }, 0);
    };
    globalThis.addEventListener("blur", sync);
    globalThis.addEventListener("focus", sync);
    return () => {
      globalThis.clearTimeout(timer);
      globalThis.removeEventListener("blur", sync);
      globalThis.removeEventListener("focus", sync);
    };
  }, []);
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (iframeRef.current === null || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as { readonly type?: unknown } | null | undefined;
      if (typeof data !== "object" || data === null || data.type !== "oh-story:game-preview-error") return;
      const normalized = normalizeRuntimeError(data);
      if (normalized !== null) setRuntimeErrors((current) => appendRuntimeError(current, normalized, 10));
    };
    globalThis.addEventListener("message", onMessage);
    return () => { globalThis.removeEventListener("message", onMessage); };
  }, []);
  const playable = lastPlayable.current;
  const effectivePreviewUrl = acceptedPreviewUrl ?? playable.previewUrl;
  if (!playable.previewReady || effectivePreviewUrl === undefined) return <div className="oh-game-create-empty">
    <span className="oh-game-create-icon" aria-hidden="true"><GameSparkIcon size={22} /></span>
    <h2>{t("game.preview.none.title")}</h2>
    <p>{t("game.preview.none.text")}</p>
    <button type="button" className="oh-game-primary" onClick={() => { onDiscuss(t("game.preview.none.prompt", { title: project.title })); }}>{t("game.preview.none.action")}</button>
  </div>;
  const previewBase = typeof globalThis.document === "object"
    && typeof globalThis.document.baseURI === "string"
    && /^https?:\/\//iu.test(globalThis.document.baseURI)
    ? globalThis.document.baseURI
    : globalThis.location.origin;
  const previewPath = effectivePreviewUrl.startsWith("/") ? effectivePreviewUrl.slice(1) : effectivePreviewUrl;
  const preview = previewUrls(previewPath, loadedVersion, revision, previewBase);
  const pending = project.previewReady && project.previewVersion !== loadedVersion;
  // Files that are not there yet are no fault to report while the Agent works or a newer build waits.
  const unfinished = (sessionRunning || building || pending) && onlyMissingFiles(runtimeErrors);
  const firstError = runtimeErrors[0] === undefined ? undefined : text(runtimeErrorText(runtimeErrors[0]));
  const latestRuntimeError = unfinished ? null : runtimeErrors.at(-1) ?? null;
  /** Accept the newer build the creator just chose. */
  const reload = (): void => {
    setLoaded(false);
    setLoadError(false);
    setRuntimeErrors([]);
    setErrorsExpanded(false);
    setLoadedVersion(project.previewVersion);
    setAcceptedPreviewUrl(project.previewUrl);
    setRevision((value) => value + 1);
  };
  /** Re-run the build the creator already accepted; never silently adopt a newer one. */
  const refresh = (): void => {
    setLoaded(false);
    setLoadError(false);
    setRuntimeErrors([]);
    setErrorsExpanded(false);
    if (project.previewUrl !== undefined && !pending) setAcceptedPreviewUrl(project.previewUrl);
    setRevision((value) => value + 1);
  };
  const status = gamePreviewStatus({
    frameLoaded: loaded,
    frameError: loadError,
    // A result for an earlier URL describes a build the frame no longer shows.
    probe: probe?.href === preview.probeHref ? probe.result : "pending",
    building,
    pending: pending && !outdated,
    unfinished,
    isolated: preview.isolated,
    runtimeError: latestRuntimeError
  });
  const runtimeState = t(status.label);
  const fullscreen = (): void => {
    const shell = shellRef.current;
    if (shell === null) return;
    const doc = shell.ownerDocument;
    if (doc.fullscreenElement === shell) {
      void doc.exitFullscreen().catch(() => { setFullscreenNotice("shared.fullscreen.exitFailed"); });
      return;
    }
    setFullscreenNotice(undefined);
    restoreFullscreenFocus.current = true;
    void shell.requestFullscreen().catch(() => {
      restoreFullscreenFocus.current = false;
      setFullscreenNotice("game.preview.fullscreen.unsupported");
    });
  };
  /** 对话 is behind a fullscreen game, so leave fullscreen first and let the Composer take the focus. */
  const toChat = (prompt: string): void => {
    const doc = shellRef.current?.ownerDocument;
    const discuss = (): void => { onDiscuss(prompt); };
    if (doc === undefined || doc.fullscreenElement !== shellRef.current) { discuss(); return; }
    restoreFullscreenFocus.current = false;
    void doc.exitFullscreen().then(discuss, discuss);
  };
  const discussPlay = (): void => {
    const frame = iframeRef.current?.contentWindow;
    const finish = (scene?: string): void => {
      globalThis.clearTimeout(timer);
      globalThis.removeEventListener("message", answer);
      toChat(discussPlayPrompt(i18n, project.title, scene));
    };
    const answer = (event: MessageEvent): void => {
      const data = event.data as { readonly type?: unknown; readonly scene?: unknown } | null | undefined;
      if (event.source !== frame || typeof data !== "object" || data === null || data.type !== "oh-story:game-preview-scene") return;
      const scene = typeof data.scene === "string" ? data.scene.replace(/\s+/gu, " ").trim().slice(0, 120) : "";
      finish(scene === "" ? undefined : scene);
    };
    globalThis.addEventListener("message", answer);
    const timer = globalThis.setTimeout(finish, SCENE_ANSWER_MS);
    frame?.postMessage({ type: "oh-story:game-preview-scene-request" }, "*");
  };
  return <div ref={shellRef} className="oh-game-preview-shell" data-state={status.tone} data-device={device} data-update={pending && !outdated && !building ? "pending" : undefined} data-runtime-error={latestRuntimeError !== null || undefined}>
    {fullscreenNotice !== undefined && <div className="oh-story-production-notice" role="status"><span>{t(fullscreenNotice)}</span><button type="button" aria-label={t("shared.notice.close")} onClick={() => { setFullscreenNotice(undefined); }}><CloseIcon size={14} /></button></div>}
    {pending && !outdated && !building && latestRuntimeError === null && <div className="oh-game-new-version" role="status"><p><strong>{t("game.preview.newVersion.title")}</strong><span>{t("game.preview.newVersion.text")}</span></p><button type="button" onClick={reload}>{t("shared.preview.loadNew")}</button></div>}
    {latestRuntimeError !== null && <div className="oh-game-runtime-error" role="alert">
      <div className="oh-game-runtime-error-copy">
        <strong>{t("game.preview.error")}</strong>
        {runtimeErrors.length > 1 && errorsExpanded
          ? <ol className="oh-game-runtime-error-list">{runtimeErrors.map((item) => <li key={item}>{text(runtimeErrorText(item))}</li>)}</ol>
          : <span title={firstError}>{firstError}</span>}
      </div>
      <div className="oh-game-runtime-error-actions">
        {/* A build loaded while the Agent was still writing it reports errors from half-written files;
            the finished build is one press away here instead of in a second banner. */}
        {pending && !building && <button type="button" onClick={reload}>{t("shared.preview.loadNew")}</button>}
        {runtimeErrors.length > 1 && <button type="button" aria-expanded={errorsExpanded} onClick={() => { setErrorsExpanded((current) => !current); }}>
          {errorsExpanded ? t("game.preview.error.showLess") : t("game.preview.error.showAll", { count: runtimeErrors.length })}
        </button>}
        <button type="button" onClick={() => { toChat(formatRuntimeErrorsPrompt(i18n, project.title, runtimeErrors)); }}>{t("game.preview.error.fix")}</button>
        <WorkbenchTooltip label={t("game.preview.error.dismiss")}><button type="button" className="oh-workbench-icon-btn" aria-label={t("game.preview.error.dismiss")} onClick={() => { setRuntimeErrors([]); setErrorsExpanded(false); }}><CloseIcon size={14} /></button></WorkbenchTooltip>
      </div>
    </div>}
    <div className="oh-game-preview-status">
      <span className="oh-game-runtime-state" role="status" aria-live="polite" title={runtimeState}><i aria-hidden /><em>{runtimeState}</em></span>
      {/* In the status bar, not over the stage: a game's own corner controls stay visible. */}
      {!focused && status.tone === "ready" && <span className="oh-game-focus-hint">{t("game.preview.focusHint")}</span>}
      <div>
        <WorkbenchTooltip label={t("game.preview.desktop.hint")}><button type="button" className="oh-game-device" aria-label={t("game.preview.desktop")} aria-pressed={device === "desktop"} onClick={() => { setDevice("desktop"); }}><svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden><rect x="2" y="3" width="16" height="11" rx="1" /><path d="M10 14v3M6 17h8" /></svg></button></WorkbenchTooltip>
        <WorkbenchTooltip label={t("game.preview.phone.hint")}><button type="button" className="oh-game-device" aria-label={t("game.preview.phone")} aria-pressed={device === "phone"} onClick={() => { setDevice("phone"); }}><svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden><rect x="6" y="2" width="8" height="16" rx="1" /><path d="M9 15h2" /></svg></button></WorkbenchTooltip>
        <button className="oh-game-reload" type="button" disabled={pending || building || !project.previewReady} title={pending ? t("game.preview.newVersion.first") : undefined} onClick={refresh} aria-label={t("game.preview.reload")}><RefreshIcon size={14} /><b>{t("game.preview.restart")}</b></button>
        <button type="button" className="oh-game-discuss" onClick={discussPlay}>{t("game.preview.discuss")}</button>
        <button ref={fullscreenButtonRef} type="button" aria-pressed={isFullscreen} onClick={fullscreen}>{t(isFullscreen ? "shared.fullscreen.exit" : "game.preview.fullscreen")}</button>
      </div>
    </div>
    {opened && <PreviewProbe href={preview.probeHref} onResult={(href, result) => { setProbe({ href, result }); }} />}
    <div className="oh-game-iframe-stage">
      {/* Behind the frame, so the game covers it with its first painted screen. */}
      {!loaded && status.tone !== "error" && <p aria-hidden="true">{t("game.preview.loadingGame")}</p>}
      {opened && <iframe
        ref={iframeRef}
        key={`${project.id}:${loadedVersion}:${String(revision)}`}
        src={preview.href}
        title={t("game.preview.frame", { title: project.title })}
        sandbox={preview.isolated
          ? "allow-scripts allow-same-origin allow-forms allow-modals allow-downloads"
          : "allow-scripts allow-forms allow-modals allow-downloads"}
        allow="autoplay; fullscreen; gamepad"
        referrerPolicy="no-referrer"
        onLoad={() => { setLoaded(true); }}
        onError={() => { setLoaded(false); setLoadError(true); }}
      />}
      {status.tone === "error" && latestRuntimeError === null && <div className="oh-game-error-overlay" role="alert">
        <strong>{t("game.preview.unavailable")}</strong>
        <p>{runtimeState}</p>
        <div>
          <button type="button" onClick={refresh}>{t("game.preview.unavailable.retry")}</button>
          <button type="button" onClick={() => { toChat(t("game.preview.unavailable.prompt", { title: project.title, status: runtimeState })); }}>{t("game.preview.unavailable.ask")}</button>
        </div>
      </div>}
    </div>
  </div>;
}
