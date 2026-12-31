import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { VideoNarrativeProjection, VideoNarrativeSegment, VideoTimeRange, VideoTimelineClip } from "../video-narrative.js";
import type { VideoPreviewAsset, VideoQualityReviewHint } from "../video-project.js";
import { CREATIVE_STARTERS } from "./creative-starters.js";
import type { WorkbenchMode } from "./file-activity.js";
import type { CreativeCanvasState } from "./creative-canvas.js";
import type { GameDocumentEditor } from "./game-documents.js";
import type { GameWorkspaceFile } from "./game-workspace-types.js";
import { errorText, message, useI18n, type I18n, type PlainKey, type UiText } from "./i18n.js";
import { CHECK_STATUS_LABEL, VideoCheckTechnical, VideoDetails } from "./video-details.js";
import { VideoDocuments, type VideoEditTarget } from "./video-documents.js";
import { ToolbarButtons } from "./toolbar-buttons.js";
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, EmblemBase, ExitFullscreenIcon, FullscreenIcon, InfoIcon } from "./workbench-icons.js";
import { WorkbenchModeTabs } from "./workbench-mode-tabs.js";
import { WorkbenchSelect } from "./workbench-select.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { WorkbenchSettingsButton } from "./workbench-settings-panel.js";
import { TruncatedBanner } from "./workbench-limits.js";
import { endpoint, handleTabKey, onEscape } from "./workbench-ui.js";
import { json, WorkspaceRequestError } from "./request-error.js";
import { useProjectInWork } from "./use-project-in-work.js";
import {
  videoDiscussPrompt,
  videoDraftLookup,
  videoPreviewLabel,
  videoRange,
  videoSegmentAt,
  videoSourceRange,
  timelineSubtitles,
  videoRecheckPrompt,
  videoTime,
  type VideoProject,
  type VideoWorkspaceTab
} from "./video-workspace-model.js";

export type { VideoProject, VideoWorkspaceTab } from "./video-workspace-model.js";
export type { VideoPreviewAsset, VideoArtifactSummary, VideoQualityCheckSummary, VideoQualityReviewHint } from "../video-project.js";
export type { VideoPreflight } from "./video-environment.js";

export type EffectiveVideoWorkspaceTab = "preview" | "docs";

/** Normalize persisted or legacy tab values (`"canvas"` falls back cleanly to `"preview"`). */
export function resolveVideoTab(tab: VideoWorkspaceTab): EffectiveVideoWorkspaceTab {
  return tab === "docs" ? "docs" : "preview";
}

const CREATE_PROJECT_VALUE = "__oh_video_create__";
const TIMELINE_TIGHT_THRESHOLD = 9;

const ROLE_RANK: Readonly<Record<VideoPreviewAsset["role"], number>> = {
  source: 0,
  edited: 1,
  final: 2
};

const PREVIEW_HINTS: Readonly<Record<VideoPreviewAsset["role"], PlainKey>> = {
  source: "video.preview.source.hint",
  edited: "video.preview.edited.hint",
  final: "video.preview.final.hint"
};

function PlayStageIcon() {
  return <EmblemBase size={26}><polygon points="7 5 19 12 7 19 7 5" /></EmblemBase>;
}

/** Observe a studio container width via ResizeObserver and emit `narrow` (`<= 800px`). */
export function observeStudioNarrow(
  element: { readonly clientWidth: number },
  onNarrow: (narrow: boolean) => void
): () => void {
  const measure = (): void => {
    const width = element.clientWidth;
    if (width > 0) onNarrow(width <= 800);
  };
  measure();
  if (typeof ResizeObserver === "undefined") return () => undefined;
  const observer = new ResizeObserver(measure);
  observer.observe(element as Element);
  return () => { observer.disconnect(); };
}

export interface VideoSeekRequest {
  readonly role: VideoPreviewAsset["role"];
  readonly time: number;
  readonly range?: VideoTimeRange | undefined;
  readonly preserveNotice?: boolean | undefined;
  /** Clamp targets at or past `element.duration` slightly inside the tail (used for `check.json` review hints). */
  readonly clampToDuration?: boolean | undefined;
}

export interface VideoSeekOutcome {
  readonly status: "deferred" | "out-of-range" | "applied";
  readonly clearNotice: boolean;
  readonly notice?: UiText | undefined;
  readonly range?: VideoTimeRange | undefined;
}

/** Apply a seek to a `<video>` element while preserving switch-mismatch notices when requested. */
export function applyLoadedSeek(
  element: { currentTime: number; readonly duration: number; readonly readyState: number } | null,
  request: VideoSeekRequest
): VideoSeekOutcome {
  if (element === null || element.readyState === 0) {
    return { status: "deferred", clearNotice: false };
  }
  let targetTime = Math.max(0, request.time);
  if (Number.isFinite(element.duration) && targetTime >= element.duration) {
    if (request.clampToDuration === true && element.duration > 0) {
      targetTime = Math.max(0, element.duration - 0.25);
    } else {
      return { status: "out-of-range", clearNotice: false, notice: message("video.notice.outOfRange") };
    }
  }
  element.currentTime = targetTime;
  let effectiveRange = request.range;
  if (effectiveRange !== undefined && request.clampToDuration === true && Number.isFinite(element.duration) && effectiveRange.end > element.duration) {
    const end = element.duration;
    effectiveRange = end > targetTime ? { ...effectiveRange, start: targetTime, end } : undefined;
  }
  return { status: "applied", clearNotice: request.preserveNotice !== true, range: effectiveRange };
}

function reviewHintOutputRole(
  project: Pick<VideoProject, "previews" | "qualityCheck">,
  loadedRole: VideoPreviewAsset["role"] | undefined
): "final" | "edited" | undefined {
  const hasFinal = project.previews.some((asset) => asset.role === "final");
  const hasEdited = project.previews.some((asset) => asset.role === "edited");
  const mediaRole = project.qualityCheck?.mediaRole;
  const media = project.qualityCheck?.media;
  if (media !== undefined) {
    const match = project.previews.find((asset) => asset.role !== "source" && asset.path === media);
    return match?.role === "source" ? undefined : match?.role;
  }
  if (mediaRole !== undefined) return project.previews.some((asset) => asset.role === mediaRole) ? mediaRole : undefined;
  if (loadedRole === "final" && hasFinal) return "final";
  if (loadedRole === "edited" && hasEdited) return "edited";
  return hasFinal ? "final" : hasEdited ? "edited" : undefined;
}

/** Locate a QC timestamp on the matching output and allow clamping to the end of that video. */
export function resolveReviewHintSeek(
  project: Pick<VideoProject, "previews" | "qualityCheck">,
  loadedRole: VideoPreviewAsset["role"] | undefined,
  hint: VideoQualityReviewHint
): { readonly request: VideoSeekRequest } | { readonly notice: UiText } | undefined {
  if (hint.timestamp === undefined) return undefined;
  const targetRole = reviewHintOutputRole(project, loadedRole);
  if (targetRole === undefined) {
    return { notice: message(project.previews.some((asset) => asset.role !== "source") ? "video.notice.checkedVideoGone" : "video.notice.noOutput") };
  }
  const hintRange = hint.endTimestamp !== undefined && hint.endTimestamp > hint.timestamp
    ? { start: hint.timestamp, end: hint.endTimestamp }
    : undefined;
  return {
    request: {
      role: targetRole,
      time: hint.timestamp,
      range: hintRange,
      clampToDuration: true
    }
  };
}

function clipMatchesSource(
  clip: VideoTimelineClip,
  project: Pick<VideoProject, "root">,
  source: VideoPreviewAsset,
  files: readonly GameWorkspaceFile[]
): boolean {
  const rawPath = clip.sourcePath ?? clip.source.sourcePath;
  if (rawPath !== undefined) {
    return source.path === rawPath || source.path === `${project.root}/${rawPath}`;
  }
  const sources = files.filter((file) => file.kind === "media" && file.path.startsWith(`${project.root}/sources/`));
  return clip.sourceId === undefined && sources.length === 1 && sources[0]?.path === source.path;
}

/**
 * Map playback time when switching between `source`, `edited`, and `final`.
 * Prefers `timeline.json` v3 `narrative.clips` (verified against `source.path`) for exact
 * output↔source mapping across pauses, non-narration cuts, and multi-clip spans, falling back
 * to `narrative.segments`.
 */
export function mapPreviewSwitchTime(input: {
  readonly project: Pick<VideoProject, "root" | "previews" | "narrative">;
  readonly files: readonly GameWorkspaceFile[];
  readonly narrative: VideoNarrativeProjection | undefined;
  readonly fromRole: VideoPreviewAsset["role"] | undefined;
  readonly toRole: VideoPreviewAsset["role"];
  readonly currentTime: number;
  readonly fallbackTime?: number | undefined;
}): { readonly time: number; readonly mapped: boolean } {
  const { project, files, narrative, fromRole, toRole, currentTime } = input;
  const fallback = input.fallbackTime ?? 0;
  if (toRole !== "source" && fromRole !== "source") {
    return { time: currentTime, mapped: true };
  }
  const source = project.previews.find((asset) => asset.role === "source");
  const clips = narrative?.clips;
  const segments = narrative?.segments ?? [];
  const projectWithLoadedNarrative = { ...project, narrative };
  const canMapSegment = (segment: VideoNarrativeSegment): boolean =>
    narrative?.authoredClock !== "unknown" && videoSourceRange(projectWithLoadedNarrative, segment, files) !== undefined;

  if (toRole === "source") {
    if (source !== undefined && narrative?.authoredClock !== "unknown" && clips !== undefined && clips.length > 0) {
      const clip = clips.find((item) =>
        currentTime >= item.output.start
        && currentTime < item.output.end
        && clipMatchesSource(item, project, source, files)
      );
      if (clip !== undefined && clip.output.end > clip.output.start) {
        const target = clip.source.start
          + ((currentTime - clip.output.start) * (clip.source.end - clip.source.start)) / (clip.output.end - clip.output.start);
        return { time: target, mapped: true };
      }
    }
    const paragraph = segments.find((item) =>
      currentTime >= item.output.start && currentTime < item.output.end && canMapSegment(item)
    );
    const original = paragraph?.sourceRanges[0];
    if (paragraph !== undefined && original !== undefined && paragraph.output.end > paragraph.output.start) {
      const target = original.start
        + ((currentTime - paragraph.output.start) * (original.end - original.start)) / (paragraph.output.end - paragraph.output.start);
      return { time: target, mapped: true };
    }
    return { time: fallback, mapped: false };
  }

  if (source !== undefined && narrative?.authoredClock !== "unknown" && clips !== undefined && clips.length > 0) {
    const clip = clips.find((item) =>
      currentTime >= item.source.start
      && currentTime < item.source.end
      && clipMatchesSource(item, project, source, files)
    );
    if (clip !== undefined && clip.source.end > clip.source.start) {
      const target = clip.output.start
        + ((currentTime - clip.source.start) * (clip.output.end - clip.output.start)) / (clip.source.end - clip.source.start);
      return { time: target, mapped: true };
    }
  }
  const paragraph = segments.find((item) =>
    canMapSegment(item) && item.sourceRanges.some((span) => currentTime >= span.start && currentTime < span.end)
  );
  const original = paragraph?.sourceRanges.find((span) => currentTime >= span.start && currentTime < span.end)
    ?? paragraph?.sourceRanges[0];
  if (paragraph !== undefined && original !== undefined && original.end > original.start) {
    const target = paragraph.output.start
      + ((currentTime - original.start) * (paragraph.output.end - paragraph.output.start)) / (original.end - original.start);
    return { time: target, mapped: true };
  }
  return { time: fallback, mapped: false };
}

export interface VideoTimelineBlock {
  readonly key: string;
  readonly segment: VideoNarrativeSegment;
  readonly kind: VideoNarrativeSegment["kind"];
  readonly label: string;
  readonly tooltip: string;
  readonly start: number;
  readonly end: number;
  readonly leftPercent: number;
  readonly widthPercent: number;
  readonly tight: boolean;
  readonly interactive: boolean;
  readonly active: boolean;
}

export interface VideoTimelineRailModel {
  readonly blocks: readonly VideoTimelineBlock[];
  readonly totalDuration: number;
  readonly narrationCount: number;
  readonly originalCount: number;
  readonly playheadPercent: number;
}

function truncateTimelineExcerpt(text: string | undefined, maxLength = 42): string | undefined {
  if (text === undefined) return undefined;
  const normalized = text.replace(/\s+/gu, " ").trim();
  if (normalized === "") return undefined;
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}…` : normalized;
}

/**
 * Compute proportional timeline blocks and playhead geometry for `VideoTimelineRail`.
 * Falls back to the max segment end time when `duration === 0` before video metadata loads.
 */
export function videoTimelineRailModel({ t }: I18n, input: {
  readonly segments: readonly VideoNarrativeSegment[];
  readonly role: VideoPreviewAsset["role"];
  readonly duration: number;
  readonly currentTime: number;
  readonly selectedId?: string | undefined;
  readonly draftText?: ((segment: VideoNarrativeSegment) => string | undefined) | undefined;
  readonly resolveSourceSpan?: ((segment: VideoNarrativeSegment) => VideoTimeRange | undefined) | undefined;
  readonly canSeekSegment?: ((segment: VideoNarrativeSegment) => boolean) | undefined;
}): VideoTimelineRailModel {
  const resolved: {
    readonly segment: VideoNarrativeSegment;
    readonly index: number;
    readonly span: VideoTimeRange;
    readonly interactive: boolean;
  }[] = [];

  for (let index = 0; index < input.segments.length; index += 1) {
    const segment = input.segments[index];
    if (segment === undefined) continue;
    const span = input.role === "source"
      ? input.resolveSourceSpan?.(segment)
      : segment.output;
    if (span === undefined || !Number.isFinite(span.start) || !Number.isFinite(span.end) || span.end <= span.start) {
      continue;
    }
    const interactive = input.canSeekSegment === undefined ? true : input.canSeekSegment(segment);
    resolved.push({ segment, index, span, interactive });
  }

  if (resolved.length === 0) {
    return { blocks: [], totalDuration: 0, narrationCount: 0, originalCount: 0, playheadPercent: 0 };
  }

  const maxSpanEnd = resolved.reduce((max, item) => Math.max(max, item.span.end), 0);
  const totalDuration = Number.isFinite(input.duration) && input.duration > 0 ? input.duration : maxSpanEnd;
  if (!Number.isFinite(totalDuration) || totalDuration <= 0) {
    return { blocks: [], totalDuration: 0, narrationCount: 0, originalCount: 0, playheadPercent: 0 };
  }

  const safeCurrentTime = Number.isFinite(input.currentTime) && input.currentTime > 0 ? input.currentTime : 0;
  const playheadPercent = Number(((Math.min(totalDuration, safeCurrentTime) / totalDuration) * 100).toFixed(2));
  const playingSegmentId = safeCurrentTime > 0
    ? resolved.find((item) => safeCurrentTime >= item.span.start && safeCurrentTime < item.span.end)?.segment.id
    : undefined;
  const activeSegmentId = input.selectedId ?? playingSegmentId;

  let narrationCount = 0;
  let originalCount = 0;
  const blocks: VideoTimelineBlock[] = [];
  for (const item of resolved) {
    const clampedStart = Math.min(totalDuration, Math.max(0, item.span.start));
    const clampedEnd = Math.min(totalDuration, Math.max(clampedStart, item.span.end));
    if (clampedEnd <= clampedStart) continue;
    const leftPercent = Number(((clampedStart / totalDuration) * 100).toFixed(2));
    const widthPercent = Number((((clampedEnd - clampedStart) / totalDuration) * 100).toFixed(2));
    const num = String((item.segment.index ?? item.index) + 1).padStart(2, "0");
    // The legend already says which colour is 解说, so every block carries just its number.
    const label = item.segment.kind === "original" ? t("shared.media.sourceAudio") : num;
    const tooltipTitle = item.segment.kind === "original" ? t("video.timeline.originalKept") : t("video.timeline.narration", { number: num });
    const excerpt = truncateTimelineExcerpt(input.draftText?.(item.segment) ?? item.segment.text);
    const timing = videoRange(item.span);
    const tooltip = excerpt === undefined
      ? `${tooltipTitle} · ${timing}`
      : `${tooltipTitle} · ${timing} · ${excerpt}`;
    if (item.segment.kind === "original") originalCount += 1;
    else narrationCount += 1;
    blocks.push({
      key: `${item.segment.id}:${String(item.index)}`,
      segment: item.segment,
      kind: item.segment.kind,
      label,
      tooltip,
      start: item.span.start,
      end: item.span.end,
      leftPercent,
      widthPercent,
      tight: widthPercent < TIMELINE_TIGHT_THRESHOLD,
      interactive: item.interactive,
      active: activeSegmentId !== undefined && item.segment.id === activeSegmentId
    });
  }

  return {
    blocks,
    totalDuration,
    narrationCount,
    originalCount,
    playheadPercent
  };
}

export function VideoTimelineRail({
  segments,
  role,
  duration,
  currentTime,
  selectedId,
  draftText,
  resolveSourceSpan,
  canSeekSegment,
  onSelectSegment
}: {
  readonly segments: readonly VideoNarrativeSegment[];
  readonly role: VideoPreviewAsset["role"];
  readonly duration: number;
  readonly currentTime: number;
  readonly selectedId?: string | undefined;
  readonly draftText?: ((segment: VideoNarrativeSegment) => string | undefined) | undefined;
  readonly resolveSourceSpan?: ((segment: VideoNarrativeSegment) => VideoTimeRange | undefined) | undefined;
  readonly canSeekSegment?: ((segment: VideoNarrativeSegment) => boolean) | undefined;
  readonly onSelectSegment: (segment: VideoNarrativeSegment) => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const model = videoTimelineRailModel(i18n, {
    segments,
    role,
    duration,
    currentTime,
    selectedId,
    draftText,
    resolveSourceSpan,
    canSeekSegment
  });
  if (model.blocks.length === 0) return null;
  const clampedCurrent = Math.min(model.totalDuration, Math.max(0, Number.isFinite(currentTime) ? currentTime : 0));
  return <div className="oh-video-timeline-rail" role="group" aria-label={t("video.timeline.label")}>
    <div className="oh-video-timeline-header">
      <div className="oh-video-timeline-legend">
        {model.narrationCount > 0 && (
          <span className="oh-video-timeline-legend-item">
            <i className="oh-video-timeline-swatch" data-kind="narration" aria-hidden />
            <span>{t("video.timeline.narration", { number: model.narrationCount })}</span>
          </span>
        )}
        {model.originalCount > 0 && (
          <span className="oh-video-timeline-legend-item">
            <i className="oh-video-timeline-swatch" data-kind="original" aria-hidden />
            <span>{t("video.timeline.original", { number: model.originalCount })}</span>
          </span>
        )}
      </div>
      <span className="oh-video-timeline-clock" aria-label={t("video.timeline.position")}>
        {videoTime(clampedCurrent)} / {videoTime(model.totalDuration)}
      </span>
    </div>
    <div className="oh-video-timeline-track-wrap">
      <div className="oh-video-timeline-track">
        {model.blocks.map((block) => (
          <button
            key={block.key}
            type="button"
            className={block.tight ? "oh-video-timeline-block tight" : "oh-video-timeline-block"}
            data-kind={block.kind}
            data-segment-id={block.segment.id}
            data-active={block.active ? "true" : undefined}
            data-tight={block.tight ? "true" : undefined}
            disabled={!block.interactive}
            title={block.tooltip}
            aria-label={block.tooltip}
            aria-pressed={block.active}
            style={{
              left: `${String(block.leftPercent)}%`,
              width: `${String(block.widthPercent)}%`
            }}
            onClick={() => { onSelectSegment(block.segment); }}
          >
            <span className="oh-video-timeline-block-bar">
              {!block.tight && <span className="oh-video-timeline-block-label">{block.label}</span>}
            </span>
          </button>
        ))}
      </div>
      <span
        className="oh-video-timeline-playhead"
        aria-hidden
        style={{ left: `${String(model.playheadPercent)}%` }}
      />
    </div>
  </div>;
}

export interface VideoQcMarker {
  readonly key: string;
  readonly hint: VideoQualityReviewHint;
  readonly leftPercent: number;
  readonly widthPercent?: number | undefined;
  readonly label: string;
}

/**
 * Compute single-row QC timestamp marker positions for an output preview (`edited` / `final`).
 * Clamps timestamps cleanly to `[0, duration]` and omits hints without valid timestamps.
 */
export function qcMarkerPositions(
  { t }: I18n,
  reviewHints: readonly VideoQualityReviewHint[],
  duration: number
): readonly VideoQcMarker[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const markers: VideoQcMarker[] = [];
  for (let index = 0; index < reviewHints.length; index += 1) {
    const hint = reviewHints[index];
    if (hint === undefined || hint.timestamp === undefined || !Number.isFinite(hint.timestamp) || hint.timestamp < 0) continue;
    const clampedStart = Math.min(duration, Math.max(0, hint.timestamp));
    const leftPercent = Number(((clampedStart / duration) * 100).toFixed(2));
    let widthPercent: number | undefined;
    if (hint.endTimestamp !== undefined && Number.isFinite(hint.endTimestamp) && hint.endTimestamp > clampedStart) {
      const clampedEnd = Math.min(duration, hint.endTimestamp);
      if (clampedEnd > clampedStart) {
        widthPercent = Number((((clampedEnd - clampedStart) / duration) * 100).toFixed(2));
      }
    }
    const timing = hint.endTimestamp !== undefined && hint.endTimestamp > hint.timestamp
      ? videoRange({ start: hint.timestamp, end: hint.endTimestamp })
      : videoTime(hint.timestamp);
    markers.push({
      key: `${hint.check}-${hint.code}-${String(index)}`,
      hint,
      leftPercent,
      ...(widthPercent === undefined ? {} : { widthPercent }),
      label: t("video.check.at", { label: hint.label, time: timing })
    });
  }
  return markers;
}

export function VideoQcMarkerRail({
  reviewHints,
  duration,
  onSeekHint
}: {
  readonly reviewHints: readonly VideoQualityReviewHint[];
  readonly duration: number;
  readonly onSeekHint: (hint: VideoQualityReviewHint) => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const markers = qcMarkerPositions(i18n, reviewHints, duration);
  if (markers.length === 0) return null;
  return <div className="oh-video-qc-rail" role="group" aria-label={t("video.check.markers")}>
    <div className="oh-video-qc-rail-track">
      {markers.map((marker) => (
        <WorkbenchTooltip key={marker.key} label={t("video.check.marker", { label: marker.label, message: marker.hint.message })}>
          <button
            type="button"
            className="oh-video-qc-tick"
            data-severity={marker.hint.severity}
            data-span={marker.widthPercent !== undefined ? "true" : undefined}
            aria-label={t("video.check.jump", { target: marker.label })}
            style={{
              left: `${String(marker.leftPercent)}%`,
              ...(marker.widthPercent === undefined ? {} : { width: `${String(marker.widthPercent)}%` })
            }}
            onClick={() => { onSeekHint(marker.hint); }}
          />
        </WorkbenchTooltip>
      ))}
    </div>
  </div>;
}

export function VideoQualityCheckPanel({
  qualityCheck,
  stale = false,
  initialOpen = false,
  onSeekHint,
  onDiscussHint
}: {
  readonly qualityCheck: NonNullable<VideoProject["qualityCheck"]>;
  /** The report is about an earlier film. */
  readonly stale?: boolean | undefined;
  readonly initialOpen?: boolean | undefined;
  readonly onSeekHint: ((hint: VideoQualityReviewHint) => void) | undefined;
  readonly onDiscussHint: (hint: VideoQualityReviewHint) => void;
}) {
  const { t, text } = useI18n();
  const [open, setOpen] = useState(initialOpen);
  return <section className="oh-video-qc-panel" aria-label={t("shared.file.check")}>
    <button
      type="button"
      className="oh-video-qc-toggle"
      aria-expanded={open}
      onClick={() => { setOpen((value) => !value); }}
    >
      <span className="oh-video-qc-pill" data-status={stale ? undefined : qualityCheck.status}>
        {t(stale ? "video.check.earlier" : CHECK_STATUS_LABEL[qualityCheck.status])}{!stale && qualityCheck.status === "warn" && qualityCheck.reviewHints.length > 0 ? ` · ${String(qualityCheck.reviewHints.length)}` : ""}
      </span>
      <span className="oh-video-qc-summary">{text(qualityCheck.summary)}</span>
      <span className="oh-video-qc-chevron" aria-hidden="true">{open ? <ChevronUpIcon /> : <ChevronDownIcon />}</span>
    </button>
    {open && <div className="oh-video-qc-body">
      {qualityCheck.checks.length > 0 && <ul className="oh-video-qc-checks">
        {qualityCheck.checks.map((check) => <li key={check.key} data-status={check.status}>
          <span className="oh-video-qc-check-status">{t(CHECK_STATUS_LABEL[check.status])}</span>
          <strong>{text(check.label)}</strong>
          {check.detail !== "" && <small>{text(check.detail)}</small>}
        </li>)}
      </ul>}
      {qualityCheck.reviewHints.length > 0 && <ul className="oh-video-qc-hints">
        {qualityCheck.reviewHints.map((hint, index) => <li key={`${hint.check}-${hint.code}-${String(index)}`} className="oh-video-qc-hint" data-severity={hint.severity}>
          <div className="oh-video-qc-hint-copy">
            <span className="oh-video-qc-hint-badge" data-severity={hint.severity}>{t(CHECK_STATUS_LABEL[hint.severity])}</span>
            <strong>{text(hint.label)}</strong>
            <p>{text(hint.message)}</p>
          </div>
          <div className="oh-video-qc-hint-actions">
            {hint.timestamp !== undefined && onSeekHint !== undefined && <button type="button" onClick={() => { onSeekHint(hint); }}>
              {t("video.check.jump", { target: hint.endTimestamp !== undefined ? videoRange({ start: hint.timestamp, end: hint.endTimestamp }) : videoTime(hint.timestamp) })}
            </button>}
            <button type="button" onClick={() => { onDiscussHint(hint); }}>{t("shared.discuss")}</button>
          </div>
        </li>)}
      </ul>}
      <VideoCheckTechnical qualityCheck={qualityCheck} />
    </div>}
  </section>;
}

/** Stable version key for a preview asset so regenerations are detected per role. */
export function previewAssetVersionKey(asset: Pick<VideoPreviewAsset, "path" | "version">): string {
  return `${asset.path}:${asset.version}`;
}

/** Record `asset` (and current versions of lower-tier roles) so loading `final` never later offers an older `edited`/`preview`. */
export function acknowledgePreviewVersion(
  acknowledged: Map<VideoPreviewAsset["role"], string>,
  previews: readonly VideoPreviewAsset[],
  asset: VideoPreviewAsset
): void {
  const rank = ROLE_RANK[asset.role];
  acknowledged.set(asset.role, previewAssetVersionKey(asset));
  for (const candidate of previews) {
    if (ROLE_RANK[candidate.role] <= rank) {
      acknowledged.set(candidate.role, previewAssetVersionKey(candidate));
    }
  }
}

/**
 * Find the highest-tier non-source preview with an unacknowledged `path:version` at or above the active role.
 * Never offers to downgrade from `final` (1080p) to `edited` (480p `preview.mp4`).
 */
export function discoverNewerPreview(
  previews: readonly VideoPreviewAsset[],
  loadedRole: VideoPreviewAsset["role"] | undefined,
  acknowledged: ReadonlyMap<VideoPreviewAsset["role"], string>
): VideoPreviewAsset | undefined {
  const currentRank = loadedRole === undefined ? -1 : ROLE_RANK[loadedRole];
  let best: VideoPreviewAsset | undefined;
  for (const asset of previews) {
    if (asset.role === "source") continue;
    if (acknowledged.get(asset.role) === previewAssetVersionKey(asset)) continue;
    if (ROLE_RANK[asset.role] < currentRank) continue;
    if (best === undefined || ROLE_RANK[asset.role] > ROLE_RANK[best.role]) {
      best = asset;
    }
  }
  return best;
}

function preferredPreview(project: VideoProject): VideoPreviewAsset | undefined {
  return project.previews.find((item) => item.role === "final") ?? project.previews.find((item) => item.role === "edited") ?? project.previews.find((item) => item.role === "source");
}

function mediaUrl(sessionId: string, asset: VideoPreviewAsset, revision = 0): string {
  return `${endpoint("media", sessionId, asset.path)}&version=${encodeURIComponent(asset.version)}&reload=${String(revision)}`;
}

function sameAsset(a: VideoPreviewAsset | undefined, b: VideoPreviewAsset | undefined): boolean {
  return a?.path === b?.path && a?.version === b?.version;
}

function EmptyVideo({ project, folder, footage, onChat }: {
  readonly project?: VideoProject | undefined;
  /** The workspace folder's name. */
  readonly folder?: string | undefined;
  readonly footage?: readonly string[] | undefined;
  readonly onChat: (prompt: string) => void;
}) {
  const { t } = useI18n();
  return <div className="oh-video-preview-empty"><span aria-hidden="true"><PlayStageIcon /></span><strong>{t(project === undefined ? "video.empty.title" : "video.empty.title.project")}</strong>
    {footage !== undefined && footage.length > 0
      ? <><p>{folder === undefined ? t("video.empty.footage") : t("video.empty.footage.folder", { folder })}</p><div className="oh-video-footage">{footage.map((name) => <button type="button" key={name} onClick={() => { onChat(t("video.starter.footage", { name })); }}>{t("video.empty.use", { name })}</button>)}</div></>
      : <p>{folder === undefined ? t("video.empty.place") : t("video.empty.place.folder", { folder })}</p>}
    <button type="button" onClick={() => { onChat(project === undefined ? t(CREATIVE_STARTERS.video) : t("video.draft.ideas", { title: project.title })); }}>{t("video.empty.discuss")}</button>
  </div>;
}

export interface VideoStudioProps {
  readonly sessionId: string;
  readonly projects: readonly VideoProject[];
  readonly files: readonly GameWorkspaceFile[];
  readonly running: boolean;
  /** The Session is running, whatever it is working on. */
  readonly sessionRunning?: boolean | undefined;
  /** Name of the workspace folder, and the videos lying in it. */
  readonly folder?: string | undefined;
  readonly footage?: readonly string[] | undefined;
  readonly projectId: string | undefined;
  readonly tab: VideoWorkspaceTab;
  readonly hidden: boolean;
  readonly paneId: string;
  readonly onProject: (id: string) => void;
  readonly onTab: (tab: VideoWorkspaceTab) => void;
  readonly onWorkbench: (mode: WorkbenchMode) => void;
  readonly workbenchModes?: readonly WorkbenchMode[] | undefined;
  readonly onWorkbenchSettings?: (() => void) | undefined;
  readonly onCollapse: () => void;
  readonly chatOpen: boolean;
  readonly onChatOpen: (visible: boolean) => void;
  readonly onContinueInChat: (prompt: string) => void;
  readonly editor: GameDocumentEditor;
  readonly canvasByProject?: Readonly<Record<string, CreativeCanvasState>> | undefined;
  readonly onCanvasChange?: ((id: string, value: CreativeCanvasState) => void) | undefined;
  readonly onRefresh?: (() => void) | undefined;
  readonly onCreateProject?: (() => void) | undefined;
  readonly fileReadError?: UiText | undefined;
  readonly onRetryRead?: (() => void) | undefined;
  readonly notices?: ReactNode;
  readonly truncated?: boolean | undefined;
  readonly fileLimit?: number | undefined;
  readonly resolveImageSrc?: ((src: string, basePath?: string) => string | undefined) | undefined;
  readonly justSaved?: boolean | undefined;
}

export function VideoStudio(props: VideoStudioProps) {
  const { t, text } = useI18n();
  const creating = props.projectId === "";
  const project = creating
    ? undefined
    : props.projects.find((item) => item.id === props.projectId) ?? props.projects[0];
  const knownProjectIds = useRef<ReadonlySet<string>>(new Set(props.projects.map((item) => item.id)));
  const [details, setDetails] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const studioRef = useRef<HTMLElement>(null);
  const tabsId = useId();
  useEffect(() => {
    const currentIds = new Set(props.projects.map((item) => item.id));
    if (props.projectId === "") {
      const created = props.projects.find((item) => !knownProjectIds.current.has(item.id));
      if (created !== undefined) props.onProject(created.id);
    }
    knownProjectIds.current = currentIds;
  }, [props.onProject, props.projectId, props.projects]);
  useEffect(() => {
    if (project !== undefined && project.id !== props.projectId) props.onProject(project.id);
  }, [props.onProject, project, props.projectId]);
  useEffect(() => {
    const element = studioRef.current;
    if (element === null) return;
    return observeStudioNarrow(element, setNarrow);
  }, []);
  const tabs = ["preview", "docs"] as const;
  const labels = { preview: t("shared.preview"), docs: t("shared.documents") };
  const effectiveTab = resolveVideoTab(props.tab);
  const detailsFileReadError = props.editor.selected === undefined ? undefined : props.fileReadError;
  const files = project === undefined ? "" : JSON.stringify([project.previews.map(previewAssetVersionKey), project.artifacts.map((file) => [file.path, file.version])]);
  const inWork = useProjectInWork(project?.id, files, props.running, props.sessionRunning === true);
  const watchable = inWork && project?.previews.some((asset) => asset.role === "final") === true;
  return <main ref={studioRef} id={props.paneId} className="oh-video-studio" hidden={props.hidden} data-oh-chat-open={props.chatOpen} data-narrow={narrow || undefined}>
    <header className="oh-workbench-toolbar oh-video-toolbar">
      <div className="oh-workbench-cluster oh-toolbar-lead">
        <WorkbenchModeTabs className="oh-video-mode-tabs" current="video" modes={props.workbenchModes} onSelect={props.onWorkbench} />
        {props.onWorkbenchSettings !== undefined && <WorkbenchSettingsButton onClick={props.onWorkbenchSettings} />}
      </div>
      <div className="oh-toolbar-picker oh-video-project-wrap">
        {props.projects.length > 0 && <WorkbenchSelect
          className="oh-video-project"
          ariaLabel={t("shared.file.videoProject")}
          value={project?.id ?? ""}
          placeholder={t(creating ? "video.project.create" : "video.project.choose")}
          options={props.projects.map((item) => ({ value: item.id, label: item.title }))}
          trailingAction={props.onCreateProject === undefined ? undefined : {
            value: CREATE_PROJECT_VALUE,
            label: t("video.project.create.option"),
            onSelect: props.onCreateProject
          }}
          onChange={props.onProject}
        />}
        {project !== undefined && project.stageLabel !== "" && <span className="oh-toolbar-spare"><span className="oh-video-stage-pill" data-state={watchable ? "working" : project.state}>{watchable ? t("video.project.watchable") : text(project.stageLabel)}</span></span>}
      </div>
      {project !== undefined && <div className="oh-video-tabs" role="tablist" aria-label={t("shared.workbench.video")}>{tabs.map((item) => <button type="button" role="tab" key={item} id={`${tabsId}-${item}-tab`} aria-controls={`${tabsId}-${item}-panel`} aria-selected={effectiveTab === item} tabIndex={effectiveTab === item ? 0 : -1} onKeyDown={(event) => { handleTabKey(event, tabs, effectiveTab, props.onTab); }} onClick={() => { props.onTab(item); }}>{labels[item]}</button>)}</div>}
      <div className="oh-toolbar-actions oh-video-workspace-actions">
        <WorkbenchTooltip label={t("shared.productionDetails")}>
          <button className="oh-toolbar-fold oh-video-details-trigger" type="button" aria-label={t("shared.productionDetails")} onClick={() => { setDetails(true); }}><InfoIcon /><span>{t("shared.productionDetails")}</span>{project?.qualityCheck !== undefined && project.qualityCheck.status !== "pass" && <i className="oh-video-details-dot" data-status={project.qualityCheck.status} aria-hidden />}</button>
        </WorkbenchTooltip>
        <ToolbarButtons chatClass="oh-video-chat-toggle" chatOpen={props.chatOpen} onChatOpen={props.onChatOpen} refreshLabel={t("video.refresh")} onRefresh={props.onRefresh} onCollapse={props.onCollapse} />
      </div>
    </header>
    {props.notices}
    {props.truncated === true && <TruncatedBanner limit={props.fileLimit} />}
    {project === undefined
      ? <EmptyVideo folder={props.folder} footage={props.footage} onChat={props.onContinueInChat} />
      : <VideoWorkspace key={project.id} {...props} project={project} tabsId={tabsId} narrow={narrow} detailsOpen={details} onCloseDetails={() => { setDetails(false); }} />}
    {project === undefined && details && <VideoDetails key="empty" sessionId={props.sessionId} project={undefined} fileReadError={detailsFileReadError} fileReadErrorPath={props.editor.selected} onRetryRead={props.onRetryRead} onClose={() => { setDetails(false); }} />}
  </main>;
}

export interface LoadedPreview {
  readonly asset: VideoPreviewAsset;
  readonly narrative?: VideoNarrativeProjection | undefined;
  readonly narrationPath?: string | undefined;
  readonly narrationVersion?: string | undefined;
  readonly timelinePath?: string | undefined;
  readonly timelineVersion?: string | undefined;
  readonly subtitle?: VideoProject["subtitle"];
}

/** Whether narration or timeline files changed since `loaded` was snapshotted. */
export function hasNarrativeVersionChanged(
  loaded: Pick<LoadedPreview, "narrationPath" | "narrationVersion" | "timelinePath" | "timelineVersion"> | undefined,
  project: Pick<VideoProject, "narrationPath" | "narrationVersion" | "timelinePath" | "timelineVersion">
): boolean {
  if (loaded === undefined) return false;
  return loaded.narrationPath !== project.narrationPath
    || loaded.narrationVersion !== project.narrationVersion
    || loaded.timelinePath !== project.timelinePath
    || loaded.timelineVersion !== project.timelineVersion;
}

function snapshot(project: VideoProject, asset: VideoPreviewAsset): LoadedPreview {
  return {
    asset,
    narrative: project.narrative,
    narrationPath: project.narrationPath,
    narrationVersion: project.narrationVersion,
    timelinePath: project.timelinePath,
    timelineVersion: project.timelineVersion,
    subtitle: project.subtitle
  };
}

function preferredDraftPath(input: {
  readonly timelinePath?: string | undefined;
  readonly narrationPath?: string | undefined;
  readonly narrative?: VideoNarrativeProjection | undefined;
}): string | undefined {
  if (input.timelinePath !== undefined && (input.narrative?.clips !== undefined || input.narrationPath === undefined)) {
    return input.timelinePath;
  }
  return input.narrationPath ?? input.timelinePath;
}

function VideoWorkspace(props: VideoStudioProps & {
  readonly project: VideoProject;
  readonly tabsId: string;
  readonly narrow: boolean;
  readonly detailsOpen: boolean;
  readonly onCloseDetails: () => void;
}) {
  const { project, sessionId, narrow } = props;
  const initial = preferredPreview(project);
  const i18n = useI18n();
  const { t, plural, text } = i18n;
  const [loaded, setLoaded] = useState<LoadedPreview | undefined>(() => initial === undefined ? undefined : snapshot(project, initial));
  const [revision, setRevision] = useState(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [showScript, setShowScript] = useState(false);
  const [scriptCollapsed, setScriptCollapsed] = useState(false);
  const [range, setRange] = useState<VideoTimeRange>();
  const [notice, setNotice] = useState<UiText>();
  const [exporting, setExporting] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const acknowledgedVersions = useRef<Map<VideoPreviewAsset["role"], string>>(new Map());
  const acknowledgedInitialized = useRef(false);
  if (!acknowledgedInitialized.current) {
    acknowledgedInitialized.current = true;
    for (const asset of project.previews) {
      acknowledgedVersions.current.set(asset.role, previewAssetVersionKey(asset));
    }
  }
  useEffect(() => {
    const activeRoles = new Set(project.previews.map((item) => item.role));
    for (const role of acknowledgedVersions.current.keys()) {
      if (!activeRoles.has(role)) acknowledgedVersions.current.delete(role);
    }
  }, [project.previews]);
  const discovered = discoverNewerPreview(project.previews, loaded?.asset.role, acknowledgedVersions.current);
  const video = useRef<HTMLVideoElement>(null);
  const roleTimes = useRef<Partial<Record<VideoPreviewAsset["role"], number>>>({});
  const scriptList = useRef<HTMLDivElement>(null);
  const scriptScrolledAt = useRef(0);
  const playerShell = useRef<HTMLDivElement>(null);
  const pendingSeek = useRef<VideoSeekRequest | undefined>(undefined);
  const editRow = useRef<VideoEditTarget | undefined>(undefined);
  const currentAsset = project.previews.find((asset) => asset.role === loaded?.asset.role);
  const pending = loaded !== undefined && currentAsset !== undefined && !sameAsset(loaded.asset, currentAsset);
  // The Host compares the report with the film. Where it cannot (a report without a size, a remote
  // workspace without times), keep the versions seen with this report even when the user reloads
  // the player or switches between preview roles.
  const qualityCheck = project.qualityCheck;
  const reportKey = qualityCheck === undefined ? undefined : JSON.stringify([qualityCheck.path, qualityCheck.version]);
  const [reviewed, setReviewed] = useState({ reportKey, previews: project.previews });
  if (reportKey !== undefined && reviewed.reportKey !== reportKey) {
    setReviewed({ reportKey, previews: project.previews });
  }
  const reviewRole = reviewHintOutputRole(project, loaded?.asset.role);
  const staleReport = qualityCheck?.stale ?? (reportKey !== undefined && reviewed.reportKey === reportKey && reviewRole !== undefined
    && !sameAsset(reviewed.previews.find((asset) => asset.role === reviewRole), project.previews.find((asset) => asset.role === reviewRole)));
  const unchecked = qualityCheck === undefined && project.stage === "check";
  const scriptPending = hasNarrativeVersionChanged(loaded, project);
  const loadedSegments = loaded?.narrative?.segments ?? [];
  const narrative = loaded?.narrative;
  const loadedDraftPath = loaded === undefined ? undefined : preferredDraftPath(loaded);
  const draftBuffer = loadedDraftPath === undefined ? undefined : props.editor.buffers[loadedDraftPath];
  const draftVersion = loadedDraftPath === loaded?.timelinePath ? loaded?.timelineVersion : loaded?.narrationVersion;
  const loadedDraft = draftBuffer !== undefined && draftBuffer.version === draftVersion && draftBuffer.source !== "agent" ? draftBuffer : undefined;
  const draftText = useMemo(() => videoDraftLookup(loadedDraft?.content, loadedDraft?.saved), [loadedDraft?.content, loadedDraft?.saved]);
  const effectiveTab = resolveVideoTab(props.tab);
  const active = !props.hidden && effectiveTab === "preview";
  const scrollSegmentIntoView = (segmentId: string): void => {
    const list = scriptList.current;
    const row = Array.from(list?.querySelectorAll<HTMLElement>("[data-segment-id]") ?? []).find((item) => item.dataset.segmentId === segmentId);
    if (list === null || row === undefined || typeof list.scrollTo !== "function") return;
    const bounds = list.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      const reduced = typeof globalThis.matchMedia === "function"
        && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
      list.scrollTo({ top: list.scrollTop + rect.top - bounds.top - 12, behavior: reduced ? "instant" : "smooth" });
    }
  };
  useEffect(() => {
    if (!active || selectedId === undefined || video.current?.paused !== false || performance.now() - scriptScrolledAt.current < 4000) return;
    scrollSegmentIntoView(selectedId);
  }, [active, selectedId]);
  useEffect(() => { if (!active) { video.current?.pause(); setShowScript(false); } }, [active]);
  useEffect(() => { setNotice(undefined); }, [effectiveTab]);
  useEffect(() => { if (props.chatOpen) setShowScript(false); }, [props.chatOpen]);
  useEffect(() => { if (!narrow && !props.chatOpen) setShowScript(false); }, [narrow, props.chatOpen]);
  useEffect(() => showScript ? onEscape(() => playerShell.current, () => { setShowScript(false); }) : undefined, [showScript]);
  useEffect(() => {
    if (loaded === undefined && initial !== undefined) {
      acknowledgePreviewVersion(acknowledgedVersions.current, project.previews, initial);
      setLoaded(snapshot(project, initial));
    }
  }, [initial, loaded, project]);
  // When only narration/timeline files change while the loaded video asset stays identical,
  // sync the script sidebar in place without remounting or resetting `<video>` playback.
  useEffect(() => {
    if (loaded === undefined || currentAsset === undefined || pending || discovered !== undefined || !scriptPending) return;
    setLoaded((current) => current === undefined ? current : {
      ...current,
      narrative: project.narrative,
      narrationPath: project.narrationPath,
      narrationVersion: project.narrationVersion,
      timelinePath: project.timelinePath,
      timelineVersion: project.timelineVersion
    });
  }, [currentAsset, discovered, loaded, pending, project.narrationPath, project.narrationVersion, project.narrative, project.timelinePath, project.timelineVersion, scriptPending]);

  const load = (asset: VideoPreviewAsset, seek?: VideoSeekRequest, nextNotice?: UiText): void => {
    if (loaded !== undefined) roleTimes.current[loaded.asset.role] = video.current?.currentTime ?? currentTime;
    video.current?.pause();
    acknowledgePreviewVersion(acknowledgedVersions.current, project.previews, asset);
    pendingSeek.current = seek;
    setLoaded(snapshot(project, asset));
    setReady(false);
    setError(false);
    setCurrentTime(0);
    setDuration(0);
    setRange(seek?.range);
    setNotice(nextNotice);
    setRevision((value) => value + 1);
  };

  const seekLoaded = (request: VideoSeekRequest): void => {
    const outcome = applyLoadedSeek(video.current, request);
    if (outcome.status === "deferred") { pendingSeek.current = request; return; }
    if (outcome.status === "out-of-range") { setNotice(outcome.notice); return; }
    setCurrentTime(video.current?.currentTime ?? request.time);
    setRange(outcome.range);
    if (outcome.clearNotice) setNotice(undefined);
  };

  const requestSeek = (request: VideoSeekRequest): void => {
    const asset = project.previews.find((item) => item.role === request.role);
    if (asset === undefined) { setNotice(message("video.notice.notReady")); return; }
    props.onTab("preview");
    setShowScript(false);
    if (loaded?.asset.role === request.role) seekLoaded(request);
    else load(asset, request);
  };

  const canSource = (segment: VideoNarrativeSegment): boolean => narrative?.authoredClock !== "unknown" && videoSourceRange({ ...project, narrative }, segment, props.files) !== undefined;

  const loadedSpans = (segment: VideoNarrativeSegment): readonly VideoTimeRange[] =>
    loaded?.asset.role !== "source" ? [segment.output] : canSource(segment) ? segment.sourceRanges : [];

  const switchPreview = (asset: VideoPreviewAsset): void => {
    if (asset.role === loaded?.asset.role) return;
    const time = video.current?.currentTime ?? 0;
    const { time: target, mapped } = mapPreviewSwitchTime({
      project,
      files: props.files,
      narrative,
      fromRole: loaded?.asset.role,
      toRole: asset.role,
      currentTime: time,
      fallbackTime: roleTimes.current[asset.role] ?? 0
    });
    const mismatchNotice = mapped
      ? undefined
      : message(target > 0 ? "video.notice.noMatch.resume" : "video.notice.noMatch.start");
    load(asset, { role: asset.role, time: target, preserveNotice: !mapped }, mismatchNotice);
  };

  const canOutput = (segment: VideoNarrativeSegment): boolean => narrative?.authoredClock !== "unknown" && narrative !== undefined && (project.previews.some((asset) => asset.role !== "source") || canSource(segment));

  const locate = (segment: VideoNarrativeSegment, source = false): void => {
    setSelectedId(segment.id);
    if (source) {
      const original = segment.sourceRanges[0];
      if (original !== undefined && canSource(segment)) requestSeek({ role: "source", time: original.start, range: original });
      return;
    }
    const role = loaded?.asset.role === "edited" ? "edited" : project.previews.some((asset) => asset.role === "final") ? "final" : project.previews.some((asset) => asset.role === "edited") ? "edited" : "source";
    const span = role === "source" ? segment.sourceRanges[0] : segment.output;
    if (span !== undefined && canOutput(segment)) requestSeek({ role, time: span.start });
  };

  const seekReviewHint = (hint: VideoQualityReviewHint): void => {
    const resolved = resolveReviewHintSeek(project, loaded?.asset.role, hint);
    if (resolved === undefined) return;
    if ("notice" in resolved) {
      setNotice(resolved.notice);
      return;
    }
    if (pending && loaded?.asset.role === resolved.request.role) {
      setNotice(message("video.notice.loadNewFirst"));
      return;
    }
    requestSeek(resolved.request);
  };

  const discussReviewHint = (hint: VideoQualityReviewHint): void => {
    video.current?.pause();
    const { title, qualityCheck: checked } = project;
    const { label, message: finding } = hint;
    const time = hint.timestamp === undefined ? undefined
      : hint.endTimestamp !== undefined ? videoRange({ start: hint.timestamp, end: hint.endTimestamp }) : videoTime(hint.timestamp);
    props.onContinueInChat([
      time === undefined ? t("video.draft.finding", { title, label, message: finding }) : t("video.draft.findingAt", { title, label, time, message: finding }),
      ...checked?.path === undefined ? [] : [t("video.draft.report", { path: checked.path })],
      t("video.draft.analyse")
    ].join("\n"));
  };

  const editSegment = (segment: VideoNarrativeSegment): void => {
    // The script moved on since this film was loaded: go on with the same line of the new one.
    const same = project.narrative?.segments.filter((item) => item.kind === "narration" && item.text === segment.text) ?? [];
    const current = !scriptPending ? segment : same.length === 1 ? same[0] : same.find((item) => item.id === segment.id);
    const path = scriptPending ? preferredDraftPath(project) : loadedDraftPath;
    const file = project.artifacts.find((artifact) => artifact.path === path);
    if (current === undefined || file === undefined) {
      setNotice(message(props.running ? "video.notice.scriptInWork" : "video.notice.lineGone"));
      return;
    }
    editRow.current = { path: file.path, version: file.version, segment: current };
    props.editor.onSelect(file.path);
    props.editor.onMode("source");
    props.onTab("docs");
  };

  const discuss = (picked?: VideoNarrativeSegment): void => {
    video.current?.pause();
    const playing = videoSegmentAt(loadedSegments, loadedSpans, currentTime, selectedId);
    const segment = picked ?? loadedSegments.find((item) => item.id === playing);
    props.onContinueInChat(videoDiscussPrompt(i18n, {
      title: project.title,
      preview: loaded === undefined ? undefined : videoPreviewLabel(i18n, loaded.asset),
      time: currentTime,
      segment,
      picked: picked !== undefined,
      text: segment === undefined ? undefined : draftText(segment)
    }));
  };

  // Subtitles go with the film that 导出视频 hands out, also while a newer one waits to be loaded.
  const subtitle = pending || discovered !== undefined ? loaded?.subtitle ?? project.subtitle : project.subtitle;
  const downloadSubtitles = async (): Promise<void> => {
    if (subtitle === undefined) return;
    setExporting(true);
    try {
      const file = await json<{ readonly content: string }>(await fetch(endpoint("file", sessionId, subtitle.path)));
      const content = subtitle.from === "file" ? file.content : timelineSubtitles(file.content);
      if (content === undefined) { setNotice(message("video.notice.noSubtitles")); return; }
      const url = URL.createObjectURL(new Blob([content], { type: "application/x-subrip;charset=utf-8" }));
      const link = document.createElement("a"); link.href = url; link.download = `${project.title}-${t("video.preview.final")}.srt`; link.click(); globalThis.setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
    } catch (reason) { setNotice(reason instanceof WorkspaceRequestError ? errorText(reason) : message("video.notice.subtitlesFailed")); }
    finally { setExporting(false); }
  };

  const scriptExpanded = showScript || (!props.chatOpen && !scriptCollapsed && !narrow);
  const detailsFileReadError = props.editor.selected === undefined ? undefined : props.fileReadError;

  const renderSegment = (segment: VideoNarrativeSegment, index: number) => {
    const firstSource = segment.sourceRanges[0];
    const wording = draftText(segment);
    return <article className="oh-video-script-segment" key={segment.id} data-segment-id={segment.id} data-selected={selectedId === segment.id} data-kind={segment.kind}>
      <button className="oh-video-segment-jump" type="button" disabled={!canOutput(segment)} onClick={() => { locate(segment); }}><span>{segment.kind === "original" ? t("video.timeline.originalKept") : t("video.timeline.narration", { number: String((segment.index ?? index) + 1).padStart(2, "0") })}<small>{t(narrative?.authoredClock === "unknown" ? "video.time.script" : "video.time.output", { range: videoRange(segment.output) })}</small></span><p>{wording ?? t("video.script.listen")}{wording !== segment.text && <small className="oh-video-draft-wording">{t("video.script.draftWording")}</small>}{wording === segment.text && segment.index !== undefined && loaded?.timelineVersion === project.timelineVersion && project.unvoiced?.includes(segment.index) === true && <small className="oh-video-draft-wording">{t("video.script.oldVoice")}</small>}</p></button>
      <footer>{canSource(segment) && firstSource !== undefined ? <button type="button" onClick={() => { locate(segment, true); }}>{t("video.time.source", { range: videoRange(firstSource) })}</button> : <span>{segment.sourceRanges.length > 1 && t("video.script.manySources")}</span>}<div>{segment.kind === "narration" && <button type="button" onClick={() => { editSegment(segment); }}>{t("video.script.edit")}</button>}<button type="button" aria-label={t("video.script.discussSegment", { number: index + 1 })} onClick={() => { discuss(segment); }}>{t("shared.discuss")}</button></div></footer>
    </article>;
  };

  useEffect(() => {
    const syncFullscreen = (): void => {
      setIsFullscreen(playerShell.current !== null && document.fullscreenElement === playerShell.current);
    };
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => { document.removeEventListener("fullscreenchange", syncFullscreen); };
  }, []);

  const toggleFullscreen = (): void => {
    const shell = playerShell.current;
    if (shell === null) return;
    if (document.fullscreenElement === shell) {
      void document.exitFullscreen().catch(() => { setNotice(message("shared.fullscreen.exitFailed")); });
      return;
    }
    void shell.requestFullscreen().catch(() => { setNotice(message("video.notice.noFullscreen")); });
  };

  const nextUpdateAsset = discovered ?? (pending ? currentAsset : undefined);

  return <div className="oh-video-panels">
    {notice !== undefined && <div className="oh-video-notice-row" role="status"><p className="oh-video-notice">{text(notice)}</p><button type="button" aria-label={t("shared.notice.close")} onClick={() => { setNotice(undefined); }}><CloseIcon /></button></div>}
    <section role="tabpanel" id={`${props.tabsId}-preview-panel`} aria-labelledby={`${props.tabsId}-preview-tab`} hidden={effectiveTab !== "preview"}>
      <div className="oh-video-preview-layout" data-script-open={showScript} data-script-collapsed={scriptCollapsed || loaded === undefined}>
        <div className="oh-video-preview-main">
          {loaded === undefined ? <EmptyVideo project={project} folder={props.folder} footage={props.footage} onChat={props.onContinueInChat} /> : <div ref={playerShell} className="oh-video-preview-shell" data-state={error ? "error" : props.running ? "building" : ready ? "ready" : "loading"}>
            <div className="oh-video-stagebar">
              <div className="oh-video-version-tabs" role="tablist" aria-label={t("video.preview.versions")}>
                {project.previews.map((asset) => <WorkbenchTooltip key={asset.role} label={t(PREVIEW_HINTS[asset.role])}><button type="button" role="tab" aria-selected={asset.role === loaded.asset.role} tabIndex={asset.role === loaded.asset.role ? 0 : -1} onClick={() => { switchPreview(asset); }} onKeyDown={(event) => { handleTabKey(event, project.previews.map((item) => item.role), loaded.asset.role, (role) => { const next = project.previews.find((item) => item.role === role); if (next !== undefined) switchPreview(next); }); }}>{videoPreviewLabel(i18n, asset)}</button></WorkbenchTooltip>)}
              </div>
              <div className="oh-video-preview-actions">
                <button className="oh-video-context-action" type="button" aria-expanded={scriptExpanded} onClick={() => { if (props.chatOpen || narrow) setShowScript((value) => !value); else setScriptCollapsed((value) => !value); }}>{t("shared.file.narration")}</button>
                <button className="oh-video-context-action" type="button" onClick={() => { discuss(); }}>{t("video.preview.discuss")}</button>
                {loaded.asset.role !== "source" && <a href={mediaUrl(sessionId, loaded.asset, revision)} download={`${project.title}-${videoPreviewLabel(i18n, loaded.asset)}.${loaded.asset.path.split(".").at(-1) ?? "mp4"}`}>{t("video.preview.export")}</a>}
                <WorkbenchTooltip label={t(isFullscreen ? "shared.fullscreen.exit" : "video.preview.fullscreen")}><button className="oh-video-fullscreen-toggle" type="button" aria-label={t(isFullscreen ? "shared.fullscreen.exit" : "video.preview.fullscreen")} aria-pressed={isFullscreen} onClick={toggleFullscreen}>{isFullscreen ? <ExitFullscreenIcon /> : <FullscreenIcon />}</button></WorkbenchTooltip>
              </div>
            </div>
            <div className="oh-video-player-stage">
              <video
                key={`${loaded.asset.path}:${loaded.asset.version}:${String(revision)}`}
                ref={video}
                src={mediaUrl(sessionId, loaded.asset, revision)}
                controls
                preload="metadata"
                playsInline
                onLoadedMetadata={() => {
                  setReady(true);
                  setError(false);
                  const nextDuration = video.current?.duration;
                  setDuration(typeof nextDuration === "number" && Number.isFinite(nextDuration) && nextDuration > 0 ? nextDuration : 0);
                  const request = pendingSeek.current;
                  pendingSeek.current = undefined;
                  if (request !== undefined) seekLoaded(request);
                }}
                onError={() => { setError(true); setReady(false); }}
                onTimeUpdate={() => {
                  const element = video.current;
                  if (element === null) return;
                  setCurrentTime(element.currentTime);
                  if (range !== undefined && element.currentTime >= range.end) { element.pause(); setRange(undefined); }
                  setSelectedId((current) => videoSegmentAt(loadedSegments, loadedSpans, element.currentTime, current));
                }}
              />
              {error && <div className="oh-video-media-error" role="alert"><strong>{t("video.preview.failed")}</strong><button type="button" onClick={() => { load(loaded.asset); }}>{t("video.preview.reload")}</button><a href={mediaUrl(sessionId, loaded.asset, revision)} target="_blank" rel="noreferrer">{t("video.preview.newWindow")}</a></div>}
            </div>
            <div className="oh-video-player-footer">
              <VideoTimelineRail
                segments={loadedSegments}
                role={loaded.asset.role}
                duration={duration}
                currentTime={currentTime}
                selectedId={selectedId}
                draftText={draftText}
                resolveSourceSpan={(segment) => videoSourceRange({ ...project, narrative }, segment, props.files)}
                canSeekSegment={(segment) => loaded.asset.role === "source" ? canSource(segment) : canOutput(segment)}
                onSelectSegment={(segment) => {
                  locate(segment, loaded.asset.role === "source");
                  scrollSegmentIntoView(segment.id);
                }}
              />
              {qualityCheck !== undefined && !staleReport && !pending && loaded.asset.role === reviewRole && (
                <VideoQcMarkerRail reviewHints={qualityCheck.reviewHints} duration={duration} onSeekHint={seekReviewHint} />
              )}
              <div role="status">{(props.running || range !== undefined) && <div className="oh-video-player-caption"><span>{range === undefined ? "" : t("video.preview.checking", { range: videoRange(range) })}</span><span>{props.running && t("video.preview.working")}</span></div>}</div>
            </div>
          </div>}
          {(staleReport || unchecked) && nextUpdateAsset === undefined && <div className="oh-video-action-notice" role="status"><div><strong>{t(unchecked ? "video.check.missing" : "video.check.outdated")}</strong><span>{t(props.running ? "video.check.inWork" : unchecked ? "video.check.missing.detail" : "video.check.outdated.detail")}</span></div><button type="button" onClick={() => { props.onContinueInChat(videoRecheckPrompt(i18n, project)); }}>{t(unchecked ? "video.check.ask" : "video.check.askAgain")}</button></div>}
          {qualityCheck !== undefined && <VideoQualityCheckPanel key={`${project.id}:${qualityCheck.version ?? qualityCheck.status}`} qualityCheck={qualityCheck} stale={staleReport} initialOpen={qualityCheck.status === "fail"} onSeekHint={staleReport ? undefined : seekReviewHint} onDiscussHint={discussReviewHint} />}
          {loaded !== undefined && currentAsset === undefined && <p className="oh-video-notice" role="status">{t("video.preview.removed")}</p>}
          {nextUpdateAsset !== undefined && <div className="oh-video-version-notice" role="status"><div><strong>{t("video.preview.newVersion")}</strong><span>{t("video.preview.newVersion.detail")}</span></div><button type="button" onClick={() => { load(nextUpdateAsset); }}>{t("shared.preview.loadNew")}</button></div>}
        </div>
        {loaded !== undefined && showScript && <div className="oh-video-script-backdrop" aria-hidden="true" onClick={() => { setShowScript(false); }} />}
        {loaded !== undefined && <aside className="oh-video-script-panel" aria-label={t("video.script.label")}><header><h3>{t("shared.file.narration")} <small>{loadedSegments.length > 0 && plural("video.script.count", loadedSegments.length)}</small></h3><button type="button" aria-label={t("video.script.collapse")} onClick={() => { setShowScript(false); setScriptCollapsed(true); }}><CloseIcon /></button></header><div ref={scriptList} className="oh-video-segment-list" onWheel={() => { scriptScrolledAt.current = performance.now(); }} onTouchMove={() => { scriptScrolledAt.current = performance.now(); }}>{loadedSegments.length > 0 ? loadedSegments.map(renderSegment) : <div className="oh-video-script-empty"><button type="button" onClick={() => { props.onContinueInChat(t("video.draft.mainLine", { title: project.title })); }}>{t("video.script.discussDirection")}</button></div>}</div></aside>}
      </div>
    </section>
    <section role="tabpanel" id={`${props.tabsId}-docs-panel`} aria-labelledby={`${props.tabsId}-docs-tab`} hidden={effectiveTab !== "docs"}>{!props.hidden && effectiveTab === "docs" && <VideoDocuments project={project} editRow={editRow} editor={props.editor} onChat={props.onContinueInChat} fileReadError={props.fileReadError} onRetryRead={props.onRetryRead} resolveImageSrc={props.resolveImageSrc} justSaved={props.justSaved} running={props.running} />}<div className="oh-video-document-export">{subtitle !== undefined && <button type="button" disabled={exporting} onClick={() => { void downloadSubtitles(); }}>{t(exporting ? "video.subtitles.exporting" : "video.subtitles.export")}</button>}</div></section>
    {props.detailsOpen && <VideoDetails key={project.id} sessionId={sessionId} project={project} fileReadError={detailsFileReadError} fileReadErrorPath={props.editor.selected} onRetryRead={props.onRetryRead} onSeekHint={staleReport ? undefined : seekReviewHint} onDiscussHint={discussReviewHint} onClose={props.onCloseDetails} />}
  </div>;
}
