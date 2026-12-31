import { useEffect, useRef, useState } from "react";
import type { VideoCheckItemStatus, VideoQualityReviewHint } from "../video-project.js";
import { endpoint } from "./workbench-ui.js";
import { createDialogBackdropGuard } from "./workbench-settings-panel.js";
import { holdsUnsavedSetting } from "./media-setting-editor.js";
import { VideoEnvironment } from "./video-environment.js";
import { CloseIcon } from "./workbench-icons.js";
import { useI18n, type PlainKey, type UiText } from "./i18n.js";
import { failureDetail, json } from "./request-error.js";
import { WorkbenchNotice } from "./workbench-notice.js";
import { videoDocumentTitle, videoPreviewLabel, videoRange, videoTime, type VideoProject } from "./video-workspace-model.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

export const CHECK_STATUS_LABEL: Readonly<Record<VideoCheckItemStatus, PlainKey>> = {
  pass: "video.check.pass",
  warn: "video.check.warn",
  fail: "video.check.fail",
  skip: "video.check.skip"
};

/** What `check.py` itself wrote, folded away under the plain conclusions. */
export function VideoCheckTechnical({ qualityCheck }: { readonly qualityCheck: NonNullable<VideoProject["qualityCheck"]> }) {
  const { t } = useI18n();
  const lines = [
    ...qualityCheck.checks.flatMap((check) => check.technical === undefined ? [] : [`${check.key}: ${check.technical}`]),
    ...qualityCheck.reviewHints.flatMap((hint) => hint.technical === undefined ? [] : [`${hint.code}: ${hint.technical}`])
  ];
  return lines.length === 0 ? null : <details className="oh-video-qc-technical"><summary>{t("video.check.technical")}</summary><pre>{lines.join("\n")}</pre></details>;
}

/** Safely open a native `<dialog>` without throwing `InvalidStateError` if already open. */
export function openDialogSafely(element: { readonly open: boolean; showModal?: () => void } | null): boolean {
  if (element === null || element.open || typeof element.showModal !== "function") return false;
  element.showModal();
  return true;
}

/** Resolve the currently selected artifact or fall back to the first available artifact. */
export function resolveVideoDetailsArtifact(
  artifacts: VideoProject["artifacts"],
  selected: string | undefined
): VideoProject["artifacts"][number] | undefined {
  return artifacts.find((item) => item.path === selected) ?? artifacts[0];
}

/**
 * Resolve the artifact read error for `VideoDetails`.
 * Never lets an unrelated main-editor `fileReadError` hide `VideoDetails`'s own loaded content
 * or leak onto an artifact whose path differs from `fileReadErrorPath`.
 */
export function resolveVideoDetailsError(input: {
  readonly fetchError: UiText | undefined;
  readonly content: string | undefined;
  readonly artifactPath: string | undefined;
  readonly fileReadError?: UiText | undefined;
  readonly fileReadErrorPath?: string | undefined;
}): UiText | undefined {
  if (input.fetchError !== undefined) return input.fetchError;
  if (input.content !== undefined) return undefined;
  if (input.fileReadErrorPath !== undefined && input.artifactPath !== input.fileReadErrorPath) {
    return undefined;
  }
  return input.fileReadError;
}

export interface VideoDetailsProps {
  readonly project?: VideoProject | undefined;
  readonly sessionId: string;
  readonly onClose: () => void;
  readonly fileReadError?: UiText | undefined;
  readonly fileReadErrorPath?: string | undefined;
  readonly onRetryRead?: (() => void) | undefined;
  readonly onSeekHint?: ((hint: VideoQualityReviewHint) => void) | undefined;
  readonly onDiscussHint?: ((hint: VideoQualityReviewHint) => void) | undefined;
}

export function VideoDetails({
  project,
  sessionId,
  onClose,
  fileReadError,
  fileReadErrorPath,
  onRetryRead,
  onSeekHint,
  onDiscussHint
}: VideoDetailsProps) {
  const i18n = useI18n();
  const { t, plural, text } = i18n;
  const dialog = useRef<HTMLDialogElement>(null);
  const backdropGuard = useRef(createDialogBackdropGuard());
  const closed = useRef(false);
  const [selected, setSelected] = useState<string | undefined>(() => project?.artifacts[0]?.path);
  const [attempt, setAttempt] = useState(0);
  const [content, setContent] = useState<string>();
  const [error, setError] = useState<UiText>();

  const artifacts = project?.artifacts ?? [];
  const artifact = resolveVideoDetailsArtifact(artifacts, selected);

  useEffect(() => {
    const next = resolveVideoDetailsArtifact(artifacts, selected)?.path;
    if (next !== selected) setSelected(next);
  }, [artifacts, selected]);

  useEffect(() => {
    openDialogSafely(dialog.current);
  }, []);

  useEffect(() => {
    if (artifact === undefined) {
      setContent(undefined);
      setError(undefined);
      return;
    }
    const controller = new AbortController();
    setContent(undefined);
    setError(undefined);
    void fetch(endpoint("file", sessionId, artifact.path), { signal: controller.signal }).then(async (response) => {
      const payload = await json<{ readonly content?: string }>(response);
      if (!controller.signal.aborted) setContent(payload.content ?? "");
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(failureDetail(reason));
    });
    return () => { controller.abort(); };
  }, [artifact?.path, artifact?.version, attempt, sessionId]);

  const notifyClose = (): void => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  };

  const closeDialog = (): void => {
    const element = dialog.current;
    if (element !== null && element.open && typeof element.close === "function") {
      element.close();
    }
    notifyClose();
  };

  const displayError = resolveVideoDetailsError({
    fetchError: error,
    content,
    artifactPath: artifact?.path,
    fileReadError,
    fileReadErrorPath
  });
  const retryFetch = (): void => {
    if (error !== undefined) setAttempt((value) => value + 1);
    else onRetryRead?.();
  };
  const qualityCheck = project?.qualityCheck;
  const previews = project?.previews ?? [];
  const hasPreviews = previews.length > 0;
  const segments = project?.narrative?.segments ?? [];
  const narrationCount = segments.filter((segment) => segment.kind === "narration").length;
  const originalCount = segments.filter((segment) => segment.kind === "original").length;
  const segmentSummary = narrationCount > 0 || originalCount > 0
    ? [plural("video.details.narrationCount", narrationCount), ...originalCount > 0 ? [plural("video.details.originalCount", originalCount)] : []].join(" · ")
    : t("video.details.segments.none");

  return <dialog
    ref={dialog}
    className="oh-video-details"
    // DSH recognises an open modal by these two attributes and then leaves Escape to it; a native
    // <dialog> carries neither, and without them Escape would stop the running Turn instead.
    role="dialog"
    aria-modal="true"
    aria-label={t("video.details.label")}
    onClose={notifyClose}
    onPointerDown={(event) => {
      backdropGuard.current.onPointerDown(dialog.current, event);
    }}
    onClick={(event) => {
      if (backdropGuard.current.shouldCloseOnClick(dialog.current, event) && !holdsUnsavedSetting(dialog.current)) closeDialog();
    }}
  >
    <header className="oh-video-details-header">
      <div>
        <h2>{t("shared.productionDetails")}</h2>
        {project !== undefined && project.stageLabel !== "" && <span className="oh-video-stage-pill" data-state={project.state}>{text(project.stageLabel)}</span>}
      </div>
      <WorkbenchTooltip label={t("video.details.close")}><button type="button" aria-label={t("video.details.close")} onClick={closeDialog}><CloseIcon /></button></WorkbenchTooltip>
    </header>
    <div className="oh-video-details-body">
      {project !== undefined
        ? <section className="oh-video-details-summary" aria-label={t("video.details.overview")}>
          <strong>{project.title}</strong>
          <dl className="oh-video-details-summary-grid">
            <div>
              <dt>{t("video.details.previews")}</dt>
              <dd>{previews.length > 0
                ? <span className="oh-video-details-preview-pills">{previews.map((asset) => <span key={asset.role} className="oh-video-details-preview-pill">{videoPreviewLabel(i18n, asset)}</span>)}</span>
                : t("video.details.previews.none")}</dd>
            </div>
            <div>
              <dt>{t("video.details.segments")}</dt>
              <dd>{segmentSummary}</dd>
            </div>
          </dl>
        </section>
        : <p className="oh-video-details-empty-note">{t("video.details.empty")}</p>}
      {qualityCheck !== undefined && <section className="oh-video-details-qc" aria-label={t("shared.file.check")}>
        <header>
          <span className="oh-video-qc-pill" data-status={qualityCheck.stale === true ? undefined : qualityCheck.status}>
            {t(qualityCheck.stale === true ? "video.check.earlier" : CHECK_STATUS_LABEL[qualityCheck.status])}
          </span>
          <strong>{text(qualityCheck.summary)}</strong>
        </header>
        <ul className="oh-video-qc-checks">
          {qualityCheck.checks.map((check) => <li key={check.key} data-status={check.status}>
            <span className="oh-video-qc-check-status">{t(CHECK_STATUS_LABEL[check.status])}</span>
            <strong>{text(check.label)}</strong>
            {check.detail !== "" && <small>{text(check.detail)}</small>}
          </li>)}
        </ul>
        {qualityCheck.reviewHints.length > 0 && <ul className="oh-video-qc-hints">
          {qualityCheck.reviewHints.map((hint, index) => <li key={`${hint.check}-${hint.code}-${String(index)}`} className="oh-video-qc-hint" data-severity={hint.severity}>
            <div className="oh-video-qc-hint-copy">
              <span className="oh-video-qc-hint-badge" data-severity={hint.severity}>{t(CHECK_STATUS_LABEL[hint.severity])}</span>
              <strong>{text(hint.label)}</strong>
              <p>{text(hint.message)}</p>
            </div>
            <div className="oh-video-qc-hint-actions">
              {hint.timestamp !== undefined && onSeekHint !== undefined && <button type="button" onClick={() => { onSeekHint(hint); closeDialog(); }}>
                {t("video.check.jump", { target: hint.endTimestamp !== undefined ? videoRange({ start: hint.timestamp, end: hint.endTimestamp }) : videoTime(hint.timestamp) })}
              </button>}
              {onDiscussHint !== undefined && <button type="button" onClick={() => { onDiscussHint(hint); closeDialog(); }}>{t("shared.discuss")}</button>}
            </div>
          </li>)}
        </ul>}
        <VideoCheckTechnical qualityCheck={qualityCheck} />
      </section>}
      <VideoEnvironment calmDiagnostics={hasPreviews} />
      {project !== undefined && artifacts.length > 0 && <details className="oh-video-details-card oh-video-details-records">
        <summary>
          <span>{t("video.details.records")}</span>
          <small className="oh-video-details-meta">{plural("video.details.files", artifacts.length)}</small>
        </summary>
        <div className="oh-video-details-card-body">
          <label>{t("video.details.record")}<select aria-label={t("video.details.record")} value={artifact?.path ?? ""} onChange={(event) => { setSelected(event.target.value); }}>
            {artifacts.map((item) => <option key={item.path} value={item.path}>{videoDocumentTitle(i18n, item)}</option>)}
          </select></label>
          {artifact !== undefined && <>
            <small className="oh-video-details-record-path">{artifact.path}</small>
            {displayError !== undefined
              ? <WorkbenchNotice message={t("video.details.record.failed")} action={{ label: t("shared.reread"), onAction: retryFetch }} details={text(displayError)} />
              : <pre className={content === undefined ? "oh-loading-state" : undefined}>{content ?? t("video.details.record.loading")}</pre>}
          </>}
        </div>
      </details>}
    </div>
  </dialog>;
}
