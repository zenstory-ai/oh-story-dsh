import { useEffect, useRef, useState } from "react";
import type { VideoCheckItemStatus, VideoQualityReviewHint } from "../video-project.js";
import { endpoint } from "./workbench-ui.js";
import { createDialogBackdropGuard } from "./workbench-settings-panel.js";
import { VideoEnvironment } from "./video-environment.js";
import { CloseIcon } from "./workbench-icons.js";
import { failureDetail, json } from "./request-error.js";
import { WorkbenchNotice } from "./workbench-notice.js";
import { videoDocumentTitle, videoPreviewLabel, videoRange, videoTime, type VideoProject } from "./video-workspace-model.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

const CHECK_STATUS_LABEL: Readonly<Record<VideoCheckItemStatus, string>> = {
  pass: "通过",
  warn: "看一下",
  fail: "没通过",
  skip: "没检查"
};

/** What `check.py` itself wrote, folded away under the plain conclusions. */
export function VideoCheckTechnical({ qualityCheck }: { readonly qualityCheck: NonNullable<VideoProject["qualityCheck"]> }) {
  const lines = [
    ...qualityCheck.checks.flatMap((check) => check.technical === undefined ? [] : [`${check.key}: ${check.technical}`]),
    ...qualityCheck.reviewHints.flatMap((hint) => hint.technical === undefined ? [] : [`${hint.code}: ${hint.technical}`])
  ];
  return lines.length === 0 ? null : <details className="oh-video-qc-technical"><summary>技术详情</summary><pre>{lines.join("\n")}</pre></details>;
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
  readonly fetchError: string | undefined;
  readonly content: string | undefined;
  readonly artifactPath: string | undefined;
  readonly fileReadError?: string | null | undefined;
  readonly fileReadErrorPath?: string | undefined;
}): string | undefined {
  if (input.fetchError !== undefined) return input.fetchError;
  if (input.content !== undefined) return undefined;
  const external = input.fileReadError !== null && input.fileReadError !== undefined && input.fileReadError !== ""
    ? input.fileReadError
    : undefined;
  if (external === undefined) return undefined;
  if (input.fileReadErrorPath !== undefined && input.artifactPath !== input.fileReadErrorPath) {
    return undefined;
  }
  return external;
}

export interface VideoDetailsProps {
  readonly project?: VideoProject | undefined;
  readonly sessionId: string;
  readonly onClose: () => void;
  readonly fileReadError?: string | null | undefined;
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
  const dialog = useRef<HTMLDialogElement>(null);
  const backdropGuard = useRef(createDialogBackdropGuard());
  const closed = useRef(false);
  const [selected, setSelected] = useState<string | undefined>(() => project?.artifacts[0]?.path);
  const [attempt, setAttempt] = useState(0);
  const [content, setContent] = useState<string>();
  const [error, setError] = useState<string>();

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
    ? `${String(narrationCount)} 段解说${originalCount > 0 ? ` · ${String(originalCount)} 段原声` : ""}`
    : "暂未生成解说分段";

  return <dialog
    ref={dialog}
    className="oh-video-details"
    // DSH recognises an open modal by these two attributes and then leaves Escape to it; a native
    // <dialog> carries neither, and without them Escape would stop the running Turn instead.
    role="dialog"
    aria-modal="true"
    aria-label="视频制作详情"
    onClose={notifyClose}
    onPointerDown={(event) => {
      backdropGuard.current.onPointerDown(dialog.current, event);
    }}
    onClick={(event) => {
      if (backdropGuard.current.shouldCloseOnClick(dialog.current, event)) closeDialog();
    }}
  >
    <header className="oh-video-details-header">
      <div>
        <h2>制作详情</h2>
        {project !== undefined && project.stageLabel !== "" && <span className="oh-video-stage-pill" data-state={project.state}>{project.stageLabel}</span>}
      </div>
      <WorkbenchTooltip label="关闭"><button type="button" aria-label="关闭" onClick={closeDialog}><CloseIcon /></button></WorkbenchTooltip>
    </header>
    <div className="oh-video-details-body">
      {project !== undefined
        ? <section className="oh-video-details-summary" aria-label="项目概览">
          <strong>{project.title}</strong>
          <dl className="oh-video-details-summary-grid">
            <div>
              <dt>可用预览</dt>
              <dd>{previews.length > 0
                ? <span className="oh-video-details-preview-pills">{previews.map((asset) => <span key={asset.role} className="oh-video-details-preview-pill">{videoPreviewLabel(asset)}</span>)}</span>
                : "暂无预览"}</dd>
            </div>
            <div>
              <dt>解说分段</dt>
              <dd>{segmentSummary}</dd>
            </div>
          </dl>
        </section>
        : <p className="oh-video-details-empty-note">当前还没有视频项目。开始创作后，这里会展示制作阶段、可用预览与解说分段。</p>}
      {qualityCheck !== undefined && <section className="oh-video-details-qc" aria-label="成片体检">
        <header>
          <span className="oh-video-qc-pill" data-status={qualityCheck.stale === true ? undefined : qualityCheck.status}>
            {qualityCheck.stale === true ? "上一版" : qualityCheck.status === "pass" ? "通过" : qualityCheck.status === "warn" ? "看一下" : "没通过"}
          </span>
          <strong>{qualityCheck.summary}</strong>
        </header>
        <ul className="oh-video-qc-checks">
          {qualityCheck.checks.map((check) => <li key={check.key} data-status={check.status}>
            <span className="oh-video-qc-check-status">{CHECK_STATUS_LABEL[check.status]}</span>
            <strong>{check.label}</strong>
            {check.detail !== "" && <small>{check.detail}</small>}
          </li>)}
        </ul>
        {qualityCheck.reviewHints.length > 0 && <ul className="oh-video-qc-hints">
          {qualityCheck.reviewHints.map((hint, index) => <li key={`${hint.check}-${hint.code}-${String(index)}`} className="oh-video-qc-hint" data-severity={hint.severity}>
            <div className="oh-video-qc-hint-copy">
              <span className="oh-video-qc-hint-badge" data-severity={hint.severity}>{hint.severity === "fail" ? "没通过" : "看一下"}</span>
              <strong>{hint.label}</strong>
              <p>{hint.message}</p>
            </div>
            <div className="oh-video-qc-hint-actions">
              {hint.timestamp !== undefined && onSeekHint !== undefined && <button type="button" onClick={() => { onSeekHint(hint); closeDialog(); }}>
                跳到 {hint.endTimestamp !== undefined ? videoRange({ start: hint.timestamp, end: hint.endTimestamp }) : videoTime(hint.timestamp)}
              </button>}
              {onDiscussHint !== undefined && <button type="button" onClick={() => { onDiscussHint(hint); closeDialog(); }}>讨论</button>}
            </div>
          </li>)}
        </ul>}
        <VideoCheckTechnical qualityCheck={qualityCheck} />
      </section>}
      <VideoEnvironment calmDiagnostics={hasPreviews} />
      {project !== undefined && artifacts.length > 0 && <details className="oh-video-details-card oh-video-details-records">
        <summary>
          <span>高级制作记录（JSON）</span>
          <small className="oh-video-details-meta">{String(artifacts.length)} 份文件</small>
        </summary>
        <div className="oh-video-details-card-body">
          <label>制作记录<select aria-label="制作记录" value={artifact?.path ?? ""} onChange={(event) => { setSelected(event.target.value); }}>
            {artifacts.map((item) => <option key={item.path} value={item.path}>{videoDocumentTitle(item)}</option>)}
          </select></label>
          {artifact !== undefined && <>
            <small className="oh-video-details-record-path">{artifact.path}</small>
            {displayError !== undefined
              ? <WorkbenchNotice message="这份制作记录暂时读不到" action={{ label: "重新读取", onAction: retryFetch }} details={displayError} />
              : <pre className={content === undefined ? "oh-loading-state" : undefined}>{content ?? "正在读取制作记录…"}</pre>}
          </>}
        </div>
      </details>}
    </div>
  </dialog>;
}
