import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { VideoNarrativeProjection, VideoNarrativeSegment, VideoTimeRange, VideoTimelineClip } from "../video-narrative.js";
import type { VideoCheckItemStatus, VideoPreviewAsset, VideoQualityReviewHint } from "../video-project.js";
import type { WorkbenchMode } from "./file-activity.js";
import type { CreativeCanvasState } from "./creative-canvas.js";
import type { GameDocumentEditor } from "./game-documents.js";
import type { GameWorkspaceFile } from "./game-workspace-types.js";
import { VideoDetails } from "./video-details.js";
import { VideoDocuments, type VideoEditTarget } from "./video-documents.js";
import { WorkbenchModeTabs } from "./workbench-mode-tabs.js";
import { WorkbenchSelect } from "./workbench-select.js";
import { WorkbenchSettingsButton } from "./workbench-settings-panel.js";
import { endpoint, handleTabKey } from "./workbench-ui.js";
import { routeErrorBody } from "./request-error.js";
import {
  videoDiscussPrompt,
  videoDraftLookup,
  videoPreviewLabel,
  videoRange,
  videoSegmentAt,
  videoSourceRange,
  videoSubtitleArtifact,
  videoTime,
  type VideoProject,
  type VideoWorkspaceTab
} from "./video-workspace-model.js";

export type { VideoProject, VideoWorkspaceTab } from "./video-workspace-model.js";
export type { VideoPreviewAsset, VideoArtifactSummary, VideoQualityCheckSummary, VideoQualityReviewHint } from "../video-project.js";
export { VideoEnvironmentReport, type VideoPreflight } from "./video-environment.js";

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

const CHECK_STATUS_LABEL: Readonly<Record<VideoCheckItemStatus, string>> = {
  pass: "通过",
  warn: "需复核",
  fail: "失败",
  skip: "跳过"
};

function RefreshIcon() {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13.5 8a5.5 5.5 0 1 1-1.45-3.73" />
      <path d="M13.5 2.75v2.75h-2.75" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 4l8 8" />
      <path d="M12 4l-8 8" />
    </svg>
  );
}

function FullscreenIcon() {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.75 2.5H3.5a1 1 0 0 0-1 1v2.25" />
      <path d="M10.25 2.5h2.25a1 1 0 0 1 1 1v2.25" />
      <path d="M13.5 10.25v2.25a1 1 0 0 1-1 1h-2.25" />
      <path d="M2.5 10.25v2.25a1 1 0 0 0 1 1h2.25" />
    </svg>
  );
}

function ExitFullscreenIcon() {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.75 2.5v2.25a1 1 0 0 1-1 1H2.5" />
      <path d="M10.25 2.5v2.25a1 1 0 0 0 1 1h2.25" />
      <path d="M10.25 13.5v-2.25a1 1 0 0 1 1-1h2.25" />
      <path d="M5.75 13.5v-2.25a1 1 0 0 0-1-1H2.5" />
    </svg>
  );
}

function ChevronIcon({ open }: { readonly open: boolean }) {
  return (
    <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={open ? "M4.5 10L8 6.5L11.5 10" : "M4.5 6.5L8 10L11.5 6.5"} />
    </svg>
  );
}

function PanelRightIcon() {
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="2" />
      <path d="M9.75 2.75v10.5" />
    </svg>
  );
}

function PlayStageIcon() {
  return (
    <svg width={26} height={26} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="7 5 19 12 7 19 7 5" />
    </svg>
  );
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
  readonly notice?: string | undefined;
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
      return { status: "out-of-range", clearNotice: false, notice: "这段文稿超出当前视频范围，可以先核对文稿或载入新版。" };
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
): { readonly request: VideoSeekRequest } | { readonly notice: string } | undefined {
  if (hint.timestamp === undefined) return undefined;
  const targetRole = reviewHintOutputRole(project, loadedRole);
  if (targetRole === undefined) {
    return { notice: project.previews.some((asset) => asset.role !== "source")
      ? "体检对应的视频已不在项目中，请重新体检。"
      : "暂无成片或粗剪预览，无法按质检时间戳跳转。" };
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
export function videoTimelineRailModel(input: {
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
    const label = item.segment.kind === "original" ? "原声" : num;
    const tooltipTitle = item.segment.kind === "original" ? "保留原声" : `解说 ${num}`;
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
  const model = videoTimelineRailModel({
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
  return <div className="oh-video-timeline-rail" role="group" aria-label="解说与原声时间线">
    <div className="oh-video-timeline-header">
      <div className="oh-video-timeline-legend">
        {model.narrationCount > 0 && (
          <span className="oh-video-timeline-legend-item">
            <i className="oh-video-timeline-swatch" data-kind="narration" aria-hidden />
            <span>解说 {String(model.narrationCount)}</span>
          </span>
        )}
        {model.originalCount > 0 && (
          <span className="oh-video-timeline-legend-item">
            <i className="oh-video-timeline-swatch" data-kind="original" aria-hidden />
            <span>原声 {String(model.originalCount)}</span>
          </span>
        )}
      </div>
      <span className="oh-video-timeline-clock" aria-label="播放进度">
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
      label: `${hint.label}（${timing}）`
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
  const markers = qcMarkerPositions(reviewHints, duration);
  if (markers.length === 0) return null;
  return <div className="oh-video-qc-rail" role="group" aria-label="体检问题标记">
    <div className="oh-video-qc-rail-track">
      {markers.map((marker) => (
        <button
          key={marker.key}
          type="button"
          className="oh-video-qc-tick"
          data-severity={marker.hint.severity}
          data-span={marker.widthPercent !== undefined ? "true" : undefined}
          aria-label={`跳到 ${marker.label}`}
          title={`${marker.label}：${marker.hint.message}`}
          style={{
            left: `${String(marker.leftPercent)}%`,
            ...(marker.widthPercent === undefined ? {} : { width: `${String(marker.widthPercent)}%` })
          }}
          onClick={() => { onSeekHint(marker.hint); }}
        />
      ))}
    </div>
  </div>;
}

export function VideoQualityCheckPanel({
  qualityCheck,
  initialOpen = false,
  onSeekHint,
  onDiscussHint
}: {
  readonly qualityCheck: NonNullable<VideoProject["qualityCheck"]>;
  readonly initialOpen?: boolean | undefined;
  readonly onSeekHint: ((hint: VideoQualityReviewHint) => void) | undefined;
  readonly onDiscussHint: (hint: VideoQualityReviewHint) => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  return <section className="oh-video-qc-panel" aria-label="成片体检">
    <button
      type="button"
      className="oh-video-qc-toggle"
      aria-expanded={open}
      onClick={() => { setOpen((value) => !value); }}
    >
      <span className="oh-video-qc-pill" data-status={qualityCheck.status}>
        {qualityCheck.status === "pass" ? "通过" : qualityCheck.status === "warn" ? `需复核${qualityCheck.reviewHints.length > 0 ? ` · ${String(qualityCheck.reviewHints.length)}` : ""}` : "失败"}
      </span>
      <span className="oh-video-qc-summary">{qualityCheck.summary}</span>
      <span className="oh-video-qc-chevron" aria-hidden="true"><ChevronIcon open={open} /></span>
    </button>
    {open && <div className="oh-video-qc-body">
      {qualityCheck.checks.length > 0 && <ul className="oh-video-qc-checks">
        {qualityCheck.checks.map((check) => <li key={check.key} data-status={check.status}>
          <span className="oh-video-qc-check-status">{CHECK_STATUS_LABEL[check.status]}</span>
          <strong>{check.label}</strong>
          {check.detail !== "" && <small>{check.detail}</small>}
        </li>)}
      </ul>}
      {qualityCheck.reviewHints.length > 0 && <ul className="oh-video-qc-hints">
        {qualityCheck.reviewHints.map((hint, index) => <li key={`${hint.check}-${hint.code}-${String(index)}`} className="oh-video-qc-hint" data-severity={hint.severity}>
          <div className="oh-video-qc-hint-copy">
            <span className="oh-video-qc-hint-badge" data-severity={hint.severity}>{hint.severity === "fail" ? "失败" : "待复核"}</span>
            <strong>{hint.label}</strong>
            <p>{hint.message}</p>
          </div>
          <div className="oh-video-qc-hint-actions">
            {hint.timestamp !== undefined && onSeekHint !== undefined && <button type="button" onClick={() => { onSeekHint(hint); }}>
              跳到 {hint.endTimestamp !== undefined ? videoRange({ start: hint.timestamp, end: hint.endTimestamp }) : videoTime(hint.timestamp)}
            </button>}
            <button type="button" onClick={() => { onDiscussHint(hint); }}>讨论</button>
          </div>
        </li>)}
      </ul>}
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

function EmptyVideo({ project, onChat }: { readonly project?: VideoProject | undefined; readonly onChat: (prompt: string) => void }) {
  return <div className="oh-video-preview-empty"><span aria-hidden="true"><PlayStageIcon /></span><strong>{project === undefined ? "把这段故事，讲给更多人听" : "先看看原片，想想怎么讲"}</strong><p>提供原片，一起梳理主线、解说与保留原声。</p><button type="button" onClick={() => { onChat(project === undefined ? "我想制作一段视频解说，请先和我讨论素材、观众和想讲的故事。" : `我想讨论《${project.title}》怎么讲，先看看已有素材和解说想法。`); }}>聊聊解说想法</button></div>;
}

export interface VideoStudioProps {
  readonly sessionId: string;
  readonly projects: readonly VideoProject[];
  readonly files: readonly GameWorkspaceFile[];
  readonly running: boolean;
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
  readonly fileReadError?: string | null | undefined;
  readonly onRetryRead?: (() => void) | undefined;
  readonly workspaceError?: string | null | undefined;
  readonly truncated?: boolean | undefined;
  readonly resolveImageSrc?: ((src: string, basePath?: string) => string | undefined) | undefined;
  readonly justSaved?: boolean | undefined;
}

export function VideoStudio(props: VideoStudioProps) {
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
  const labels = { preview: "预览", docs: "文稿" };
  const effectiveTab = resolveVideoTab(props.tab);
  const detailsFileReadError = props.editor.selected === undefined ? undefined : props.fileReadError;
  return <main ref={studioRef} id={props.paneId} className="oh-video-studio" hidden={props.hidden} data-oh-chat-open={props.chatOpen} data-narrow={narrow || undefined}>
    <header className="oh-video-toolbar">
      <div className="oh-workbench-cluster">
        <WorkbenchModeTabs className="oh-video-mode-tabs" current="video" modes={props.workbenchModes} onSelect={props.onWorkbench} />
        {props.onWorkbenchSettings !== undefined && <WorkbenchSettingsButton onClick={props.onWorkbenchSettings} />}
      </div>
      <div className="oh-video-project-wrap">
        {props.projects.length > 0 && <WorkbenchSelect
          className="oh-video-project"
          ariaLabel="视频项目"
          value={project?.id ?? ""}
          placeholder={creating ? "新建视频项目" : "选择视频项目"}
          options={props.projects.map((item) => ({ value: item.id, label: item.title }))}
          trailingAction={props.onCreateProject === undefined ? undefined : {
            value: CREATE_PROJECT_VALUE,
            label: "+ 新建视频项目",
            onSelect: props.onCreateProject
          }}
          onChange={props.onProject}
        />}
        {project !== undefined && project.stageLabel !== "" && <span className="oh-video-stage-pill" data-state={project.state} title={`当前制作阶段：${project.stageLabel}`}>{project.stageLabel}</span>}
      </div>
      {project !== undefined && <div className="oh-video-tabs" role="tablist" aria-label="视频工作台">{tabs.map((item) => <button type="button" role="tab" key={item} id={`${tabsId}-${item}-tab`} aria-controls={`${tabsId}-${item}-panel`} aria-selected={effectiveTab === item} tabIndex={effectiveTab === item ? 0 : -1} onKeyDown={(event) => { handleTabKey(event, tabs, effectiveTab, props.onTab); }} onClick={() => { props.onTab(item); }}>{labels[item]}</button>)}</div>}
      <div className="oh-video-workspace-actions">
        <button className="oh-video-details-trigger" type="button" onClick={() => { setDetails(true); }}>制作详情{project?.qualityCheck !== undefined && project.qualityCheck.status !== "pass" && <i className="oh-video-details-dot" data-status={project.qualityCheck.status} aria-hidden />}</button>
        <button className="oh-video-chat-toggle" type="button" aria-label={props.chatOpen ? "收起原生 Chat" : "展开原生 Chat"} title={props.chatOpen ? "收起对话栏" : "展开对话栏"} aria-expanded={props.chatOpen} onClick={() => { props.onChatOpen(!props.chatOpen); }}><PanelRightIcon /><span>对话</span></button>
        {props.onRefresh !== undefined && <button className="oh-video-refresh" type="button" aria-label="刷新视频项目" title="刷新视频项目" onClick={props.onRefresh}><RefreshIcon /></button>}
        <button className="oh-workbench-collapse" type="button" title="收起创作工作台" aria-label="收起创作工作台" onClick={props.onCollapse}><CloseIcon /></button>
      </div>
    </header>
    {props.workspaceError !== null && props.workspaceError !== undefined && props.workspaceError !== "" && (
      <div className="oh-story-error oh-video-workspace-error" role="alert">
        <span>{props.workspaceError}</span>
        {props.onRefresh !== undefined && <button type="button" onClick={props.onRefresh}>重试</button>}
      </div>
    )}
    {props.truncated === true && (
      <div className="oh-story-warning oh-story-truncated-banner" role="status">
        工作区文件数已达上限，部分文件未列出；请清理临时目录或刷新。
      </div>
    )}
    {project === undefined
      ? <EmptyVideo onChat={props.onContinueInChat} />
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
    timelineVersion: project.timelineVersion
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
  const [notice, setNotice] = useState<string>();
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
  // check.json has no output fingerprint. Keep the versions seen with this report
  // even when the user reloads the player or switches between preview roles.
  const qualityCheck = project.qualityCheck;
  const reportKey = qualityCheck === undefined ? undefined : JSON.stringify([qualityCheck.path, qualityCheck.version]);
  const [reviewed, setReviewed] = useState({ reportKey, previews: project.previews });
  if (reportKey !== undefined && reviewed.reportKey !== reportKey) {
    setReviewed({ reportKey, previews: project.previews });
  }
  const reviewRole = reviewHintOutputRole(project, loaded?.asset.role);
  const staleReport = reportKey !== undefined && reviewed.reportKey === reportKey && reviewRole !== undefined
    && !sameAsset(reviewed.previews.find((asset) => asset.role === reviewRole), project.previews.find((asset) => asset.role === reviewRole));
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
  useEffect(() => { if (!showScript) return; const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setShowScript(false); }; globalThis.addEventListener("keydown", escape); return () => { globalThis.removeEventListener("keydown", escape); }; }, [showScript]);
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

  const load = (asset: VideoPreviewAsset, seek?: VideoSeekRequest, nextNotice?: string): void => {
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
    if (asset === undefined) { setNotice("这份视频还没有准备好，先继续核对文稿。"); return; }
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
      : target > 0
        ? "这段没有对应画面，已回到上次看到的位置。"
        : "这段没有对应画面，已回到开头。";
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
      setNotice("体检对应的是新版本，请先载入新版本再核对。");
      return;
    }
    requestSeek(resolved.request);
  };

  const discussReviewHint = (hint: VideoQualityReviewHint): void => {
    video.current?.pause();
    const timing = hint.timestamp === undefined
      ? ""
      : hint.endTimestamp !== undefined
        ? `（时间 ${videoRange({ start: hint.timestamp, end: hint.endTimestamp })}）`
        : `（时间 ${videoTime(hint.timestamp)}）`;
    const checkPath = project.qualityCheck?.path === undefined ? "" : `\n体检报告：${project.qualityCheck.path}`;
    props.onContinueInChat(`我想处理《${project.title}》成片体检里的「${hint.label}」${timing}：${hint.message}。${checkPath}\n请结合时间线与素材分析原因，并给出修改方案。`);
  };

  const editSegment = (segment: VideoNarrativeSegment): void => {
    const file = project.artifacts.find((artifact) => artifact.path === loadedDraftPath);
    if (scriptPending || file === undefined) {
      setNotice("解说稿已更新，请先载入新版本或打开文稿核对。");
      return;
    }
    editRow.current = { path: file.path, version: file.version, segment };
    props.editor.onSelect(file.path);
    props.editor.onMode("source");
    props.onTab("docs");
  };

  const discuss = (picked?: VideoNarrativeSegment): void => {
    video.current?.pause();
    const playing = videoSegmentAt(loadedSegments, loadedSpans, currentTime, selectedId);
    const segment = picked ?? loadedSegments.find((item) => item.id === playing);
    props.onContinueInChat(videoDiscussPrompt({
      title: project.title,
      preview: loaded === undefined ? undefined : videoPreviewLabel(loaded.asset),
      time: currentTime,
      segment,
      picked: picked !== undefined,
      text: segment === undefined ? undefined : draftText(segment)
    }));
  };

  const subtitleArtifact = videoSubtitleArtifact(project);
  const downloadSubtitles = async (): Promise<void> => {
    if (subtitleArtifact === undefined) return;
    setExporting(true);
    try {
      const response = await fetch(endpoint("file", sessionId, subtitleArtifact.path));
      let payload: { readonly content?: string } | undefined;
      try {
        payload = await response.json() as { readonly content?: string };
      } catch {
        payload = undefined;
      }
      if (!response.ok || payload?.content === undefined) throw new Error(routeErrorBody(payload)?.message ?? "字幕暂时无法导出");
      const url = URL.createObjectURL(new Blob([payload.content], { type: "application/x-subrip;charset=utf-8" }));
      const link = document.createElement("a"); link.href = url; link.download = `${project.title}.srt`; link.click(); globalThis.setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
    } catch (reason) { setNotice(reason instanceof Error ? reason.message : String(reason)); }
    finally { setExporting(false); }
  };

  const scriptExpanded = showScript || (!props.chatOpen && !scriptCollapsed && !narrow);
  const detailsFileReadError = props.editor.selected === undefined ? undefined : props.fileReadError;

  const renderSegment = (segment: VideoNarrativeSegment, index: number) => {
    const firstSource = segment.sourceRanges[0];
    const wording = draftText(segment);
    return <article className="oh-video-script-segment" key={segment.id} data-segment-id={segment.id} data-selected={selectedId === segment.id} data-kind={segment.kind}>
      <button className="oh-video-segment-jump" type="button" disabled={!canOutput(segment)} onClick={() => { locate(segment); }}><span>{segment.kind === "original" ? "保留原声" : `解说 ${String((segment.index ?? index) + 1).padStart(2, "0")}`}<small>{narrative?.authoredClock === "unknown" ? "文稿时间" : "输出"} {videoRange(segment.output)}</small></span><p>{wording ?? "听一听原片里值得留下的声音。"}{wording !== segment.text && <small className="oh-video-draft-wording">改稿文案 · 配音未更新</small>}</p></button>
      <footer>{canSource(segment) && firstSource !== undefined ? <button type="button" onClick={() => { locate(segment, true); }}>原片 {videoRange(firstSource)}</button> : <span>{segment.sourceRanges.length > 1 && "对应多段原片"}</span>}<div>{segment.kind === "narration" && <button type="button" onClick={() => { editSegment(segment); }}>改稿</button>}<button type="button" aria-label={`讨论第 ${String(index + 1)} 段`} onClick={() => { discuss(segment); }}>讨论</button></div></footer>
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
      void document.exitFullscreen().catch(() => { setNotice("暂时无法退出全屏，请按 Esc 键退出。"); });
      return;
    }
    void shell.requestFullscreen().catch(() => { setNotice("当前环境暂不支持全屏，可以在新窗口打开视频。"); });
  };

  const nextUpdateAsset = discovered ?? (pending ? currentAsset : undefined);

  return <div className="oh-video-panels">
    {notice !== undefined && <div className="oh-video-notice-row" role="status"><p className="oh-video-notice">{notice}</p><button type="button" aria-label="关闭提示" onClick={() => { setNotice(undefined); }}><CloseIcon /></button></div>}
    <section role="tabpanel" id={`${props.tabsId}-preview-panel`} aria-labelledby={`${props.tabsId}-preview-tab`} hidden={effectiveTab !== "preview"}>
      <div className="oh-video-preview-layout" data-script-open={showScript} data-script-collapsed={scriptCollapsed || loaded === undefined}>
        <div className="oh-video-preview-main">
          {loaded === undefined ? <EmptyVideo project={project} onChat={props.onContinueInChat} /> : <div ref={playerShell} className="oh-video-preview-shell" data-state={error ? "error" : props.running ? "building" : ready ? "ready" : "loading"}>
            <div className="oh-video-stagebar">
              <div className="oh-video-version-tabs" role="tablist" aria-label="预览版本">
                {project.previews.map((asset) => {
                  const previewTitle = asset.role === "source"
                    ? "查看原始素材视频"
                    : asset.role === "final"
                      ? "查看已合音与字幕的最终成片"
                      : "查看已剪辑的画面预览";
                  return <button type="button" role="tab" key={asset.role} title={previewTitle} aria-selected={asset.role === loaded.asset.role} tabIndex={asset.role === loaded.asset.role ? 0 : -1} onClick={() => { switchPreview(asset); }} onKeyDown={(event) => { handleTabKey(event, project.previews.map((item) => item.role), loaded.asset.role, (role) => { const next = project.previews.find((item) => item.role === role); if (next !== undefined) switchPreview(next); }); }}>{videoPreviewLabel(asset)}</button>;
                })}
              </div>
              <div className="oh-video-preview-actions">
                <button className="oh-video-context-action" type="button" aria-expanded={scriptExpanded} onClick={() => { if (props.chatOpen || narrow) setShowScript((value) => !value); else setScriptCollapsed((value) => !value); }}>解说稿</button>
                <button className="oh-video-context-action" type="button" onClick={() => { discuss(); }}>讨论当前画面</button>
                {loaded.asset.role !== "source" && <a href={mediaUrl(sessionId, loaded.asset, revision)} download={`${project.title}-${videoPreviewLabel(loaded.asset)}.${loaded.asset.path.split(".").at(-1) ?? "mp4"}`}>导出视频</a>}
                <button className="oh-video-fullscreen-toggle" type="button" aria-label={isFullscreen ? "退出全屏" : "全屏预览"} aria-pressed={isFullscreen} title={isFullscreen ? "退出全屏" : "全屏预览"} onClick={toggleFullscreen}>{isFullscreen ? <ExitFullscreenIcon /> : <FullscreenIcon />}</button>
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
              {error && <div className="oh-video-media-error" role="alert"><strong>暂时无法播放这段视频</strong><button type="button" onClick={() => { load(loaded.asset); }}>重新读取视频</button><a href={mediaUrl(sessionId, loaded.asset, revision)} target="_blank" rel="noreferrer">在新窗口打开</a></div>}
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
              <div role="status">{(props.running || range !== undefined) && <div className="oh-video-player-caption"><span>{range === undefined ? "" : `核对 ${videoRange(range)}`}</span><span>{props.running ? "正在继续制作 · 当前视频保留" : ""}</span></div>}</div>
            </div>
          </div>}
          {staleReport && <p className="oh-video-notice" role="status">视频已更新，旧报告的时间点已停用，请重新体检。</p>}
          {qualityCheck !== undefined && <VideoQualityCheckPanel key={`${project.id}:${qualityCheck.version ?? qualityCheck.status}`} qualityCheck={qualityCheck} initialOpen={qualityCheck.status === "fail"} onSeekHint={staleReport ? undefined : seekReviewHint} onDiscussHint={discussReviewHint} />}
          {loaded !== undefined && currentAsset === undefined && <p className="oh-video-notice" role="status">当前视频已从项目移除，已打开的画面保留；可以选择其他视频继续核对。</p>}
          {nextUpdateAsset !== undefined && <div className="oh-video-version-notice" role="status"><div><strong>新版本已准备好</strong><span>当前视频保留，准备好后再载入。</span></div><button type="button" onClick={() => { load(nextUpdateAsset); }}>载入新版本</button></div>}
        </div>
        {loaded !== undefined && showScript && <div className="oh-video-script-backdrop" aria-hidden="true" onClick={() => { setShowScript(false); }} />}
        {loaded !== undefined && <aside className="oh-video-script-panel" aria-label="分段解说稿"><header><h3>解说稿 <small>{loadedSegments.length > 0 ? `${String(loadedSegments.length)} 段` : ""}</small></h3><button type="button" aria-label="收起解说稿" onClick={() => { setShowScript(false); setScriptCollapsed(true); }}><CloseIcon /></button></header><div ref={scriptList} className="oh-video-segment-list" onWheel={() => { scriptScrolledAt.current = performance.now(); }} onTouchMove={() => { scriptScrolledAt.current = performance.now(); }}>{loadedSegments.length > 0 ? loadedSegments.map(renderSegment) : <div className="oh-video-script-empty"><button type="button" onClick={() => { props.onContinueInChat(`我想讨论《${project.title}》的解说方向，请先梳理主线和原声。`); }}>聊聊解说方向</button></div>}</div></aside>}
      </div>
    </section>
    <section role="tabpanel" id={`${props.tabsId}-docs-panel`} aria-labelledby={`${props.tabsId}-docs-tab`} hidden={effectiveTab !== "docs"}>{!props.hidden && effectiveTab === "docs" && <VideoDocuments project={project} editRow={editRow} editor={props.editor} onChat={props.onContinueInChat} fileReadError={props.fileReadError} onRetryRead={props.onRetryRead} resolveImageSrc={props.resolveImageSrc} justSaved={props.justSaved} />}<div className="oh-video-document-export">{subtitleArtifact !== undefined && <button type="button" disabled={exporting} onClick={() => { void downloadSubtitles(); }}>{exporting ? "正在导出…" : "导出项目字幕"}</button>}</div></section>
    {props.detailsOpen && <VideoDetails key={project.id} sessionId={sessionId} project={project} fileReadError={detailsFileReadError} fileReadErrorPath={props.editor.selected} onRetryRead={props.onRetryRead} onSeekHint={staleReport ? undefined : seekReviewHint} onDiscussHint={discussReviewHint} onClose={props.onCloseDetails} />}
  </div>;
}
