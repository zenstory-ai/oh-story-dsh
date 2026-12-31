import { useCallback, useEffect, useMemo, useRef, useState } from "react";
// Type-only: erased from the browser bundle, but a modality added to the host registry
// without a label below becomes a type error instead of an unlabelled chip.
import type { DramaAdapterStatus } from "../drama-adapters.js";
import {
  deduplicateEpisodeAssets,
  parseCutList,
  parseEpisodeAspect,
  parseEpisodeTitle,
  parseScreenplayScenes,
  productionCompleteness,
  targetDisplayName,
  type DramaDocumentTarget,
  type DramaEpisodeProduction,
  type DramaMusicPrompt,
  type DramaProductionSection,
  type DramaShot,
  type EpisodeAssetEntry
} from "./drama-production.js";
import type { MediaSettingState } from "../media-credentials.js";
import type { MediaRun } from "./background-work.js";
import { ConfirmButton } from "./confirm-button.js";
import { generationServiceMissing, ServiceNote, type OrderNoteFor } from "./drama-service-note.js";
import { documentTitle } from "./file-tree.js";
import { DRAMA_MEDIA_SERVICES, readyServices } from "./media-service-catalog.js";
import { MediaServiceList, MediaServicesHelp } from "./media-services.js";
import { useMediaSettingsRefresh } from "./media-setting-editor.js";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, ClapperIcon, CloseIcon } from "./workbench-icons.js";
import { endpoint, handleTabKey, onEscape } from "./workbench-ui.js";

export { targetDisplayName };
import type { CanvasViewport } from "./canvas-viewport.js";
import { isAudioMediaVersion, ProductionCanvas, type DramaMediaVersion } from "./production-canvas.js";
import { agreedToRepeat, OrderQuestion, type OrderAnswers } from "./order-question.js";
import { checkOrder, generatingRun, namesJob, orderQuestion, type UnseenJob } from "./production-media-runs.js";
import { documentsRead, GENERATION_SERVICE_NAME, nativeBatchPrompt, nativeCompositionPrompt, nativeMusicProductionPrompt, nativeProductionPrompt, nativeVisualImagePromptRequest } from "./production-prompts.js";
import { activeProductionJobId, cancelJob, compositionInFlight, createPendingJob, jobUnfinished, mediaBelongsToEpisode, PRODUCTION_STATUS_LABELS, queuedItemForJob, reconcileProductionJobs, reconcileSequence, referencesForTarget, reorderSequence, sequenceIssues, sequenceSourceEligible, selectedVersionForTarget, type CanvasPoint, type ProductionJob, type ProductionMediaVersion, type ProductionQueueEntry, type ProductionSequenceItem, withdrawUnconfirmed } from "./production-runtime.js";
import { useStableCallback } from "./use-stable-callback.js";

export type { DramaMediaVersion };

export interface DramaAdapterOptionalEnvStatus {
  readonly name: string;
  readonly label: string;
  readonly configured: boolean;
  readonly note: string;
}

export type DramaAdapterPreflightStatus = DramaAdapterStatus & {
  readonly optionalEnv?: readonly DramaAdapterOptionalEnvStatus[] | undefined;
};

/** Mirror of the host `/api/oh-story/drama-preflight` summary: presence only, never values. */
export interface DramaPreflight {
  readonly writable: boolean;
  readonly readOnly?: readonly string[];
  readonly settings: Readonly<Record<string, MediaSettingState>>;
  readonly python: { readonly ok: boolean; readonly version?: string; readonly minimum: string };
  readonly adapterConfig: { readonly path: string; readonly generated: boolean; readonly ok: boolean };
  readonly adapters: readonly DramaAdapterPreflightStatus[];
}

interface Props {
  readonly sessionId: string;
  readonly production: DramaEpisodeProduction;
  readonly documents?: Readonly<Record<string, string>> | undefined;
  readonly updatingPaths?: readonly string[] | undefined;
  /** The text of each document, by path, whose changes are not on disk. The views show it; the Agent cannot. */
  readonly unsaved?: Readonly<Record<string, string>> | undefined;
  /** Saves one document; the text that is on disk by then, or undefined when it did not get there. */
  readonly onSaveDocument?: ((path: string) => Promise<string | undefined>) | undefined;
  readonly cutListError?: string | undefined;
  readonly documentError?: string | undefined;
  readonly sessionRunning: boolean;
  readonly queue: readonly ProductionQueueEntry[];
  readonly section: DramaProductionSection;
  readonly selectedId: string | undefined;
  readonly jobs: readonly ProductionJob[];
  readonly versions: readonly DramaMediaVersion[];
  readonly libraryVersions: readonly DramaMediaVersion[];
  readonly selections: Readonly<Record<string, string>>;
  readonly manualReferences: Readonly<Record<string, readonly string[]>>;
  readonly sequence: readonly ProductionSequenceItem[];
  readonly canvas: Readonly<Record<string, CanvasPoint>>;
  readonly viewport: CanvasViewport | undefined;
  readonly onSectionChange: (section: DramaProductionSection) => void;
  readonly onSelect: (id: string | undefined) => void;
  readonly onNavigate: (target: DramaDocumentTarget) => void;
  readonly onJobsChange: (jobs: ProductionJob[]) => void;
  readonly onSelectionsChange: (selections: Record<string, string>) => void;
  readonly onManualReferencesChange: (references: Record<string, string[]>) => void;
  readonly onOpenMedia: (path: string) => void;
  readonly onSequenceChange: (sequence: ProductionSequenceItem[]) => void;
  readonly onCanvasChange: (canvas: Record<string, CanvasPoint>) => void;
  readonly onViewportChange: (viewport: CanvasViewport) => void;
  readonly onContinueInChat?: ((targetId?: string, prompt?: string) => void) | undefined;
  readonly onDispatchPrompt: (prompt: string) => Promise<void>;
  /** Shows the end of the conversation, where the Agent waits for a reply. */
  readonly onOpenChat?: (() => void) | undefined;
  readonly onCancelTurn: () => Promise<void>;
  /** This Session's media runs, live and ended. */
  readonly mediaRuns?: readonly MediaRun[] | undefined;
  /** Stop one live media run; false when it had already ended. */
  readonly onStopMediaRun?: ((jobId: string) => Promise<boolean>) | undefined;
  readonly onRemoveQueued: (itemId: string) => Promise<void>;
  readonly onRefresh: () => void;
}

const SECTION_LABELS: Readonly<Record<DramaProductionSection, string>> = {
  overview: "概况",
  assets: "设定",
  shots: "分镜",
  sequence: "成片",
  canvas: "画布",
  tasks: "生成任务"
};
const PRIMARY_SECTIONS: readonly DramaProductionSection[] = ["overview", "assets", "shots", "sequence", "canvas"];
const ASSET_KIND_LABEL = { character: "人物", scene: "场景", prop: "道具", state: "状态", unknown: "设定" } as const;
const JOB_KIND_LABEL = { image: "图片", video: "视频", composition: "成片" } as const;
/** Where `short-drama-edit` renders the assembled cut, relative to the episode directory. */
const ASSEMBLED_CUT_PATH = "制作成果/成片/成片.mp4";
const NO_MEDIA_RUNS: readonly MediaRun[] = [];
/** How long a button stays locked once its message is sent: a quick send is over before a double click is. */
const DOUBLE_CLICK_MS = 1000;
/** Where an order was placed. */
interface Placed {
  readonly section: DramaProductionSection;
  /** The pressed button, which gets the focus back. */
  readonly trigger: Element | null;
  /** The card it stands on, when several cards order the same. */
  readonly card?: string | undefined;
}
/** What a batch must not order again. */
interface BatchLimits {
  /** What other buttons were ordering when the batch was pressed. */
  readonly leftOut: readonly string[];
  /** The jobs that were over by then, so that they say nothing about those orders. */
  readonly over: readonly string[];
}
/** One generation, a batch or a piece of music. */
type GenerationOrder = Placed & (
  | { readonly kind: "image" | "video"; readonly target: { readonly id: string; readonly prompt: string } }
  | { readonly kind: "image" | "video" } & BatchLimits
  | { readonly kind: "music"; readonly music: DramaMusicPrompt });
interface VisualToDescribe { readonly id: string; readonly title: string; readonly path?: string | undefined }
/** What a button sends to Chat. The last two generate nothing, so they need no service. */
type Order = GenerationOrder | Placed & (
  | { readonly kind: "prompt"; readonly visual: VisualToDescribe }
  | { readonly kind: "composition" });
/** What an order waits for: the creator's leave to repeat earlier jobs, or to save the documents it is read from. */
type OrderDoubt =
  /** `subject` names the shot, or counts those of a batch. */
  | { readonly subject: string; readonly unseen: readonly UnseenJob[] }
  | { readonly unsaved: readonly string[] };
type AskedOrder = OrderDoubt & {
  readonly episode: string;
  readonly order: Order;
  /** What the creator has already answered about it. */
  readonly answers: OrderAnswers;
};
/** What follows once the Agent has prepared an order. */
const whatNext = (kind: keyof typeof GENERATION_SERVICE_NAME, missingService: boolean): string => missingService
  ? `还没连接${GENERATION_SERVICE_NAME[kind]}生成服务，这次只准备参数，不会生成。`
  : "在对话里看过参数和费用，确认后才会开始生成。";
const INTERACTIVE_CARD_DESCENDANTS = "button, a, input, select, textarea, summary, video, audio";

function isVisualMediaVersion(version: DramaMediaVersion): version is ProductionMediaVersion {
  return !isAudioMediaVersion(version) && (version.kind === "image" || version.kind === "video");
}

function effectiveMediaKind(version: DramaMediaVersion): "image" | "video" | "audio" {
  if (isAudioMediaVersion(version)) return "audio";
  return version.kind === "image" ? "image" : "video";
}

function deduplicateVersions<T extends { readonly id: string }>(versions: readonly T[]): T[] {
  const seen = new Set<string>();
  return versions.filter((version) => {
    if (seen.has(version.id)) return false;
    seen.add(version.id);
    return true;
  });
}

function versionsForAssetEntry(entry: EpisodeAssetEntry, versions: readonly DramaMediaVersion[]): DramaMediaVersion[] {
  const ids = new Set<string>([entry.asset.id]);
  if (entry.kind === "prompt" && entry.visual !== undefined) ids.add(entry.visual.id);
  return deduplicateVersions(versions.filter((version) => ids.has(version.targetId)));
}

export function versionsForShot(shot: DramaShot, versions: readonly DramaMediaVersion[]): DramaMediaVersion[] {
  return deduplicateVersions(versions.filter((version) => (
    version.targetId === shot.id
    || (shot.group !== undefined && version.targetId === shot.group.id)
    || (shot.motion !== undefined && version.targetId === shot.motion.id)
  )));
}

function selectShotVersion(
  shot: DramaShot,
  versions: readonly DramaMediaVersion[],
  selections: Readonly<Record<string, string>>,
  kind: "image" | "video"
): ProductionMediaVersion | undefined {
  const candidates = versionsForShot(shot, versions).filter((version): version is ProductionMediaVersion => isVisualMediaVersion(version) && version.kind === kind);
  const explicit = selections[shot.id]
    ?? (shot.group === undefined ? undefined : selections[shot.group.id])
    ?? (shot.motion === undefined ? undefined : selections[shot.motion.id]);
  return candidates.find((version) => version.id === explicit) ?? candidates.at(-1);
}

function isSharedGroupVideo(shot: DramaShot, version: ProductionMediaVersion | undefined): boolean {
  if (version === undefined || version.kind !== "video") return false;
  if (version.targetId.startsWith("GROUP-")) return true;
  return shot.group !== undefined && version.path?.toLocaleUpperCase().includes(shot.group.id) === true;
}

/**
 * Pick the main preview for a shot card so it always stays in sync with VersionStrip:
 * explicit shot selections win; otherwise a shared multi-shot GROUP-* video yields to the
 * shot's own keyframe image so sibling shots stay visually distinct at a glance.
 */
function selectShotCardPreview(
  shot: DramaShot,
  versions: readonly DramaMediaVersion[],
  selections: Readonly<Record<string, string>>,
  selectedImage: ProductionMediaVersion | undefined,
  selectedVideo: ProductionMediaVersion | undefined
): ProductionMediaVersion | undefined {
  const explicitId = selections[shot.id];
  if (explicitId !== undefined) {
    const explicit = versions.find((version): version is ProductionMediaVersion => isVisualMediaVersion(version) && version.id === explicitId);
    if (explicit !== undefined) return explicit;
  }
  if (isSharedGroupVideo(shot, selectedVideo) && selectedImage !== undefined) {
    return selectedImage;
  }
  return selectedVideo ?? selectedImage;
}

export function cleanAssetDescription(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const lines = raw.split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !/^[-*•]\s*(?:\*\*|__)?(?:ID|资产\s*ID)(?:\*\*|__)?\s*[：:]/iu.test(line));
  const first = lines[0];
  if (first === undefined) return undefined;
  const cleaned = first
    .replace(/^\s*(?:[-*•]+|\d+\.)\s+/u, "")
    .replace(/\*\*([^*]+)\*\*/gu, "$1")
    .replace(/__([^_]+)__/gu, "$1")
    .replace(/^(?:外观特征|外观|视觉特征|核心特征|特征|描述|说明|用途)[：:]\s*/u, "")
    .trim();
  return cleaned === "" ? undefined : cleaned;
}

export function formatAudioTrackLabel(raw: string): string {
  const trimmed = raw.trim();
  const unwrapped = trimmed.replace(/^保留原声\s*[（(](.+)[）)]$/u, "$1").trim();
  return unwrapped === "" ? trimmed : unwrapped;
}

function mediaLibraryDisplayName(production: DramaEpisodeProduction, version: DramaMediaVersion): string {
  const resolved = targetDisplayName(production, version.targetId);
  if (resolved !== version.targetId) return resolved;
  const fileName = version.path?.split("/").at(-1)?.trim();
  return fileName !== undefined && fileName !== "" ? fileName : version.targetId;
}

/** Expand GROUP-* and MOTION-* video versions onto their member shots so sequence reconciliation and composition recognise multi-shot outputs. */
function expandVisualVersionsForShots(
  production: DramaEpisodeProduction,
  versions: readonly DramaMediaVersion[]
): ProductionMediaVersion[] {
  const visuals = versions.filter(isVisualMediaVersion);
  const groupMembers = new Map<string, readonly string[]>(
    production.groups.map((group) => [group.id, group.memberShotIds] as const)
  );
  const motionShots = new Map<string, string>(
    production.motions.flatMap((motion) => motion.shotId === undefined ? [] : [[motion.id, motion.shotId] as const])
  );
  const seen = new Set(visuals.map((version) => `${version.id}::${version.targetId}`));
  const expanded: ProductionMediaVersion[] = [...visuals];
  for (const version of visuals) {
    if (version.kind !== "video") continue;
    const motionShot = motionShots.get(version.targetId);
    if (motionShot !== undefined) {
      const key = `${version.id}::${motionShot}`;
      if (!seen.has(key)) {
        seen.add(key);
        expanded.push({ ...version, targetId: motionShot });
      }
    }
    const members = groupMembers.get(version.targetId);
    if (members === undefined) continue;
    for (const shotId of members) {
      const key = `${version.id}::${shotId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      expanded.push({ ...version, targetId: shotId });
    }
  }
  return expanded;
}

export function findAssembledCut(
  versions: readonly DramaMediaVersion[],
  libraryVersions: readonly DramaMediaVersion[] | undefined,
  episodeDirectory: string | undefined
): DramaMediaVersion | undefined {
  if (episodeDirectory === undefined) return undefined;
  const exactPath = `${episodeDirectory}/${ASSEMBLED_CUT_PATH}`;
  const editDirPrefix = `${episodeDirectory}/制作成果/成片/`;
  const all = [...(libraryVersions ?? []), ...versions].filter((version) => !isAudioMediaVersion(version) && version.kind === "video");
  const exact = all.findLast((version) => version.path === exactPath);
  if (exact !== undefined) return exact;
  return all.findLast((version) => {
    if (version.path === undefined || !mediaBelongsToEpisode(version.path, episodeDirectory)) return false;
    if (version.path.startsWith(editDirPrefix)) {
      const remainder = version.path.slice(editDirPrefix.length);
      return !remainder.includes("/") && /\.mp4$/iu.test(remainder);
    }
    return /(?:^|\/)成片-[^/]+\.mp4$/iu.test(version.path);
  });
}

export function compositionSources(
  production: DramaEpisodeProduction,
  sequence: readonly ProductionSequenceItem[],
  versions: readonly DramaMediaVersion[]
) {
  const visualVersions = versions.filter(isVisualMediaVersion);
  const versionById = new Map(visualVersions.map((version) => [version.id, version]));
  const shotById = new Map(production.shots.map((shot) => [shot.id, shot]));
  return sequence.flatMap((item) => {
    const version = item.versionId === undefined ? undefined : versionById.get(item.versionId);
    const path = version?.path;
    if (version === undefined || path === undefined) return [];
    const shot = shotById.get(item.shotId);
    const sourceId = version.kind === "video"
      ? version.targetId.startsWith("GROUP-")
        ? version.targetId
        : shot?.group !== undefined && version.path?.toLocaleUpperCase().includes(shot.group.id) === true
          ? shot.group.id
          : shot?.motion?.id ?? item.shotId
      : version.targetId.startsWith("IMG-") ? version.targetId : item.shotId;
    return [{ shotId: item.shotId, sourceId, kind: version.kind, path, durationSeconds: shot?.durationSeconds }];
  });
}

export interface DramaPipelineStep {
  readonly id: "screenplay" | "assets" | "keyframes" | "videos" | "cut";
  readonly label: string;
  readonly done: boolean;
  readonly ready?: number | undefined;
  readonly total?: number | undefined;
  readonly screenplayPath?: string | undefined;
  readonly section?: DramaProductionSection | undefined;
}

/** Glanceable non-blocking episode progress steps computed from real documents and outputs. */
export function dramaPipelineProgress(
  production: DramaEpisodeProduction,
  documents: Readonly<Record<string, string>> | undefined,
  versions: readonly DramaMediaVersion[],
  libraryVersions: readonly DramaMediaVersion[] | undefined
): readonly DramaPipelineStep[] {
  const screenplayPath = production.documentPaths.find((path) => path.endsWith("/剧本.md"))
    ?? production.documentPaths.find((path) => /\/screenplay\.md$/iu.test(path))
    ?? `${production.episodeDirectory}/剧本.md`;
  const screenplayText = documents?.[screenplayPath]?.trim();
  const hasScreenplay = (screenplayText !== undefined && screenplayText !== "")
    || production.documentPaths.includes(screenplayPath);

  const allAssets = deduplicateEpisodeAssets(production);
  const totalAssets = allAssets.length;
  const readyAssets = allAssets.filter((entry) =>
    versionsForAssetEntry(entry, versions).some(isVisualMediaVersion)
  ).length;

  const totalShots = production.shots.length;
  const readyKeyframes = production.shots.filter((shot) =>
    versionsForShot(shot, versions).some((version) => isVisualMediaVersion(version) && version.kind === "image")
  ).length;
  const readyVideos = production.shots.filter((shot) =>
    versionsForShot(shot, versions).some((version) => isVisualMediaVersion(version) && version.kind === "video")
  ).length;

  const assembledCut = findAssembledCut(versions, libraryVersions, production.episodeDirectory);

  return [
    { id: "screenplay", label: "剧本", done: hasScreenplay, screenplayPath },
    {
      id: "assets",
      label: totalAssets > 0 ? `设定 ${String(readyAssets)}/${String(totalAssets)}` : "设定",
      done: totalAssets > 0 && readyAssets === totalAssets,
      ready: readyAssets,
      total: totalAssets,
      section: "assets"
    },
    {
      id: "keyframes",
      label: totalShots > 0 ? `关键帧 ${String(readyKeyframes)}/${String(totalShots)}` : "关键帧",
      done: totalShots > 0 && readyKeyframes === totalShots,
      ready: readyKeyframes,
      total: totalShots,
      section: "shots"
    },
    {
      id: "videos",
      label: totalShots > 0 ? `视频 ${String(readyVideos)}/${String(totalShots)}` : "视频",
      done: totalShots > 0 && readyVideos === totalShots,
      ready: readyVideos,
      total: totalShots,
      section: "shots"
    },
    { id: "cut", label: "成片", done: assembledCut !== undefined, section: "sequence" }
  ];
}

export function productionCanvasAvailable(production: DramaEpisodeProduction, documents: Readonly<Record<string, string>> | undefined): boolean {
  const screenplay = documents?.[`${production.episodeDirectory}/剧本.md`]?.trim();
  return production.shots.length + production.assets.length + production.visualAssets.length > 0 || (screenplay !== undefined && screenplay !== "");
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  return `${String(Math.floor(safe / 60))}:${String(safe % 60).padStart(2, "0")}`;
}

function formatDurationShort(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds >= 60) return formatClock(seconds);
  const rounded = Number(seconds.toFixed(1));
  return `${String(rounded)} 秒`;
}

function sampleEvenly<T>(items: readonly T[], maxCount: number): readonly T[] {
  if (items.length <= maxCount) return items;
  if (maxCount <= 1) return items.slice(0, maxCount);
  const result: T[] = [];
  for (let index = 0; index < maxCount; index += 1) {
    const picked = items[Math.round((index * (items.length - 1)) / (maxCount - 1))];
    if (picked !== undefined) result.push(picked);
  }
  return result;
}

export interface SequenceTimelineCut {
  readonly id: string;
  readonly index: number;
  readonly label: string;
  readonly title: string;
  readonly startSeconds: number;
  readonly durationSeconds: number;
  readonly sourceId?: string | undefined;
  readonly shotIds: readonly string[];
  readonly sound?: string | undefined;
}

export interface SequenceTimelineSubtitle {
  readonly id: string;
  readonly cutIndex: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly text: string;
}

export interface SequenceTimelineAudio {
  readonly id: string;
  readonly kind: "sfx" | "voice" | "bgm" | "sound";
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly label: string;
}

export interface SequenceTimelineModel {
  readonly source: "cutlist" | "sequence";
  readonly totalSeconds: number;
  readonly cuts: readonly SequenceTimelineCut[];
  readonly subtitles: readonly SequenceTimelineSubtitle[];
  readonly audioCues: readonly SequenceTimelineAudio[];
}

export function buildSequenceTimeline(
  production: DramaEpisodeProduction | undefined,
  sequence: readonly ProductionSequenceItem[],
  documents: Readonly<Record<string, string>> | undefined,
  episodeDirectory?: string
): SequenceTimelineModel {
  const resolvedEpisode = episodeDirectory ?? production?.episodeDirectory;
  const cutListPath = resolvedEpisode === undefined ? undefined : `${resolvedEpisode}/剪辑单.md`;
  const cutListContent = cutListPath === undefined ? undefined : documents?.[cutListPath];
  const cutList = cutListPath !== undefined && cutListContent !== undefined
    ? parseCutList(cutListPath, cutListContent)
    : undefined;

  const groupMembers = new Map<string, readonly string[]>(
    (production?.groups ?? []).map((group) => [group.id, group.memberShotIds] as const)
  );
  const motionShots = new Map<string, string>(
    (production?.motions ?? []).flatMap((motion) => motion.shotId === undefined ? [] : [[motion.id, motion.shotId] as const])
  );

  if (cutList !== undefined && cutList.cuts.length > 0) {
    const cuts: SequenceTimelineCut[] = cutList.cuts.map((cut) => {
      let shotIds: readonly string[] = [];
      if (cut.sourceId !== undefined) {
        if (cut.sourceId.startsWith("GROUP-")) shotIds = groupMembers.get(cut.sourceId) ?? [];
        else if (cut.sourceId.startsWith("MOTION-")) {
          const shotId = motionShots.get(cut.sourceId);
          shotIds = shotId === undefined ? [] : [shotId];
        } else if (cut.sourceId.startsWith("SHOT-")) {
          shotIds = [cut.sourceId];
        }
      }
      return {
        id: cut.id,
        index: cut.index,
        label: cut.label,
        title: cut.title,
        startSeconds: cut.startSeconds,
        durationSeconds: cut.durationSeconds,
        sourceId: cut.sourceId,
        shotIds,
        sound: cut.sound
      };
    });
    const subtitles: SequenceTimelineSubtitle[] = cutList.cuts.flatMap((cut, cutIdx) =>
      cut.subtitles.map((sub, subIdx) => ({
        id: `${cut.id}-sub-${String(subIdx)}`,
        cutIndex: cutIdx,
        startSeconds: sub.startSeconds,
        endSeconds: sub.endSeconds,
        text: sub.text
      }))
    );
    const audioCues: SequenceTimelineAudio[] = [];
    for (const cut of cutList.cuts) {
      if (cut.sound !== undefined && cut.sound !== "" && !/^(?:无|静音)$/u.test(cut.sound)) {
        audioCues.push({
          id: `${cut.id}-sound`,
          kind: "sound",
          startSeconds: cut.startSeconds,
          endSeconds: cut.startSeconds + cut.durationSeconds,
          label: formatAudioTrackLabel(cut.sound)
        });
      }
      for (const [cueIdx, cue] of cut.audioCues.entries()) {
        audioCues.push({
          id: `${cut.id}-cue-${String(cueIdx)}`,
          kind: cue.kind,
          startSeconds: cue.startSeconds,
          endSeconds: cue.endSeconds ?? Math.min(cutList.totalSeconds, cue.startSeconds + 1.5),
          label: cue.label
        });
      }
    }
    for (const item of production?.music ?? []) {
      audioCues.push({
        id: `music-${item.id}`,
        kind: "bgm",
        startSeconds: 0,
        endSeconds: cutList.totalSeconds,
        label: item.title
      });
    }
    return {
      source: "cutlist",
      totalSeconds: cutList.totalSeconds,
      cuts,
      subtitles,
      audioCues
    };
  }

  const shotById = new Map((production?.shots ?? []).map((shot) => [shot.id, shot] as const));
  let cursor = 0;
  const cuts: SequenceTimelineCut[] = sequence.map((item, idx) => {
    const shot = shotById.get(item.shotId);
    const durationSeconds = shot?.durationSeconds ?? 4;
    const cut: SequenceTimelineCut = {
      id: item.shotId,
      index: idx + 1,
      label: String(idx + 1).padStart(2, "0"),
      title: targetDisplayName(production, item.shotId),
      startSeconds: cursor,
      durationSeconds,
      sourceId: item.shotId,
      shotIds: [item.shotId]
    };
    cursor += durationSeconds;
    return cut;
  });

  const cutByShot = new Map(cuts.map((cut) => [cut.id, cut] as const));
  const audioCues: SequenceTimelineAudio[] = (production?.music ?? []).map((item) => {
    const mentionedShots = (item.range?.match(/SHOT-[A-Z0-9-]+/giu) ?? []).map((id) => id.toLocaleUpperCase());
    const matchedCuts = mentionedShots
      .map((id) => cutByShot.get(id))
      .filter((cut): cut is SequenceTimelineCut => cut !== undefined);
    const startSeconds = matchedCuts.length > 0
      ? Math.min(...matchedCuts.map((cut) => cut.startSeconds))
      : 0;
    const endSeconds = matchedCuts.length > 0
      ? Math.max(...matchedCuts.map((cut) => cut.startSeconds + cut.durationSeconds))
      : cursor;
    return {
      id: `music-${item.id}`,
      kind: "bgm",
      startSeconds,
      endSeconds: Math.max(endSeconds, startSeconds + 1),
      label: item.title
    };
  });

  return {
    source: "sequence",
    totalSeconds: cursor,
    cuts,
    subtitles: [],
    audioCues
  };
}

function missingModelEnvVars(adapter: DramaAdapterPreflightStatus): readonly DramaAdapterOptionalEnvStatus[] {
  return (adapter.optionalEnv ?? []).filter((item) => !item.configured && /MODEL/u.test(item.name));
}

/**
 * DeepSeek writes the prompts; the pictures, videos, speech and music come from
 * provider APIs that the produce Skill calls. Nothing in the conversation says so,
 * and the keys live in the host environment, so the 生产 view states it up front —
 * as one compact status pill per concern, with the detail one click away.
 */
export function ProductionStatus({ sessionId, diagnostics, updatingPaths, onNavigate, onSectionChange, pipeline, initialPreflight, initialOpen = false, inline = false, hasGeneratedMedia = false, openRequest = 0 }: {
  readonly sessionId: string;
  readonly diagnostics: DramaEpisodeProduction["diagnostics"];
  readonly updatingPaths?: readonly string[] | undefined;
  readonly onNavigate: (target: DramaDocumentTarget) => void;
  readonly onSectionChange?: ((section: DramaProductionSection) => void) | undefined;
  readonly pipeline?: readonly DramaPipelineStep[] | undefined;
  readonly initialPreflight?: DramaPreflight | "failed" | undefined;
  readonly initialOpen?: boolean | undefined;
  readonly inline?: boolean | undefined;
  readonly hasGeneratedMedia?: boolean | undefined;
  /** Counts the requests to open the panel from elsewhere, such as 去连接 beside a generate button. */
  readonly openRequest?: number | undefined;
}) {
  const [preflight, setPreflight] = useState<DramaPreflight | "failed" | undefined>(initialPreflight);
  const [attempt, setAttempt] = useState(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refresh = useCallback(() => { setAttempt((value) => value + 1); }, []);
  useMediaSettingsRefresh(refresh, typeof preflight === "object" ? preflight.settings : undefined);
  const [open, setOpen] = useState(initialOpen);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const statusRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => { clearTimeout(copyTimerRef.current); }, []);

  useEffect(() => {
    if (openRequest === 0) return;
    refresh();
    setOpen(true);
    triggerRef.current?.focus();
  }, [openRequest, refresh]);

  // The summary is host-wide (the route ignores sessionId); the id only keeps
  // the URL shape shared with every other workbench endpoint.
  useEffect(() => {
    if (initialPreflight !== undefined && attempt === 0) return;
    const controller = new AbortController();
    void fetch(endpoint("drama-preflight", sessionId), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
        const summary = await response.json() as DramaPreflight;
        if (!controller.signal.aborted) {
          setPreflight(summary);
          setRefreshFailed(false);
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setPreflight((current) => current ?? "failed");
        setRefreshFailed(true);
      });
    return () => { controller.abort(); };
  }, [attempt, initialPreflight, sessionId]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const onPointerDown = (event: PointerEvent) => {
      if (statusRef.current !== null && event.target instanceof Node && !statusRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const stopEscape = onEscape(() => statusRef.current, () => {
      setOpen(false);
      triggerRef.current?.focus();
    });
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      stopEscape();
    };
  }, [open]);

  const copyAdapterPath = (path: string) => {
    clearTimeout(copyTimerRef.current);
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (clipboard === undefined) {
      setCopyState("failed");
      copyTimerRef.current = setTimeout(() => { setCopyState("idle"); }, 2000);
      return;
    }
    void clipboard.writeText(path)
      .then(() => {
        setCopyState("copied");
        copyTimerRef.current = setTimeout(() => { setCopyState("idle"); }, 1500);
      })
      .catch(() => {
        setCopyState("failed");
        copyTimerRef.current = setTimeout(() => { setCopyState("idle"); }, 2000);
      });
  };

  const configured = typeof preflight === "object" ? readyServices(DRAMA_MEDIA_SERVICES, preflight.settings) : 0;
  const anyConfigured = typeof preflight === "object" ? preflight.adapters.some((adapter) => adapter.configured) : false;
  const total = DRAMA_MEDIA_SERVICES.length;
  const environmentTone = typeof preflight !== "object"
    ? "neutral"
    : !preflight.python.ok || !preflight.adapterConfig.ok
      ? "error"
      : configured === total ? "ready" : anyConfigured ? "partial" : hasGeneratedMedia ? "neutral" : "idle";
  const protocolErrors = diagnostics.filter((item) => item.severity === "error").length;
  const adapterFile = typeof preflight === "object" ? preflight.adapterConfig.path.split(/[\\/]/u).at(-1) : undefined;
  const detailTone = protocolErrors > 0 ? "error" : !hasGeneratedMedia && diagnostics.length > 0 ? "warning" : environmentTone;
  const detailSummary = preflight === "failed" ? "检查失败"
    : protocolErrors > 0 ? `${String(protocolErrors)} 项需要处理`
      : !hasGeneratedMedia && diagnostics.length > 0 ? `${String(diagnostics.length)} 项提醒`
        : typeof preflight !== "object" ? undefined
          : !preflight.python.ok || !preflight.adapterConfig.ok ? "需要配置"
            : configured === total ? "制作就绪"
              : anyConfigured ? "部分能力可用" : hasGeneratedMedia ? undefined : "未连接生成服务";
  const devAdapterHints = typeof preflight === "object"
    ? preflight.adapters.flatMap((adapter) => {
      const hints: string[] = [];
      if (!adapter.configured && adapter.missing.length > 0) {
        hints.push(`${adapter.label}：缺少 ${adapter.missing.join("、")}`);
      }
      const missingModels = missingModelEnvVars(adapter);
      if (adapter.configured && missingModels.length > 0) {
        hints.push(`${adapter.label}：需指定模型或设置 ${missingModels.map((item) => item.name).join("、")}`);
      }
      if (adapter.configured && adapter.hostOnly.length > 0) {
        hints.push(`${adapter.label}：本机已配置 · Agent 的 shell 看不到 ${adapter.hostOnly.join("、")}，生成时由 oh_story_media_run 传入`);
      }
      for (const opt of adapter.optionalEnv ?? []) {
        if (opt.note.includes("parameters.model")) hints.push(`${adapter.label}（${opt.name}）：${opt.note}`);
      }
      return hints;
    })
    : [];
  return <div ref={statusRef} className="oh-story-production-status" data-inline={inline || undefined}>
    <div className="oh-story-status-pills">
      <button ref={triggerRef} type="button" className="oh-story-status-pill" data-tone={detailTone} aria-expanded={open} aria-controls="oh-story-production-details" onClick={() => { if (!open) refresh(); setOpen(!open); }}>
        <i aria-hidden="true" />制作详情{detailSummary !== undefined && <em>{detailSummary}</em>}<b aria-hidden="true" />
      </button>
      {pipeline !== undefined && pipeline.length > 0 && <div className="oh-story-pipeline-strip" role="group" aria-label="本集制作进度">
        {pipeline.map((step) => <button
          key={step.id}
          type="button"
          className="oh-story-pipeline-pill"
          data-step={step.id}
          disabled={step.screenplayPath !== undefined && updatingPaths?.includes(step.screenplayPath)}
          data-done={step.done || undefined}
          onClick={() => {
            if (step.screenplayPath !== undefined) {
              onNavigate({ path: step.screenplayPath, offset: 0, id: step.screenplayPath });
            } else if (step.section !== undefined) {
              onSectionChange?.(step.section);
            }
          }}
        >{step.label}</button>)}
      </div>}
    </div>
    {open && <div id="oh-story-production-details" className="oh-story-production-details" role="region" aria-label="制作详情面板">
      <header className="oh-story-details-head">
        <div>
          <strong>制作详情</strong>
          <span>{typeof preflight === "object" ? `媒体配置 ${String(configured)}/${String(total)}` : "媒体配置与诊断"}</span>
        </div>
        <button type="button" className="oh-story-details-close" aria-label="关闭制作详情" onClick={() => { setOpen(false); triggerRef.current?.focus(); }}><CloseIcon /></button>
      </header>
      <div className="oh-story-details-body">
        {preflight === "failed" && <section className="oh-story-status-panel" aria-label="制作环境检查失败"><p>暂时无法检查制作能力。你仍可整理分镜和素材，生成前请重新检查。</p><button type="button" onClick={() => { setPreflight(undefined); setAttempt((value) => value + 1); }}>重新检查</button></section>}
        {typeof preflight === "object" && <section className="oh-story-status-panel" id="oh-story-production-environment" aria-label="媒体生成环境详情">
          {refreshFailed && <button type="button" onClick={refresh}>媒体配置状态刷新失败 · 重试</button>}
          <p className="oh-story-details-intro">{hasGeneratedMedia ? "本集已有生成的画面或视频素材。如需重新生成或更换服务，可编辑下方对应的服务。" : "用到哪种就填哪种，填好后可以在分镜、设定和画布里直接发起生成。"}</p>
          <MediaServiceList label="短剧的媒体服务" services={DRAMA_MEDIA_SERVICES} preflight={preflight} />
          <MediaServicesHelp services={DRAMA_MEDIA_SERVICES} writable={preflight.writable} />
          <details className="oh-story-dev-diagnostics">
            <summary>环境与开发诊断</summary>
            <div className="oh-story-dev-diagnostics-body">
              <ul className="oh-story-provider-list">
                <li data-ready={preflight.python.ok || undefined} data-error={!preflight.python.ok || undefined}><i aria-hidden="true" /><span>运行</span><strong>Python</strong><small>{preflight.python.ok ? preflight.python.version : `${preflight.python.version ?? "未找到"} · 短剧脚本需要 ${preflight.python.minimum}+`}</small></li>
              </ul>
              {devAdapterHints.length > 0 && <ul className="oh-story-dev-hints">{devAdapterHints.map((hint) => <li key={hint}>{hint}</li>)}</ul>}
              <p>生成时由 <code>oh_story_media_run</code> 在本机传入媒体配置。以上结果适用于运行 DSH 的本机。远程 Session 请检查实际执行环境。</p>
              <footer>
                <span>媒体接口配置{preflight.adapterConfig.generated ? "（自动登记）" : "（自定义）"}{preflight.adapterConfig.ok ? "" : preflight.adapterConfig.generated ? " · 写入失败" : " · 请在启动前指定可信的配置文件"}</span>
                <code title={preflight.adapterConfig.path}>{adapterFile}</code>
                <button type="button" onClick={() => { copyAdapterPath(preflight.adapterConfig.path); }}>{copyState === "copied" ? "已复制" : copyState === "failed" ? "复制失败" : "复制路径"}</button>
              </footer>
              {diagnostics.length > 0 && <section className="oh-story-status-panel oh-story-production-diagnostics" id="oh-story-production-diagnostics" aria-label="文档格式提醒">
                <ul>{diagnostics.slice(0, 8).map((item) => <li data-severity={item.severity} key={`${item.path}:${String(item.offset)}:${item.code}`}>
                  <button type="button" disabled={updatingPaths?.includes(item.path)} onClick={() => { onNavigate({ path: item.path, offset: item.offset, id: item.targetId ?? item.code }); }}>{item.path.split("/").at(-1)}<span>:{item.line}</span></button>
                  <span>{item.message}</span>
                </li>)}</ul>
                {diagnostics.length > 8 && <p>另有 {diagnostics.length - 8} 项，请按文档位置修复。</p>}
              </section>}
            </div>
          </details>
        </section>}
        {typeof preflight !== "object" && diagnostics.length > 0 && <details className="oh-story-dev-diagnostics">
          <summary>环境与开发诊断</summary>
          <div className="oh-story-dev-diagnostics-body">
            <section className="oh-story-status-panel oh-story-production-diagnostics" id="oh-story-production-diagnostics" aria-label="文档格式提醒">
              <ul>{diagnostics.slice(0, 8).map((item) => <li data-severity={item.severity} key={`${item.path}:${String(item.offset)}:${item.code}`}>
                <button type="button" disabled={updatingPaths?.includes(item.path)} onClick={() => { onNavigate({ path: item.path, offset: item.offset, id: item.targetId ?? item.code }); }}>{item.path.split("/").at(-1)}<span>:{item.line}</span></button>
                <span>{item.message}</span>
              </li>)}</ul>
              {diagnostics.length > 8 && <p>另有 {diagnostics.length - 8} 项，请按文档位置修复。</p>}
            </section>
          </div>
        </details>}
      </div>
    </div>}
  </div>;
}

export function batchProductionCandidates(
  production: DramaEpisodeProduction,
  kind: "image" | "video"
): Array<{ readonly id: string; readonly prompt: string }> {
  if (kind === "image") {
    return production.shots.flatMap((shot) => shot.keyframePrompt === undefined ? [] : [{ id: shot.id, prompt: shot.keyframePrompt }]);
  }
  const seen = new Set<string>();
  const items: Array<{ readonly id: string; readonly prompt: string }> = [];
  for (const shot of production.shots) {
    const candidate = shot.group?.prompt !== undefined
      ? { id: shot.group.id, prompt: shot.group.prompt }
      : shot.motion?.prompt !== undefined
        ? { id: shot.motion.id, prompt: shot.motion.prompt }
        : undefined;
    if (candidate === undefined || seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    items.push(candidate);
  }
  return items;
}

export function DramaProductionView(props: Props) {
  const [notice, setNotice] = useState<string>();
  /** An order that goes on after its documents were saved can ask while the question of a later order is open. */
  const [questions, setQuestions] = useState<readonly AskedOrder[]>([]);
  const asked = questions.find((item) => item.episode === props.production.episodeDirectory);
  const answered = (question: AskedOrder): void => { setQuestions((open) => open.filter((item) => item !== question)); };
  const [submittingIds, setSubmittingIds] = useState<ReadonlySet<string>>(() => new Set());
  /** The same, but up to date within one event, before the buttons are drawn as locked. */
  const lockedRef = useRef(submittingIds);
  /** An order that no connected service can carry out. */
  const [missingService, setMissingService] = useState<{ readonly order: GenerationOrder; readonly answers: OrderAnswers }>();
  const [detailsRequest, setDetailsRequest] = useState(0);
  const mediaRuns = props.mediaRuns ?? NO_MEDIA_RUNS;
  const productionRef = useRef<HTMLDivElement>(null);
  const jobsRef = useRef(props.jobs);
  const mediaRunsRef = useRef(mediaRuns);
  useEffect(() => { mediaRunsRef.current = mediaRuns; }, [mediaRuns]);
  const unsavedRef = useRef(props.unsaved);
  useEffect(() => { unsavedRef.current = props.unsaved; }, [props.unsaved]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (productionRef.current === null) return;
    if ((props.section === "shots" || props.section === "assets") && props.selectedId !== undefined) return;
    productionRef.current.scrollTop = 0;
  }, [props.section, props.production.episodeDirectory, props.selectedId]);
  /** The question or note an order waits for. On the canvas, which must not scroll, a note beside its button is in view. */
  const waiting = asked ?? (props.section === "canvas" && missingService?.order.section === "canvas" ? undefined : missingService);
  // Runs after the effects of the section, which bring its selected card into view.
  useEffect(() => {
    if (waiting !== undefined) productionRef.current?.querySelector(":is(.oh-notice[role=alertdialog], .oh-drama-service-note)")?.scrollIntoView({ block: "nearest" });
  }, [waiting, props.section]);
  const lock = (keys: readonly string[]): void => {
    lockedRef.current = new Set(keys);
    setSubmittingIds(lockedRef.current);
  };
  /** Whether this button, or one that orders the same, was pressed and is not done yet. */
  const isLocked = (key: string): boolean => lockedRef.current.has(key);
  /** Locks the buttons with these keys while `run` goes on. Every button that sends a message goes through here. */
  const trackSubmitting = async (keys: readonly string[], run: () => Promise<void>): Promise<void> => {
    lock([...lockedRef.current, ...keys]);
    try {
      await run();
    } finally {
      lock([...lockedRef.current].filter((key) => !keys.includes(key)));
    }
  };
  /** Sends a message to Chat and says so. */
  const send = async (prompt: string, sent: string): Promise<void> => {
    await props.onDispatchPrompt(prompt);
    setNotice(sent);
    await new Promise((resolve) => { setTimeout(resolve, DOUBLE_CLICK_MS); });
  };
  /** A newly pressed order replaces the ones that wait for an answer. One that goes on after an answer leaves them open. */
  const withdrawQuestions = (answers: OrderAnswers): void => {
    if (Object.keys(answers).length > 0) return;
    setQuestions([]);
    setMissingService(undefined);
  };
  const placedNow = (card?: string): Placed => ({ section: props.section, trigger: document.activeElement, card });
  /** The buttons an order locks, its own first. */
  const keysOf = (order: Order): readonly [string, ...string[]] => {
    if (order.kind === "composition") return ["composition"];
    if (order.kind === "prompt") return [`prompt:${order.visual.id}`];
    if (order.kind === "music") return [`music:${order.music.id}`];
    if ("target" in order) return [`${order.kind}:${order.target.id}`];
    return [`batch:${order.kind}`, ...batchProductionCandidates(props.production, order.kind).flatMap(({ id }) => order.leftOut.includes(id) ? [] : [`${order.kind}:${id}`])];
  };
  /**
   * Runs a generation request, unless no service can carry it out and the creator has not chosen to go on.
   * `run` learns whether the service is missing, so that the message can say so to the Agent.
   */
  const submitGeneration = async (order: GenerationOrder, answers: OrderAnswers, run: (missingService: boolean) => Promise<void>): Promise<void> => {
    await trackSubmitting(keysOf(order), async () => {
      const missing = await generationServiceMissing(props.sessionId, order.kind);
      if (missing && answers.withoutService !== true) {
        setMissingService({ order, answers });
        return;
      }
      // Leaving the episode while the check runs withdraws the request.
      if (mounted.current) await run(missing);
    });
  };
  /** Orders again with what the creator has answered so far. */
  const orderAgain = useStableCallback((order: Order, answers: OrderAnswers): void => {
    if (order.kind === "composition") composeSequence(answers, order);
    else if (order.kind === "prompt") void writeImagePromptsForVisual(order.visual, answers, order);
    else if (order.kind === "music") void prepareMusic(order.music, answers, order);
    else if ("target" in order) void createJob(order.target.id, order.kind, order.target.prompt, answers, order);
    else void createBatch(order.kind, answers, order, order);
  });
  const ask = (order: Order, answers: OrderAnswers, doubt: OrderDoubt): void => {
    setNotice(undefined);
    setQuestions((open) => [...open, { ...doubt, order, answers, episode: props.production.episodeDirectory }]);
  };
  /**
   * Whether everything the Agent reads for an order is on disk; asks to save it otherwise. Asked again right
   * before sending. What was just saved for this order counts as saved, also before the buffers say so.
   */
  const onDisk = (order: Order, answers: OrderAnswers): boolean => {
    const unsaved = documentsRead(order.kind, "target" in order ? order.target.id : undefined)
      .map((name) => `${props.production.episodeDirectory}/${name}`)
      .filter((path) => unsavedRef.current?.[path] !== undefined && unsavedRef.current[path] !== answers.saved?.[path]);
    if (unsaved.length > 0) ask(order, answers, { unsaved });
    return unsaved.length === 0;
  };
  /** Saves what an order is read from and goes on with it. When a document cannot be saved, nothing goes out. */
  const saveAndOrder = async (order: Order, answers: OrderAnswers, paths: readonly string[]): Promise<void> => {
    const saved: Record<string, string> = { ...answers.saved };
    let failed: string | undefined;
    await trackSubmitting(keysOf(order), async () => {
      for (const path of paths) {
        const text = await props.onSaveDocument?.(path);
        if (text === undefined) { failed = path; return; }
        saved[path] = text;
      }
    });
    if (!mounted.current) return;
    if (failed === undefined) orderAgain(order, { ...answers, saved });
    else setNotice(`「${documentTitle(failed)}」没保存成功，所以这次没有提交。你的改动还在，请到「文稿」里处理后再试。`);
  };
  /** The note stands beside the pressed button. When another section is open, it names the order and stands above that one. */
  const missingServiceNote = (away?: { readonly subject: string }) => missingService && <ServiceNote
    modality={missingService.order.kind}
    subject={away?.subject}
    trigger={missingService.order.trigger}
    onConnect={() => { setMissingService(undefined); setDetailsRequest((count) => count + 1); }}
    onProceed={() => { setMissingService(undefined); orderAgain(missingService.order, { ...missingService.answers, withoutService: true }); }}
    onCancel={() => { setMissingService(undefined); }}
  />;
  const question = asked !== undefined && ("unsaved" in asked
    ? <OrderQuestion
      label="先保存文稿"
      text={`${asked.unsaved.map((path) => `「${documentTitle(path)}」`).join("、")}还有没保存的改动，AI 只会用保存过的内容。要先保存再继续吗？`}
      confirmLabel="保存并继续"
      onConfirm={() => { answered(asked); void saveAndOrder(asked.order, asked.answers, asked.unsaved); }}
      onCancel={() => { answered(asked); }}
    />
    : <OrderQuestion
      label="确认重新生成"
      text={orderQuestion(asked.subject, asked.unseen)}
      confirmLabel="仍要重新生成"
      danger
      onConfirm={() => { answered(asked); orderAgain(asked.order, { ...asked.answers, repeating: asked.unseen.map(({ id }) => id) }); }}
      onCancel={() => { answered(asked); }}
    />);
  /** The canvas moves and clips its cards, so its questions stand above it. */
  const askedBeside = asked !== undefined && asked.order.section === props.section && props.section !== "canvas";
  const standsBeside = (order: Order | undefined, key: string, card: string | undefined): boolean => (
    order !== undefined && order.section === props.section && keysOf(order)[0] === key
    && (order.card === undefined || card === undefined || order.card === card));
  const orderNote: OrderNoteFor = (key, card) => <>
    {askedBeside && standsBeside(asked.order, key, card) && question}
    {standsBeside(missingService?.order, key, card) && missingServiceNote()}
  </>;
  const subjectOf = (order: GenerationOrder): string => order.kind === "music" ? `配乐「${order.music.title}」`
    : "target" in order ? `「${targetDisplayName(props.production, order.target.id)}」` : "这一批镜头";
  const commitJobs = useCallback((next: ProductionJob[]) => {
    jobsRef.current = next;
    props.onJobsChange(next);
  }, [props.onJobsChange]);
  useEffect(() => { jobsRef.current = props.jobs; }, [props.jobs]);

  const visualVersions = useMemo(
    () => expandVisualVersionsForShots(props.production, props.versions),
    [props.production, props.versions]
  );
  const visualLibraryVersions = useMemo(
    () => props.libraryVersions.filter(isVisualMediaVersion),
    [props.libraryVersions]
  );

  useEffect(() => {
    const next = reconcileSequence(props.production.shots.map((shot) => shot.id), props.sequence, visualVersions, props.selections, props.production.episodeDirectory);
    if (JSON.stringify(next) !== JSON.stringify(props.sequence)) props.onSequenceChange(next);
  }, [props.production.shots, props.selections, props.sequence, visualVersions]);

  useEffect(() => {
    const next = reconcileProductionJobs(props.jobs, props.queue, props.sessionRunning, visualVersions, mediaRuns);
    if (JSON.stringify(next) !== JSON.stringify(props.jobs)) commitJobs(next);
  }, [commitJobs, mediaRuns, props.jobs, props.queue, props.sessionRunning, visualVersions]);

  /** Asked again right before sending, as a run may start or be lost sight of while the services are read. */
  const check = (targetId: string, kind: "image" | "video") => checkOrder(props.production, targetId, kind, jobsRef.current, mediaRunsRef.current, visualVersions);

  const dispatchJob = async (job: ProductionJob, kind: "image" | "video", references: readonly ProductionMediaVersion[], unseen: readonly UnseenJob[], missingService: boolean) => {
    commitJobs([...jobsRef.current, { ...job, status: "preparing" }]);
    if (props.section !== "canvas") props.onSectionChange("tasks");
    try {
      await send(nativeProductionPrompt(props.production, job, references, unseen, missingService), `正在准备「${targetDisplayName(props.production, job.targetId)}」的参数。${whatNext(kind, missingService)}`);
    } catch (error) {
      commitJobs(jobsRef.current.map((item) => item.id === job.id ? { ...item, status: "failed", error: error instanceof Error ? error.message : String(error) } : item));
    }
  };

  const createJob = async (targetId: string, kind: "image" | "video", prompt: string, answers: OrderAnswers = {}, { section, trigger, card }: Placed = placedNow()) => {
    if (isLocked(`${kind}:${targetId}`)) return;
    withdrawQuestions(answers);
    const order: Order = { section, trigger, card, kind, target: { id: targetId, prompt } };
    const name = `「${targetDisplayName(props.production, targetId)}」`;
    if (prompt.trim() === "") { setNotice(`${name}还没有提示词。`); return; }
    /** The earlier jobs the creator agreed to repeat, or undefined when the order must not go out now. */
    const review = (): readonly UnseenJob[] | undefined => {
      const { refusal, unseen } = check(targetId, kind);
      if (refusal !== undefined) setNotice(refusal);
      else if (!agreedToRepeat(unseen, answers)) ask(order, answers, { subject: name, unseen });
      else if (onDisk(order, answers)) return unseen;
      return undefined;
    };
    if (review() === undefined) return;
    await submitGeneration(order, answers, async (missingService) => {
      const unseen = review();
      if (unseen === undefined) return;
      const job = createPendingJob({ id: crypto.randomUUID(), targetId, orderedIds: [targetId], kind, prompt });
      const chosen = new Set([...Object.values(props.selections), ...Object.values(props.manualReferences).flat()]);
      const references = kind === "video" ? referencesForTarget(targetId, props.production, visualVersions, props.selections, visualLibraryVersions, props.manualReferences) : [];
      await dispatchJob(job, kind, references.filter((item) => chosen.has(item.id)), unseen, missingService);
    });
  };

  const writeImagePromptsForVisual = async (visual: VisualToDescribe, answers: OrderAnswers = {}, { section, trigger }: Placed = placedNow()) => {
    const order: Order = { section, trigger, kind: "prompt", visual };
    if (isLocked(keysOf(order)[0]) || !onDisk(order, answers)) return;
    await trackSubmitting(keysOf(order), async () => {
      try {
        await send(nativeVisualImagePromptRequest(props.production, visual), `已带「${visual.title}」到对话里编写图片提示词。`);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error));
      }
    });
  };

  const prepareMusic = async (music: DramaMusicPrompt, answers: OrderAnswers = {}, { section, trigger }: Placed = placedNow()) => {
    const order: GenerationOrder = { section, trigger, kind: "music", music };
    if (isLocked(keysOf(order)[0])) return;
    withdrawQuestions(answers);
    if (!onDisk(order, answers)) return;
    await submitGeneration(order, answers, async (missingService) => {
      if (!onDisk(order, answers)) return;
      try {
        await send(nativeMusicProductionPrompt(props.production, music, missingService), `正在准备配乐「${music.title}」的参数。${whatNext("music", missingService)}`);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error));
      }
    });
  };

  const createBatch = async (kind: "image" | "video", answers: OrderAnswers = {}, { section, trigger }: Placed = placedNow(), { leftOut, over }: BatchLimits = { leftOut: [], over: jobsRef.current.flatMap((job) => jobUnfinished(job) ? [] : [job.id]) }) => {
    if (isLocked(`batch:${kind}`)) return;
    withdrawQuestions(answers);
    const all = batchProductionCandidates(props.production, kind);
    if (all.length === 0) { setNotice(kind === "image" ? "还没有关键帧提示词。" : "还没有视频提示词。"); return; }
    /** Another button is ordering it now, or did while the creator was being asked about this batch, and that order was not called off. */
    const ordered = (id: string): boolean => isLocked(`${kind}:${id}`)
      || leftOut.includes(id) && jobsRef.current.some((job) => job.kind === kind && !over.includes(job.id) && job.status !== "canceled" && job.status !== "failed" && job.orderedIds?.includes(id) === true);
    const free = all.filter(({ id }) => !ordered(id));
    if (free.length === 0) { setNotice("这一批都没有重新提交。这些镜头刚点过生成。"); return; }
    const order: GenerationOrder = { section, trigger, kind, over, leftOut: all.flatMap((item) => free.includes(item) ? [] : [item.id]) };
    /** What is left of the batch without the shots being generated now, or undefined when it must not go out now. */
    const review = () => {
      const checks = free.map((item) => ({ item, ...check(item.id, kind) }));
      const open = checks.filter(({ refusal }) => refusal === undefined);
      const unseen = open.flatMap((item) => item.unseen);
      if (open.length === 0) setNotice(`这一批都没有重新提交。${checks[0]?.refusal ?? ""}`);
      else if (!agreedToRepeat(unseen, answers)) ask(order, answers, { subject: `这一批里有 ${String(open.filter((item) => item.unseen.length > 0).length)} 个镜头`, unseen });
      else if (onDisk(order, answers)) return { candidates: open.map(({ item }) => item), unseen };
      return undefined;
    };
    if (review() === undefined) return;
    await submitGeneration(order, answers, async (missingService) => {
      const reviewed = review();
      if (reviewed === undefined) return;
      const { candidates, unseen } = reviewed;
      const skipped = all.length === candidates.length ? "" : `已跳过 ${String(all.length - candidates.length)} 个${free.length < all.length ? "刚点过或" : ""}可能还在生成的镜头，避免重复扣费。`;
      const batchId = kind === "image" ? "BATCH-KEYFRAMES" : "BATCH-VIDEOS";
      const job = createPendingJob({ id: crypto.randomUUID(), targetId: batchId, orderedIds: candidates.map((item) => item.id), kind, prompt: candidates.map((item) => `${item.id}\n${item.prompt}`).join("\n\n"), expectedOutputs: candidates.length });
      commitJobs([...jobsRef.current, { ...job, status: "preparing" }]); props.onSectionChange("tasks");
      try { await send(nativeBatchPrompt(props.production, job, candidates, unseen, missingService), `${skipped}正在准备这一批的参数，共 ${String(candidates.length)} 个。${whatNext(kind, missingService)}`); }
      catch (error) { commitJobs(jobsRef.current.map((item) => item.id === job.id ? { ...item, status: "failed", error: error instanceof Error ? error.message : String(error) } : item)); }
    });
  };

  const dispatchComposition = async (job: ProductionJob) => {
    const ordered = compositionSources(props.production, props.sequence, visualVersions);
    commitJobs([...jobsRef.current, job]); props.onSectionChange("tasks");
    try { await send(nativeCompositionPrompt(props.production, job, ordered), "成片任务已提交；涉及文件、渲染和写入的操作仍会按右侧对话中的确认流程执行。"); }
    catch (error) { commitJobs(jobsRef.current.map((item) => item.id === job.id ? { ...item, status: "failed", error: error instanceof Error ? error.message : String(error) } : item)); }
  };

  const cancelTurn = async (job: ProductionJob) => {
    try { await props.onCancelTurn(); commitJobs(cancelJob(jobsRef.current, job.id, mediaRunsRef.current)); setNotice("已请求停止当前生成；队列中的其他任务会保留。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const stopMediaRun = async (runId: string) => {
    try {
      const requested = await props.onStopMediaRun?.(runId);
      setNotice(requested === true
        ? "已请求停止本机任务。供应商已接的单不能撤回，仍可能完成并计费；之后可以在对话里检查并取回成果。"
        : "这次生成已经结束，不需要停止。");
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  /** Takes back an order the creator has not confirmed. Nothing runs for it; a run that names it would bring it back. */
  const withdrawJob = (job: ProductionJob): void => {
    commitJobs(withdrawUnconfirmed(jobsRef.current, job.id));
    setNotice(`已取消「${targetDisplayName(props.production, job.targetId)}」，没有生成，也没有扣费。对话里的那次确认不用再回复。`);
  };
  const removeQueuedJob = async (job: ProductionJob, itemId: string) => {
    try { await props.onRemoveQueued(itemId); commitJobs(jobsRef.current.map((item) => item.id === job.id ? { ...item, status: "canceled", progress: 0 } : item)); setNotice(`「${targetDisplayName(props.production, job.targetId)}」已从排队中取出。`); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const composeSequence = (answers: OrderAnswers = {}, { section, trigger }: Placed = placedNow()) => {
    if (isLocked("composition")) return;
    withdrawQuestions(answers);
    const issues = sequenceIssues(props.sequence, visualVersions, props.production.episodeDirectory);
    if (issues[0] !== undefined) { setNotice(sequenceIssueText(issues[0], props.sequence, props.production)); return; }
    if (!onDisk({ section, trigger, kind: "composition" }, answers)) return;
    // short-drama-edit renders to this fixed path, so the job correlates on the deliverable
    // rather than on a job id in the filename, and ignores a cut that was already there.
    const outputPath = `${props.production.episodeDirectory}/${ASSEMBLED_CUT_PATH}`;
    void trackSubmitting(["composition"], () => dispatchComposition(createPendingJob({
      id: crypto.randomUUID(),
      targetId: props.production.episodeDirectory,
      kind: "composition",
      prompt: "按成片顺序合成",
      outputPath,
      supersededOutputIds: props.libraryVersions.flatMap((version) => version.path === outputPath ? [version.id] : [])
    })));
  };

  const activeJobs = props.jobs.filter(jobUnfinished).length;
  const episodeLabel = props.production.episodeDirectory.split("/").at(-1) ?? props.production.episodeDirectory;
  const canvasAvailable = productionCanvasAvailable(props.production, props.documents);
  return <div ref={productionRef} className="oh-story-production">
    <div className="oh-story-production-bar">
      <div className="oh-story-production-tabs" role="tablist" aria-label="短剧生产视图">
        {PRIMARY_SECTIONS.map((item) => <button
          type="button"
          role="tab"
          data-section={item}
          data-secondary={item === "canvas" || undefined}
          tabIndex={props.section === item || (props.section === "tasks" && item === "overview") ? 0 : -1}
          aria-selected={props.section === item}
          key={item}
          onKeyDown={(event) => { handleTabKey(event, PRIMARY_SECTIONS, item, props.onSectionChange); }}
          onClick={() => { props.onSectionChange(item); }}
        >{SECTION_LABELS[item]}</button>)}
      </div>
      <div className="oh-story-production-meta">
        <button
          type="button"
          className="oh-story-tasks-trigger"
          aria-pressed={props.section === "tasks"}
          onClick={() => { props.onSectionChange("tasks"); }}
        >生成任务{activeJobs > 0 && <span className="oh-story-tasks-badge" aria-label={`${String(activeJobs)} 项进行中`}>{activeJobs}</span>}</button>
        <ProductionStatus
          inline
          sessionId={props.sessionId}
          diagnostics={props.production.diagnostics}
          updatingPaths={props.updatingPaths}
          hasGeneratedMedia={props.versions.length > 0}
          onNavigate={props.onNavigate}
          onSectionChange={props.onSectionChange}
          openRequest={detailsRequest}
        />
      </div>
    </div>
    {notice !== undefined && <div className="oh-story-production-notice" role="status" data-reply><span>{notice}</span><button type="button" aria-label="关闭提示" onClick={() => { setNotice(undefined); }}><CloseIcon /></button></div>}
    {!askedBeside && question}
    {missingService !== undefined && missingService.order.section !== props.section && missingServiceNote({ subject: subjectOf(missingService.order) })}
    {props.updatingPaths?.map((path) => <div key={path} className="oh-story-production-notice" role="status">
      正在更新《{path.split("/").at(-1)}》，请等更新完成后再跳转到这份文稿。
    </div>)}
    {props.documentError !== undefined && <div className="oh-story-production-notice" role="alert">
      <span title={props.documentError}>部分文稿读取失败，暂时显示上次的内容。</span>
      <button type="button" onClick={props.onRefresh}>重新读取文稿</button>
    </div>}
    {props.cutListError !== undefined && (props.section === "overview" || props.section === "sequence") &&
      <div className="oh-story-production-notice" role="alert">
        <span title={props.cutListError}>剪辑单读取失败，暂按分镜显示时间轴。</span>
        <button type="button" onClick={props.onRefresh}>重新读取剪辑单</button>
      </div>}
    {props.section === "overview" && <OverviewBoard {...props} />}
    {props.section === "shots" && <ShotBoard {...props} submittingIds={submittingIds} orderNote={orderNote} onCreateJob={(id, kind, prompt, card) => createJob(id, kind, prompt, {}, placedNow(card))} onBatch={createBatch} />}
    {props.section === "assets" && <AssetBoard {...props} submittingIds={submittingIds} orderNote={orderNote} onCreateJob={(id, kind, prompt) => createJob(id, kind, prompt)} onWriteImagePrompts={(visual) => writeImagePromptsForVisual(visual)} onPrepareMusic={(music) => prepareMusic(music)} />}
    {props.section === "tasks" && <TaskBoard production={props.production} jobs={props.jobs} queue={props.queue} sessionRunning={props.sessionRunning} mediaRuns={mediaRuns} onStopMediaRun={stopMediaRun} onCancel={cancelTurn} onRemoveQueued={removeQueuedJob} onWithdraw={withdrawJob} onOpenChat={props.onOpenChat} onRefresh={props.onRefresh} onContinueInChat={props.onContinueInChat} onSectionChange={props.onSectionChange} />}
    {props.section === "sequence" && <SequenceBoard {...props} versions={visualVersions} production={props.production} episodeDirectory={props.production.episodeDirectory} submitting={submittingIds.has("composition")} orderNote={orderNote} onCompose={() => { composeSequence(); }} />}
    {props.section === "canvas" && (canvasAvailable
      ? <ProductionCanvas key={props.production.episodeDirectory} updatingPaths={props.updatingPaths} production={props.production} documents={props.documents} selectedId={props.selectedId} canvas={props.canvas} viewport={props.viewport} versions={props.versions} jobs={props.jobs.map((job) => queuedItemForJob(job.id, props.queue) === undefined ? job : { ...job, status: "pending" as const })} selections={props.selections} onSelectionsChange={props.onSelectionsChange} submittingIds={submittingIds} onPrepare={(id, kind, prompt, card) => createJob(id, kind, prompt, {}, placedNow(card))} orderNote={orderNote} onWriteImagePrompts={(node) => writeImagePromptsForVisual({ id: node.id, title: node.title, path: node.target?.path })} onOpenMedia={props.onOpenMedia} onContinueInChat={props.onContinueInChat === undefined ? undefined : (targetId) => { props.onContinueInChat?.(targetId); }} onSelect={props.onSelect} onNavigate={props.onNavigate} onCanvasChange={props.onCanvasChange} onViewportChange={props.onViewportChange} />
      : <section className="oh-story-canvas-shell" aria-label="短剧素材与镜头关系画布"><MissingDocument updatingPaths={props.updatingPaths} document={`${props.production.episodeDirectory}/分镜.md`} documentPaths={props.production.documentPaths} what="关系" onNavigate={props.onNavigate} onDiscuss={props.onContinueInChat === undefined ? undefined : () => { props.onContinueInChat?.(undefined, `本集（${episodeLabel}）还没有分镜文档，请先帮我把故事拆成可拍的分镜与镜头关系。`); }} /></section>)}
  </div>;
}

function OverviewBoard(props: Props) {
  const episodeDirectory = props.production.episodeDirectory;
  const episodeCode = episodeDirectory.split("/").at(-1) ?? episodeDirectory;
  const episodeTitle = parseEpisodeTitle(props.documents, episodeDirectory);
  const aspect = parseEpisodeAspect(props.documents, episodeDirectory);
  const screenplayPath = `${episodeDirectory}/剧本.md`;
  const visualPath = `${episodeDirectory}/视觉设定.md`;
  const imagePromptPath = `${episodeDirectory}/图片提示词.md`;
  const videoPromptPath = `${episodeDirectory}/视频提示词.md`;
  const cutListPath = `${episodeDirectory}/剪辑单.md`;

  const screenplayText = props.documents?.[screenplayPath] ?? "";
  const scenes = useMemo(() => parseScreenplayScenes(screenplayPath, screenplayText), [screenplayPath, screenplayText]);
  const cutList = useMemo(() => parseCutList(cutListPath, props.documents?.[cutListPath] ?? ""), [cutListPath, props.documents]);
  const dedupAssets = useMemo(() => deduplicateEpisodeAssets(props.production), [props.production]);
  const assembledCut = useMemo(
    () => findAssembledCut(props.versions, props.libraryVersions, episodeDirectory),
    [episodeDirectory, props.libraryVersions, props.versions]
  );

  const shotPreviews = useMemo(() => props.production.shots.map((shot, index) => {
    const keyframe = selectShotVersion(shot, props.versions, props.selections, "image");
    const video = selectShotVersion(shot, props.versions, props.selections, "video");
    return { shot, index: index + 1, keyframe, video, media: keyframe ?? video };
  }), [props.production.shots, props.selections, props.versions]);

  const assetPreviews = useMemo(() => {
    const order = { character: 0, scene: 1, prop: 2, state: 3, unknown: 4 } as const;
    return dedupAssets
      .map((entry) => {
        const media = versionsForAssetEntry(entry, props.versions).filter(isVisualMediaVersion);
        const image = selectedVersionForTarget(entry.asset.id, media, props.selections, "image") ?? media.at(-1);
        return { entry, image };
      })
      .sort((left, right) => {
        const leftHas = left.image === undefined ? 1 : 0;
        const rightHas = right.image === undefined ? 1 : 0;
        if (leftHas !== rightHas) return leftHas - rightHas;
        return order[left.entry.asset.kind] - order[right.entry.asset.kind];
      });
  }, [dedupAssets, props.selections, props.versions]);

  const firstShotWithMedia = shotPreviews.find((item) => item.media !== undefined);
  const firstAssetWithMedia = assetPreviews.find((item) => item.image !== undefined);
  const totalShotSeconds = props.production.shots.reduce((sum, shot) => sum + (shot.durationSeconds ?? 0), 0);
  const displayDuration = cutList !== undefined && cutList.totalSeconds > 0
    ? cutList.totalSeconds
    : totalShotSeconds;
  const totalLines = scenes.reduce((sum, scene) => sum + scene.dialogueCount, 0);
  const readyAssetCount = assetPreviews.filter((item) => item.image !== undefined).length;
  const readyKeyframeCount = shotPreviews.filter((item) => item.keyframe !== undefined).length;
  const readyVideoCount = shotPreviews.filter((item) => item.video !== undefined).length;
  const shotCount = props.production.shots.length;
  const imagePromptCount = dedupAssets.filter((entry) => entry.kind === "prompt" && entry.asset.prompt !== undefined).length;
  const videoPromptCount = props.production.shots.filter((shot) => productionCompleteness(shot).motion).length;

  const facts = [
    displayDuration > 0 ? `${assembledCut !== undefined || cutList !== undefined ? "成片" : "分镜"} ${formatDurationShort(displayDuration)}` : undefined,
    props.production.shots.length > 0 ? `${String(props.production.shots.length)} 个镜头` : undefined,
    dedupAssets.length > 0 ? `${String(dedupAssets.length)} 项设定` : undefined
  ].filter((value): value is string => value !== undefined);

  const videoPromptsWritten = props.production.documentPaths.includes(videoPromptPath) || props.documents?.[videoPromptPath] !== undefined;
  // The row leads to what is still missing; pictures come before the video that uses them.
  const promptPath = videoPromptsWritten && imagePromptCount >= dedupAssets.length ? videoPromptPath : imagePromptPath;
  const stages: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly state: DramaStageState;
    readonly targetPath?: string | undefined;
    readonly fact: string;
    readonly onClick: () => void;
  }> = [
    {
      id: "script",
      targetPath: screenplayPath,
      label: "剧本",
      state: screenplayText.trim() !== "" || props.production.documentPaths.includes(screenplayPath) ? "done" : "todo",
      fact: scenes.length > 0
        ? `${String(scenes.length)} 场${totalLines > 0 ? ` · ${String(totalLines)} 句台词` : ""}`
        : screenplayText.trim() !== "" ? "已撰写" : "未开始",
      onClick: () => { props.onNavigate({ path: screenplayPath, offset: 0, id: screenplayPath }); }
    },
    {
      id: "settings",
      targetPath: dedupAssets.length === 0 ? visualPath : undefined,
      label: "视觉设定",
      state: stageState(readyAssetCount, dedupAssets.length),
      fact: dedupAssets.length > 0
        ? `${String(dedupAssets.length)} 项 · 已出图 ${String(readyAssetCount)}/${String(dedupAssets.length)}`
        : "未开始",
      onClick: () => {
        if (dedupAssets.length > 0) props.onSectionChange("assets");
        else props.onNavigate({ path: visualPath, offset: 0, id: visualPath });
      }
    },
    {
      id: "shots",
      label: "分镜",
      state: stageState(readyKeyframeCount + readyVideoCount, shotCount * 2),
      fact: shotCount > 0
        ? [
          `${String(shotCount)} 镜`,
          totalShotSeconds > 0 ? formatDurationShort(totalShotSeconds) : undefined,
          `关键帧 ${String(readyKeyframeCount)}/${String(shotCount)}`,
          `视频 ${String(readyVideoCount)}/${String(shotCount)}`
        ].filter(Boolean).join(" · ")
        : "未开始",
      onClick: () => { props.onSectionChange("shots"); }
    },
    {
      id: "prompts",
      targetPath: promptPath,
      label: "提示词",
      state: stageState(imagePromptCount + videoPromptCount, dedupAssets.length + shotCount),
      fact: [
        dedupAssets.length > 0 ? `图片 ${String(imagePromptCount)}/${String(dedupAssets.length)}` : undefined,
        shotCount > 0 ? `视频 ${String(videoPromptCount)}/${String(shotCount)}` : undefined,
        props.production.music.length > 0 ? `配乐 ${String(props.production.music.length)}` : undefined
      ].filter(Boolean).join(" · ") || "未开始",
      onClick: () => {
        props.onNavigate({ path: promptPath, offset: 0, id: promptPath });
      }
    },
    {
      id: "film",
      label: "剪辑与成片",
      state: assembledCut !== undefined ? "done" : cutList !== undefined ? "partial" : "todo",
      fact: [
        cutList !== undefined ? `${String(cutList.cuts.length)} 段 · ${formatClock(cutList.totalSeconds)}` : undefined,
        assembledCut !== undefined ? "已渲染成片" : cutList !== undefined ? "待渲染成片" : "待合成"
      ].filter(Boolean).join(" · "),
      onClick: () => { props.onSectionChange("sequence"); }
    }
  ];

  const mediaShots = shotPreviews.filter((item) => item.media !== undefined);
  const sampledShots = mediaShots.length > 6
    ? sampleEvenly(mediaShots, 6)
    : [...mediaShots, ...shotPreviews.filter((item) => item.media === undefined)].slice(0, 6);
  const generatedAssets = assetPreviews.filter((item) => item.image !== undefined);
  const shownAssets = (generatedAssets.length > 0 ? generatedAssets : assetPreviews).slice(0, 6);

  return <section className="oh-drama-overview" aria-label="本集概况">
    <div className="oh-drama-overview-hero" data-aspect={aspect} data-has-media={assembledCut !== undefined || firstShotWithMedia !== undefined || firstAssetWithMedia !== undefined ? "true" : "false"}>
      <div className="oh-drama-overview-media">
        {assembledCut !== undefined
          ? <div className="oh-drama-overview-stage">
              <video
                className="oh-drama-overview-player"
                src={assembledCut.url}
                controls
                playsInline
                preload="metadata"
                aria-label="本集成片"
              />
              <span className="oh-drama-overview-media-badge">最新成片</span>
            </div>
          : firstShotWithMedia?.media !== undefined
            ? <button
                type="button"
                className="oh-drama-overview-stage oh-drama-overview-stage-link"
                onClick={() => { props.onSelect(firstShotWithMedia.shot.id); props.onSectionChange("shots"); }}
              >
                {firstShotWithMedia.media.kind === "image"
                  ? <img src={firstShotWithMedia.media.url} alt={firstShotWithMedia.shot.title} loading="lazy" />
                  : <video src={firstShotWithMedia.media.url} muted playsInline preload="metadata" />}
                <span className="oh-drama-overview-media-badge">暂无成片 · 镜 {String(firstShotWithMedia.index).padStart(2, "0")} {firstShotWithMedia.media.kind === "image" ? "关键帧" : "视频"}</span>
              </button>
            : firstAssetWithMedia?.image !== undefined
              ? <button
                  type="button"
                  className="oh-drama-overview-stage oh-drama-overview-stage-link"
                  onClick={() => { props.onSelect(firstAssetWithMedia.entry.asset.id); props.onSectionChange("assets"); }}
                >
                  <img className="oh-drama-portrait-frame" src={firstAssetWithMedia.image.url} alt={firstAssetWithMedia.entry.asset.title} loading="lazy" />
                  <span className="oh-drama-overview-media-badge">暂无成片 · {firstAssetWithMedia.entry.asset.title}</span>
                </button>
              : <div className="oh-drama-overview-empty-frame">
                  <strong>还没有画面</strong>
                  <span>{props.production.shots.length > 0 ? "前往分镜或设定生成关键帧与镜头视频后，这里会实时展示预览。" : "本集文稿准备好后，分镜、设定与成片会汇总在这里。"}</span>
                </div>}
      </div>
      <div className="oh-drama-overview-panel">
        <header className="oh-drama-overview-head">
          <span className="oh-drama-overview-eyebrow">{episodeCode}</span>
          <h2>{episodeTitle}</h2>
          {facts.length > 0 && <p className="oh-drama-overview-facts">{facts.join(" · ")}</p>}
        </header>
        <div className="oh-drama-overview-stages" role="list" aria-label="本集制作进度">
          {stages.map((stage) => <button
            key={stage.id}
            type="button"
            role="listitem"
            className="oh-drama-stage-row"
            data-stage={stage.id}
            data-state={stage.state}
            disabled={stage.targetPath !== undefined && props.updatingPaths?.includes(stage.targetPath)}
            onClick={stage.onClick}
          >
            <span className="oh-drama-stage-mark" aria-hidden="true">{stage.state === "done" && <CheckIcon />}</span>
            <span className="oh-drama-stage-name">{stage.label}</span>
            <span className="oh-drama-stage-fact">{stage.fact}</span>
            <ChevronRightIcon className="oh-drama-stage-chevron" />
          </button>)}
        </div>
      </div>
    </div>

    {(sampledShots.length > 0 || scenes.length > 0 || shownAssets.length > 0) && <div className="oh-drama-overview-more">
      {sampledShots.length > 0 && <section className="oh-drama-overview-section oh-drama-overview-shots" aria-label="分镜预览">
        <header className="oh-drama-section-head">
          <div><h3>分镜预览</h3><span>{props.production.shots.length} 镜</span></div>
          <button type="button" className="oh-drama-section-link" onClick={() => { props.onSectionChange("shots"); }}>查看全部<ChevronRightIcon /></button>
        </header>
        <div className="oh-drama-overview-shot-grid" data-aspect={aspect}>
          {sampledShots.map(({ shot, index, media }) => <button
            key={shot.id}
            type="button"
            className="oh-drama-overview-shot-card"
            onClick={() => { props.onSelect(shot.id); props.onSectionChange("shots"); }}
          >
            <div className="oh-drama-overview-shot-pic">
              {media === undefined
                ? <div className="oh-drama-overview-shot-empty" aria-hidden="true"><span>{String(index).padStart(2, "0")}</span></div>
                : media.kind === "image"
                  ? <img src={media.url} alt={shot.title} loading="lazy" />
                  : <video src={media.url} muted playsInline preload="metadata" />}
              {media !== undefined && <span className="oh-drama-overview-shot-num">{String(index).padStart(2, "0")}</span>}
              {media !== undefined && shot.durationSeconds !== undefined && <span className="oh-drama-overview-shot-dur">{shot.durationSeconds}s</span>}
            </div>
            <div className="oh-drama-overview-shot-title" title={shot.title}>{shot.title}</div>
          </button>)}
        </div>
      </section>}

      {(scenes.length > 0 || shownAssets.length > 0) && <div className="oh-drama-overview-split" data-columns={scenes.length > 0 && shownAssets.length > 0 ? "two" : "one"}>
        {scenes.length > 0 && <section className="oh-drama-overview-section oh-drama-overview-scenes" aria-label="场次脉络">
          <header className="oh-drama-section-head">
            <div><h3>场次脉络</h3><span>{scenes.length} 场</span></div>
            <button type="button" className="oh-drama-section-link" disabled={props.updatingPaths?.includes(screenplayPath)} onClick={() => { props.onNavigate({ path: screenplayPath, offset: 0, id: screenplayPath }); }}>看剧本<ChevronRightIcon /></button>
          </header>
          <div className="oh-drama-scene-list">
            {scenes.map((scene) => {
              const sceneShotCount = props.production.shots.filter((shot) => shot.sceneIds.includes(scene.id) || shot.source === scene.id).length;
              const meta = [
                scene.space,
                scene.time,
                sceneShotCount > 0 ? `${String(sceneShotCount)} 镜` : undefined,
                scene.dialogueCount > 0 ? `${String(scene.dialogueCount)} 句台词` : undefined
              ].filter(Boolean).join(" · ");
              return <button
                key={scene.id}
                type="button"
                className="oh-drama-scene-row"
                disabled={props.updatingPaths?.includes(scene.path)}
                onClick={() => { props.onNavigate({ path: scene.path, offset: scene.offset, id: scene.id }); }}
              >
                <span className="oh-drama-scene-id">{scene.shortId}</span>
                <span className="oh-drama-scene-main">
                  <strong className="oh-drama-scene-place">{scene.place}</strong>
                  {meta !== "" && <small className="oh-drama-scene-meta">{meta}</small>}
                </span>
                <ChevronRightIcon className="oh-drama-stage-chevron" />
              </button>;
            })}
          </div>
        </section>}

        {shownAssets.length > 0 && <section className="oh-drama-overview-section oh-drama-overview-assets" aria-label="视觉设定">
          <header className="oh-drama-section-head">
            <div><h3>视觉设定</h3><span>{dedupAssets.length} 项</span></div>
            <button type="button" className="oh-drama-section-link" onClick={() => { props.onSectionChange("assets"); }}>查看全部<ChevronRightIcon /></button>
          </header>
          <div className="oh-drama-overview-asset-grid">
            {shownAssets.map(({ entry, image }) => <button
              key={entry.asset.id}
              type="button"
              className="oh-drama-overview-asset-card"
              onClick={() => { props.onSelect(entry.asset.id); props.onSectionChange("assets"); }}
            >
              <div className="oh-drama-overview-asset-pic" data-kind={entry.asset.kind}>
                {image === undefined
                  ? <div className="oh-story-asset-placeholder" aria-hidden="true">{entry.asset.kind === "character" ? "人" : entry.asset.kind === "scene" ? "景" : entry.asset.kind === "prop" ? "物" : "设"}</div>
                  : image.kind === "image"
                    ? <img src={image.url} alt={entry.asset.title} loading="lazy" />
                    : <video src={image.url} muted playsInline preload="metadata" />}
              </div>
              <div className="oh-drama-overview-asset-meta">
                <strong title={entry.asset.title}>{entry.asset.title}</strong>
                <span>{ASSET_KIND_LABEL[entry.asset.kind]}</span>
              </div>
            </button>)}
          </div>
        </section>}
      </div>}
    </div>}
  </section>;
}

type DramaStageState = "done" | "partial" | "todo";

/** A stage is done only when everything it counts exists. */
function stageState(ready: number, total: number): DramaStageState {
  return total === 0 ? "todo" : ready >= total ? "done" : "partial";
}

function ShotBoard(props: Props & {
  readonly submittingIds: ReadonlySet<string>;
  readonly orderNote: OrderNoteFor;
  readonly onCreateJob: (targetId: string, kind: "image" | "video", prompt: string, card?: string) => Promise<void>;
  readonly onBatch: (kind: "image" | "video") => Promise<void>;
}) {
  const selectedRef = useScrollIntoView(props.selectedId);
  const episodeLabel = props.production.episodeDirectory.split("/").at(-1) ?? props.production.episodeDirectory;
  const imageBatchCount = batchProductionCandidates(props.production, "image").length;
  const videoBatchCount = batchProductionCandidates(props.production, "video").length;
  if (props.production.shots.length === 0) return <section className="oh-story-shot-board"><MissingDocument updatingPaths={props.updatingPaths} document={`${props.production.episodeDirectory}/分镜.md`} documentPaths={props.production.documentPaths} what="镜头" onNavigate={props.onNavigate} onDiscuss={props.onContinueInChat === undefined ? undefined : () => { props.onContinueInChat?.(undefined, `本集（${episodeLabel}）还没有分镜镜头，请先根据剧本帮我整理本集分镜清单。`); }} /></section>;
  return <section className="oh-story-shot-board"><div className="oh-story-production-actions"><button type="button" disabled={imageBatchCount === 0 || props.submittingIds.has("batch:image")} title={imageBatchCount === 0 ? "还没有关键帧提示词" : `共 ${String(imageBatchCount)} 个镜头可批量生成关键帧`} onClick={() => { void props.onBatch("image"); }}>{props.submittingIds.has("batch:image") ? "正在提交…" : "批量生成关键帧"}</button><button type="button" disabled={videoBatchCount === 0 || props.submittingIds.has("batch:video")} title={videoBatchCount === 0 ? "还没有视频提示词" : `共 ${String(videoBatchCount)} 组镜头可批量生成视频`} onClick={() => { void props.onBatch("video"); }}>{props.submittingIds.has("batch:video") ? "正在提交…" : "批量生成视频"}</button>{props.orderNote("batch:image")}{props.orderNote("batch:video")}</div><div className="oh-story-shot-grid">{props.production.shots.map((shot, index) => {
    const versions = versionsForShot(shot, props.versions);
    const selectedImage = selectShotVersion(shot, props.versions, props.selections, "image");
    const selectedVideo = selectShotVersion(shot, props.versions, props.selections, "video");
    const selected = selectShotCardPreview(shot, versions, props.selections, selectedImage, selectedVideo);
    const videoPrompt = shot.group?.prompt ?? shot.motion?.prompt;
    const editPrompt = (entry: DramaDocumentTarget | undefined, prompt: string | undefined) => promptEditor(props, entry, prompt);
    const videoTargetId = shot.group?.prompt !== undefined
      ? shot.group.id
      : shot.motion?.prompt !== undefined
        ? shot.motion.id
        : shot.group?.id ?? shot.motion?.id ?? shot.id;
    return <article
      className="oh-story-shot-card"
      role="group"
      tabIndex={0}
      aria-label={`镜头 ${shot.title}`}
      ref={props.selectedId === shot.id ? selectedRef : undefined}
      data-selected={props.selectedId === shot.id || undefined}
      key={shot.id}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          props.onSelect(shot.id);
        }
      }}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest(INTERACTIVE_CARD_DESCENDANTS) !== null) return;
        props.onSelect(shot.id);
      }}
    >
      {selected === undefined ? <div className="oh-story-shot-placeholder"><strong>镜 {String(index + 1).padStart(2, "0")}</strong><span>还没有画面</span></div> : <MediaPreview version={selected} />}<header><h3>{shot.title}</h3><span>{shot.durationSeconds === undefined ? "时长待定" : `${String(shot.durationSeconds)} 秒`}</span></header>{shot.shotSpec !== undefined && <p>{shot.shotSpec}</p>}<dl><dt>起</dt><dd>{shot.start ?? "未填写"}</dd><dt>终</dt><dd>{shot.end ?? "未填写"}</dd>{shot.sound !== undefined && <><dt>声</dt><dd>{shot.sound}</dd></>}</dl>
      {versions.length > 0 && <div className="oh-story-shot-status">{selectedImage !== undefined && <span><CheckIcon size={12} />关键帧</span>}{selectedVideo !== undefined && <span><CheckIcon size={12} />视频</span>}</div>}<div className="oh-story-reference-links">{shot.sceneIds.length > 0 ? shot.sceneIds.map((sceneId) => <ReferenceButton updatingPaths={props.updatingPaths} key={sceneId} id={sceneId} production={props.production} documents={props.documents} onNavigate={props.onNavigate} />) : shot.source !== undefined && <ReferenceButton updatingPaths={props.updatingPaths} id={shot.source} production={props.production} documents={props.documents} onNavigate={props.onNavigate} />}{shot.references.map((id) => <ReferenceButton updatingPaths={props.updatingPaths} id={id} production={props.production} onNavigate={props.onNavigate} key={id} />)}{shot.group !== undefined && <ReferenceButton updatingPaths={props.updatingPaths} id={shot.group.id} production={props.production} onNavigate={props.onNavigate} />}</div>
      <div className="oh-story-card-actions">{shot.keyframePrompt !== undefined && <button type="button" data-quiet={selectedImage !== undefined ? "true" : undefined} disabled={props.submittingIds.has(`image:${shot.id}`)} onClick={(event) => { event.stopPropagation(); void props.onCreateJob(shot.id, "image", shot.keyframePrompt ?? ""); }}>{props.submittingIds.has(`image:${shot.id}`) ? "正在提交…" : selectedImage !== undefined ? "重新生成关键帧" : "生成关键帧"}</button>}{videoPrompt !== undefined && <button type="button" data-quiet={selectedVideo !== undefined ? "true" : undefined} disabled={props.submittingIds.has(`video:${videoTargetId}`)} onClick={(event) => { event.stopPropagation(); void props.onCreateJob(videoTargetId, "video", videoPrompt, shot.id); }}>{props.submittingIds.has(`video:${videoTargetId}`) ? "正在提交…" : selectedVideo !== undefined ? "重新生成视频" : "生成视频"}</button>}</div>{props.orderNote(`image:${shot.id}`)}{videoPrompt !== undefined && props.orderNote(`video:${videoTargetId}`, shot.id)}{versions.length > 1 && <VersionStrip targetId={shot.id} versions={versions} selectedVersionId={selected?.id} selections={props.selections} onSelectionsChange={props.onSelectionsChange} />}<details className="oh-story-card-details" onClick={(event) => { event.stopPropagation(); }}><summary>提示词与原文</summary><PromptText label="关键帧" text={shot.keyframePrompt} onEdit={editPrompt(shot, shot.keyframePrompt)} /><PromptText label="视频" text={videoPrompt} onEdit={editPrompt(shot.group?.prompt !== undefined ? shot.group : shot.motion, videoPrompt)} /><button type="button" disabled={props.updatingPaths?.includes(shot.path)} onClick={() => { props.onNavigate({ path: shot.path, offset: shot.offset, id: shot.id }); }}>查看原文</button><small>{shot.id}</small></details>
    </article>;
  })}</div></section>;
}

function AssetBoard(props: Props & {
  readonly submittingIds: ReadonlySet<string>;
  readonly orderNote: OrderNoteFor;
  readonly onCreateJob: (targetId: string, kind: "image" | "video", prompt: string) => Promise<void>;
  readonly onWriteImagePrompts: (visual: VisualToDescribe) => Promise<void>;
  readonly onPrepareMusic: (music: DramaMusicPrompt) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | "image" | "video" | "audio">("all");
  const assets = useMemo(() => deduplicateEpisodeAssets(props.production), [props.production]);
  const musicItems = props.production.music;
  const needle = query.trim().toLocaleLowerCase();
  const library = props.libraryVersions.filter((version) => (kind === "all" || effectiveMediaKind(version) === kind) && (needle === "" || `${targetDisplayName(props.production, version.targetId)} ${version.targetId} ${version.path ?? ""}`.toLocaleLowerCase().includes(needle)));
  const selectedRef = useScrollIntoView(props.selectedId);
  const referenceTarget = props.selectedId?.startsWith("SHOT-") === true ? props.selectedId : undefined;
  const episodeLabel = props.production.episodeDirectory.split("/").at(-1) ?? props.production.episodeDirectory;
  const toggleReference = (versionId: string) => {
    if (referenceTarget === undefined) return;
    const current = props.manualReferences[referenceTarget] ?? [];
    const next = current.includes(versionId) ? current.filter((id) => id !== versionId) : [...current, versionId];
    const mutable = Object.fromEntries(Object.entries(props.manualReferences).map(([target, ids]) => [target, [...ids]]));
    props.onManualReferencesChange({ ...mutable, [referenceTarget]: next });
  };
  if (assets.length === 0 && musicItems.length === 0 && props.libraryVersions.length === 0) return <section className="oh-story-assets"><MissingDocument updatingPaths={props.updatingPaths} document={`${props.production.episodeDirectory}/图片提示词.md`} documentPaths={props.production.documentPaths} what="设定" onNavigate={props.onNavigate} onDiscuss={props.onContinueInChat === undefined ? undefined : () => { props.onContinueInChat?.(undefined, `本集（${episodeLabel}）还没有角色、场景与道具的图片提示词，请帮我整理本集图片提示词文档。`); }} /></section>;
  return <section className="oh-story-assets">
    <div className="oh-story-asset-grid">{assets.map((entry) => {
      const asset = entry.asset;
      const unresolvedVisual = entry.kind === "visual";
      const prompt = entry.kind === "prompt" ? entry.asset.prompt : undefined;
      const description = entry.kind === "visual"
        ? cleanAssetDescription(entry.asset.description)
        : cleanAssetDescription(entry.asset.purpose ?? entry.asset.reference ?? entry.visual?.description);
      const versions = versionsForAssetEntry(entry, props.versions);
      const visualAssetVersions = versions.filter(isVisualMediaVersion);
      const selected = selectedVersionForTarget(asset.id, visualAssetVersions, props.selections, "image") ?? visualAssetVersions.at(-1);
      return <article
        className="oh-story-asset-card"
        role="group"
        tabIndex={0}
        aria-label={`素材 ${asset.title}`}
        ref={props.selectedId === asset.id ? selectedRef : undefined}
        data-selected={props.selectedId === asset.id || undefined}
        key={asset.id}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            props.onSelect(asset.id);
          }
        }}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest(INTERACTIVE_CARD_DESCENDANTS) !== null) return;
          props.onSelect(asset.id);
        }}
      >
        <div className="oh-story-asset-media" data-kind={asset.kind}>{selected === undefined ? <div className="oh-story-asset-placeholder" aria-hidden="true">{asset.kind === "character" ? "人" : asset.kind === "scene" ? "景" : asset.kind === "prop" ? "物" : "设"}</div> : <MediaPreview version={selected} />}<small>{ASSET_KIND_LABEL[asset.kind]}</small></div>
        <div className="oh-story-asset-head"><h3>{asset.title}</h3>{(selected !== undefined || unresolvedVisual) && <span className="oh-story-status-chip" data-status={selected !== undefined ? "ready" : "warning"}><i aria-hidden />{selected !== undefined ? "已生成" : "待写提示词"}</span>}</div>
        <p className="oh-story-asset-description">{description ?? `${ASSET_KIND_LABEL[asset.kind]}参考素材`}</p>
        <div className="oh-story-card-actions">{unresolvedVisual
          ? <button type="button" disabled={props.submittingIds.has(`prompt:${asset.id}`)} onClick={() => { void props.onWriteImagePrompts(asset); }}>{props.submittingIds.has(`prompt:${asset.id}`) ? "正在提交…" : "去写图片提示词"}</button>
          : prompt !== undefined && <button type="button" data-quiet={selected !== undefined ? "true" : undefined} disabled={props.submittingIds.has(`image:${asset.id}`)} onClick={() => { void props.onCreateJob(asset.id, "image", prompt); }}>{props.submittingIds.has(`image:${asset.id}`) ? "正在提交…" : selected !== undefined ? "重新生成" : "生成素材"}</button>}</div>
        {props.orderNote(`${unresolvedVisual ? "prompt" : "image"}:${asset.id}`)}
        {versions.length > 1 && <VersionStrip targetId={asset.id} versions={versions} selectedVersionId={selected?.id} selections={props.selections} onSelectionsChange={props.onSelectionsChange} />}
        <details className="oh-story-card-details"><summary>提示词与原文</summary><PromptText label="图片" text={prompt} onEdit={prompt === undefined ? undefined : promptEditor(props, asset, prompt)} /><button type="button" disabled={props.updatingPaths?.includes(asset.path)} onClick={() => { props.onNavigate({ path: asset.path, offset: asset.offset, id: asset.id }); }}>查看原文</button><small>{asset.id}</small></details>
      </article>;
    })}{musicItems.map((music) => {
      const versions = props.versions.filter((version) => version.targetId === music.id);
      const selected = versions.find((version) => version.id === props.selections[music.id]) ?? versions.at(-1);
      return <article
        className="oh-story-asset-card oh-story-music-card"
        role="group"
        tabIndex={0}
        aria-label={`配乐 ${music.title}`}
        ref={props.selectedId === music.id ? selectedRef : undefined}
        data-selected={props.selectedId === music.id || undefined}
        key={music.id}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            props.onSelect(music.id);
          }
        }}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest(INTERACTIVE_CARD_DESCENDANTS) !== null) return;
          props.onSelect(music.id);
        }}
      >
        <div className="oh-story-asset-media" data-kind="music">{selected === undefined ? <div className="oh-story-asset-placeholder" aria-hidden="true">乐</div> : <MediaPreview version={selected} />}<small>配乐</small></div>
        <div className="oh-story-asset-head"><h3>{music.title}</h3>{selected !== undefined && <span className="oh-story-status-chip" data-status="ready"><i aria-hidden />已生成</span>}</div>
        <p className="oh-story-asset-description">{music.purpose ?? music.mood ?? music.range ?? "成片配乐素材"}</p>
        <div className="oh-story-card-actions">{music.prompt !== undefined && <button type="button" data-quiet={selected !== undefined ? "true" : undefined} disabled={props.submittingIds.has(`music:${music.id}`)} onClick={() => { void props.onPrepareMusic(music); }}>{props.submittingIds.has(`music:${music.id}`) ? "正在提交…" : selected !== undefined ? "重新生成" : "生成素材"}</button>}</div>
        {props.orderNote(`music:${music.id}`)}
        {versions.length > 1 && <VersionStrip targetId={music.id} versions={versions} selectedVersionId={selected?.id} selections={props.selections} onSelectionsChange={props.onSelectionsChange} />}
        <details className="oh-story-card-details"><summary>提示词与原文</summary><PromptText label="配乐" text={music.prompt} />{music.range !== undefined && <PromptText label="区间" text={music.range} />}<button type="button" disabled={props.updatingPaths?.includes(music.path)} onClick={() => { props.onNavigate({ path: music.path, offset: music.offset, id: music.id }); }}>查看原文</button><small>{music.id}</small></details>
      </article>;
    })}</div>
    <div className="oh-story-media-library"><header><div><strong>项目媒体库</strong><span>{library.length}/{props.libraryVersions.length} 项 · 可跨集复用</span></div><div><input aria-label="搜索项目媒体" value={query} placeholder="搜索名称或文件" onChange={(event) => { setQuery(event.target.value); }} /><select aria-label="筛选媒体类型" value={kind} onChange={(event) => { setKind(event.target.value as typeof kind); }}><option value="all">全部</option><option value="image">图片</option><option value="video">视频</option><option value="audio">音频</option></select></div></header>
      {referenceTarget !== undefined && <p className="oh-story-projection-note">{`可以选下面的图片，作为「${targetDisplayName(props.production, referenceTarget)}」的参考。`}</p>}
      <div className="oh-story-media-library-grid">{library.map((version) => { const selected = referenceTarget !== undefined && (props.manualReferences[referenceTarget] ?? []).includes(version.id); const label = mediaLibraryDisplayName(props.production, version); const siblings = props.libraryVersions.filter((item) => item.targetId === version.targetId && mediaLibraryDisplayName(props.production, item) === label); return <article key={version.id}><MediaPreview version={version} interactive={isAudioMediaVersion(version)} /><strong title={version.path ?? label}>{label}{siblings.length > 1 && ` V${String(siblings.indexOf(version) + 1)}`}</strong><footer>{version.path !== undefined && <button type="button" onClick={() => { props.onOpenMedia(version.path!); }}>打开文件</button>}{referenceTarget !== undefined && effectiveMediaKind(version) === "image" && <button type="button" aria-pressed={selected} aria-label={`${selected ? "取消" : "设为"} ${targetDisplayName(props.production, referenceTarget)} 的参考`} onClick={() => { toggleReference(version.id); }}>{selected ? "已用作参考" : "用作参考"}</button>}</footer></article>; })}</div>
    </div>
  </section>;
}

function TaskBoard({ production, jobs, queue, sessionRunning, mediaRuns, onStopMediaRun, onCancel, onRemoveQueued, onWithdraw, onOpenChat, onRefresh, onContinueInChat, onSectionChange }: {
  readonly production: DramaEpisodeProduction;
  readonly jobs: readonly ProductionJob[];
  readonly queue: readonly ProductionQueueEntry[];
  readonly sessionRunning: boolean;
  readonly mediaRuns: readonly MediaRun[];
  readonly onStopMediaRun: (jobId: string) => Promise<void>;
  readonly onCancel: (job: ProductionJob) => Promise<void>;
  readonly onRemoveQueued: (job: ProductionJob, itemId: string) => Promise<void>;
  readonly onWithdraw: (job: ProductionJob) => void;
  readonly onOpenChat?: (() => void) | undefined;
  readonly onRefresh: () => void;
  readonly onContinueInChat?: ((targetId?: string, prompt?: string) => void) | undefined;
  readonly onSectionChange: (section: DramaProductionSection) => void;
}) {
  const activeJobId = activeProductionJobId(jobs, queue, sessionRunning);
  if (jobs.length === 0) return <section className="oh-story-create-empty">
    <span className="oh-story-create-icon" aria-hidden="true"><ClapperIcon size={22} /></span>
    <h2>本次会话暂无进行中的生成任务</h2>
    <p>已生成的画面在分镜和设定里。发起生成后，进度会显示在这里。</p>
    <button type="button" className="oh-story-create-primary" onClick={() => { onSectionChange("shots"); }}>去分镜生成</button>
  </section>;
  return <section className="oh-story-task-board">
    <p className="oh-story-board-hint">在对话里看过参数和费用，确认后才会开始生成。已生成的画面在分镜和设定里。</p>
    {[...jobs].reverse().map((job) => {
      const queued = queuedItemForJob(job.id, queue);
      const displayStatus = PRODUCTION_STATUS_LABELS[queued === undefined ? job.status : "pending"];
      const targetName = targetDisplayName(production, job.targetId);
      const needsRecovery = job.status === "failed" || job.status === "dispatched_unknown";
      const run = job.status === "running" ? generatingRun(job, jobs, mediaRuns) : undefined;
      return <article key={job.id} data-job-id={job.id} data-status={job.status}><header><strong>{targetName}</strong><span>{JOB_KIND_LABEL[job.kind]}</span><span>{displayStatus}</span></header><div className="oh-story-task-progress"><i style={{ width: `${String(job.progress)}%` }} /></div><details><summary>提示词与原文</summary><p>{job.targetId}</p><p>任务：{job.id}</p><p>{job.prompt}</p></details>{job.expectedOutputs > 1 && <small>{job.completedOutputs}/{job.expectedOutputs} 个结果</small>}{job.error !== undefined && <div className="oh-story-error">{job.error}</div>}{job.output !== undefined && <MediaPreview version={job.output} />}<footer>{queued !== undefined && jobUnfinished(job) && <button type="button" onClick={() => { void onRemoveQueued(job, queued.id); }}>从排队中取出</button>}{run !== undefined
        ? namesJob(run, job.id)
          ? <ConfirmButton label={run.status === "stopping" ? "正在停止…" : "停止本机任务"} confirmLabel="确认停止（可能已计费）" disabled={run.status === "stopping"} hint="本机不再提交和等待；供应商已接的单不能撤回，仍可能计费" onConfirm={() => { void onStopMediaRun(run.jobId); }} />
          : <small>后台有生成任务在运行，工作台认不出是不是这一项。要停止，请先在对话区的后台任务里核对。</small>
        : activeJobId === job.id && <button type="button" onClick={() => { void onCancel(job); }}>停止当前生成</button>}{queued === undefined && job.status === "awaiting_confirmation" && <>
          <button type="button" onClick={() => { onWithdraw(job); }}>取消</button>
          {onOpenChat !== undefined && <button type="button" onClick={onOpenChat}>去对话回复</button>}
        </>}{needsRecovery && <button type="button" onClick={onRefresh}>刷新核对</button>}{needsRecovery && onContinueInChat !== undefined && <button type="button" onClick={() => { onContinueInChat(undefined, `请帮我检查「${targetName}」（任务 ${job.id}）的生成状态或失败原因${job.error === undefined ? "" : `：${job.error}`}。`); }}>去对话查看</button>}</footer></article>;
    })}
  </section>;
}

/** Speaks a `sequenceIssues` line in the creator's terms: the row number and shot name instead of its id. */
export function sequenceIssueText(issue: string, sequence: readonly ProductionSequenceItem[], production: DramaEpisodeProduction | undefined): string {
  const index = sequence.findIndex((item) => issue.startsWith(`${item.shotId} `));
  const shotId = sequence[index]?.shotId;
  if (shotId === undefined) return issue;
  const reason = issue.includes("缺少") ? "还没有画面" : issue.includes("不可用") ? "选用的素材已不在，请重新选择" : "素材文件读不到";
  return `镜 ${String(index + 1).padStart(2, "0")} ${targetDisplayName(production, shotId)}：${reason}`;
}

export function SequenceBoard(props: Pick<Props, "jobs" | "sequence" | "versions" | "onSequenceChange"> & Partial<Pick<Props, "onSelect" | "onSectionChange">> & {
  readonly documents?: Readonly<Record<string, string>> | undefined;
  readonly libraryVersions?: readonly DramaMediaVersion[] | undefined;
  readonly selections?: Readonly<Record<string, string>> | undefined;
  readonly onOpenMedia?: ((path: string) => void) | undefined;
  readonly production?: DramaEpisodeProduction;
  readonly episodeDirectory?: string;
  /** The order for a cut is being sent. */
  readonly submitting?: boolean | undefined;
  readonly orderNote?: OrderNoteFor | undefined;
  readonly onCompose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [selectedCutIndex, setSelectedCutIndex] = useState<number | undefined>(undefined);

  const composing = props.submitting === true || compositionInFlight(props.jobs);
  const scopedVersions = props.versions.filter((version): version is ProductionMediaVersion => isVisualMediaVersion(version) && (props.episodeDirectory === undefined || mediaBelongsToEpisode(version.path, props.episodeDirectory)));
  const groupVideoIds = useMemo(
    () => new Set(scopedVersions.filter((version) => version.kind === "video" && version.targetId.startsWith("GROUP-")).map((version) => version.id)),
    [scopedVersions]
  );
  const assembledCut = findAssembledCut(props.versions, props.libraryVersions, props.episodeDirectory);
  const issues = sequenceIssues(props.sequence, scopedVersions, props.episodeDirectory).map((issue) => sequenceIssueText(issue, props.sequence, props.production));
  const versionById = new Map(scopedVersions.map((version) => [version.id, version]));

  const timeline = useMemo(
    () => buildSequenceTimeline(props.production, props.sequence, props.documents, props.episodeDirectory),
    [props.documents, props.episodeDirectory, props.production, props.sequence]
  );

  const totalDuration = timeline.totalSeconds > 0
    ? timeline.totalSeconds
    : videoDuration > 0 ? videoDuration : 0;

  const activeCutIndex = useMemo(() => {
    if (timeline.cuts.length === 0) return undefined;
    if (currentTime > 0) {
      const found = timeline.cuts.findIndex((cut) => currentTime >= cut.startSeconds && currentTime < cut.startSeconds + cut.durationSeconds);
      if (found >= 0) return found;
      if (currentTime >= totalDuration) return timeline.cuts.length - 1;
    }
    return selectedCutIndex;
  }, [currentTime, selectedCutIndex, timeline.cuts, totalDuration]);

  const activeCut = activeCutIndex === undefined ? undefined : timeline.cuts[activeCutIndex];
  const activeShotIds = useMemo(() => new Set(activeCut?.shotIds ?? []), [activeCut]);

  const seekTimeline = useCallback((targetSeconds: number, cutIdx?: number) => {
    const clamped = Math.max(0, totalDuration > 0 ? Math.min(totalDuration, targetSeconds) : targetSeconds);
    setCurrentTime(clamped);
    if (cutIdx !== undefined) setSelectedCutIndex(cutIdx);
    const video = videoRef.current;
    if (video !== null) {
      const videoTarget = Number.isFinite(video.duration) && video.duration > 0
        ? Math.min(video.duration, clamped)
        : clamped;
      video.currentTime = videoTarget;
    }
  }, [totalDuration]);

  const move = (index: number, delta: number) => {
    const source = props.sequence[index];
    const target = props.sequence[index + delta];
    if (source !== undefined && target !== undefined) props.onSequenceChange(reorderSequence(props.sequence, index, index + delta));
  };
  const chooseSource = (shotId: string, sourceVersionId: string) => {
    props.onSequenceChange(props.sequence.map((item) => item.shotId !== shotId
      ? item
      : sourceVersionId === "" ? { shotId: item.shotId, versionId: item.versionId } : { ...item, sourceVersionId, versionId: sourceVersionId }));
  };

  const shotById = useMemo(
    () => new Map((props.production?.shots ?? []).map((shot) => [shot.id, shot] as const)),
    [props.production?.shots]
  );
  const aspect = parseEpisodeAspect(props.documents, props.episodeDirectory ?? props.production?.episodeDirectory ?? "");

  const timelineWidget = timeline.cuts.length > 0 && totalDuration > 0
    ? <SequenceTimeline
        timeline={timeline}
        totalDuration={totalDuration}
        currentTime={currentTime}
        activeCutIndex={activeCutIndex}
        onSeek={seekTimeline}
      />
    : null;

  if (props.sequence.length === 0 && assembledCut === undefined && timelineWidget === null) return <section className="oh-story-create-empty">
    <span className="oh-story-create-icon" aria-hidden="true"><ClapperIcon size={22} /></span>
    <h2>还没有镜头</h2>
    <p>分镜写好后，镜头会按顺序排在这里，画面齐了就能合成成片。</p>
    {props.onSectionChange !== undefined && <button type="button" className="oh-story-create-primary" onClick={() => { props.onSectionChange?.("shots"); }}>去分镜</button>}
  </section>;

  return <section className="oh-story-sequence">
    {assembledCut !== undefined
      ? <div className="oh-story-sequence-cut" data-aspect={aspect} aria-label="已合成成片预览">
          <header className="oh-story-sequence-cut-head">
            <div><strong>最新成片</strong><span>{assembledCut.path?.split("/").at(-1) ?? "成片.mp4"}</span></div>
            {assembledCut.path !== undefined && props.onOpenMedia !== undefined && <button type="button" onClick={() => { props.onOpenMedia?.(assembledCut.path!); }}>打开文件</button>}
          </header>
          <video
            ref={videoRef}
            className="oh-story-sequence-cut-player"
            src={assembledCut.url}
            controls
            preload="metadata"
            onLoadedMetadata={(event) => {
              const dur = event.currentTarget.duration;
              if (Number.isFinite(dur) && dur > 0) setVideoDuration(dur);
            }}
            onTimeUpdate={(event) => { setCurrentTime(event.currentTarget.currentTime); }}
            onSeeked={(event) => { setCurrentTime(event.currentTarget.currentTime); }}
          />
          {timelineWidget}
        </div>
      : timelineWidget !== null && <div className="oh-story-sequence-cut oh-story-sequence-timeline-only">{timelineWidget}</div>}
    <div className="oh-story-sequence-summary"><strong>{props.sequence.length} 个镜头</strong><span>{composing ? "成片任务进行中" : props.sequence.length < 2 ? "至少需要 2 个镜头才可合成成片" : issues.length === 0 ? "已可合成" : `还差 ${String(issues.length)} 个镜头的画面`}</span><button type="button" disabled={composing || issues.length > 0 || props.sequence.length < 2} title={composing ? "成片任务进行中" : props.sequence.length < 2 ? "至少需要 2 个镜头才可合成成片" : issues.length > 0 ? issues[0] : "按当前顺序合成成片"} onClick={props.onCompose}>合成成片</button></div>
    {props.orderNote?.("composition")}
    {issues.length > 0 && <ul className="oh-story-sequence-issues">{issues.slice(0, 3).map((issue) => <li key={issue}>{issue}</li>)}{issues.length > 3 && <li>另有 {issues.length - 3} 个镜头，见下方列表</li>}</ul>}
    <ol>{props.sequence.map((item, index) => {
      const version = item.versionId === undefined ? undefined : versionById.get(item.versionId);
      const choices = scopedVersions.filter((candidate) => candidate.path !== undefined && sequenceSourceEligible(item.shotId, candidate));
      const explicitMissing = item.sourceVersionId !== undefined && !choices.some((choice) => choice.id === item.sourceVersionId);
      const shot = shotById.get(item.shotId);
      const shotKeyframe = shot !== undefined && version !== undefined && (isSharedGroupVideo(shot, version) || groupVideoIds.has(version.id))
        ? selectShotVersion(shot, scopedVersions, props.selections ?? {}, "image")
        : undefined;
      const thumbnailVersion = shotKeyframe ?? version;
      const shotName = targetDisplayName(props.production, item.shotId);
      const rowCutIndex = timeline.cuts.findIndex((cut) => cut.shotIds.includes(item.shotId));
      const rowCut = rowCutIndex >= 0 ? timeline.cuts[rowCutIndex] : undefined;
      const rowActive = activeShotIds.has(item.shotId) || (activeCutIndex !== undefined && rowCutIndex === activeCutIndex);
      return <li
        key={item.shotId}
        data-shot-id={item.shotId}
        data-active={rowActive ? "true" : undefined}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest(INTERACTIVE_CARD_DESCENDANTS) !== null) return;
          if (rowCut !== undefined) seekTimeline(rowCut.startSeconds, rowCutIndex);
        }}
      >
        <span>{String(index + 1).padStart(2, "0")}</span>
        {thumbnailVersion === undefined ? <div className="oh-story-sequence-missing">还没有画面</div> : <MediaPreview version={thumbnailVersion} interactive={false} />}
        <div className="oh-story-sequence-main">
          <div className="oh-story-sequence-meta">
            <strong title={item.shotId}>{shotName}</strong>
            {shot?.durationSeconds !== undefined && <span className="oh-story-sequence-badge">{shot.durationSeconds}s</span>}
            {rowCut !== undefined && timeline.source === "cutlist" && <span className="oh-story-sequence-badge oh-story-sequence-cut-badge">CUT {rowCut.label}</span>}
          </div>
          <div className="oh-story-sequence-pick">
            {version === undefined && !explicitMissing && <button type="button" className="oh-story-sequence-generate" aria-label={`去分镜生成 ${shotName}`} onClick={() => { props.onSelect?.(item.shotId); props.onSectionChange?.("shots"); }}>去分镜生成</button>}
            {(choices.length > 0 || explicitMissing) && <select aria-label={`选择 ${shotName} 成片素材`} title={version?.path} value={item.sourceVersionId ?? ""} onChange={(event) => { chooseSource(item.shotId, event.target.value); }}>
            <option value="">自动（视频优先）</option>
            {explicitMissing && <option value={item.sourceVersionId} disabled>已选素材不可用</option>}
            {choices.map((choice) => {
              // Own versions carry the V-numbers of the version strip in 分镜; a borrowed still keeps the name of what it shows.
              const own = choice.targetId === item.shotId;
              const siblings = own && shot !== undefined ? versionsForShot(shot, props.versions) : props.versions.filter((candidate) => candidate.targetId === choice.targetId);
              const number = own || siblings.length > 1 ? ` V${String(siblings.findIndex((candidate) => candidate.id === choice.id) + 1)}` : "";
              return <option value={choice.id} title={choice.path} key={choice.id}>{`${own ? "" : `${targetDisplayName(props.production, choice.targetId)} · `}${choice.kind === "video" ? "视频" : "静帧"}${number}`}</option>;
            })}
          </select>}
          </div>
        </div>
        <div className="oh-story-sequence-move">
          <button type="button" aria-label={`上移 ${shotName}`} disabled={index === 0} onClick={() => { move(index, -1); }}><ChevronUpIcon /></button>
          <button type="button" aria-label={`下移 ${shotName}`} disabled={index === props.sequence.length - 1} onClick={() => { move(index, 1); }}><ChevronDownIcon /></button>
        </div>
      </li>;
    })}</ol>
  </section>;
}

function SequenceTimeline({ timeline, totalDuration, currentTime, activeCutIndex, onSeek }: {
  readonly timeline: SequenceTimelineModel;
  readonly totalDuration: number;
  readonly currentTime: number;
  readonly activeCutIndex: number | undefined;
  readonly onSeek: (seconds: number, cutIndex?: number) => void;
}) {
  const safeTotal = Math.max(totalDuration, 0.1);
  const pctOf = (seconds: number): string => `${String(Math.max(0, Math.min(100, (seconds / safeTotal) * 100)))}%`;
  const progress = Math.max(0, Math.min(1, currentTime / safeTotal));
  const step = safeTotal > 120 ? 20 : safeTotal > 60 ? 10 : safeTotal > 20 ? 5 : 2;
  const ticks: number[] = [];
  for (let t = 0; t <= safeTotal + 0.01; t += step) ticks.push(Math.min(safeTotal, t));
  const shownCut = activeCutIndex === undefined ? timeline.cuts[0] : timeline.cuts[activeCutIndex];

  return <div className="oh-story-timeline" role="region" aria-label="成片多轨时间轴">
    <div className="oh-story-timeline-header">
      <span className="oh-story-timeline-now">
        {shownCut !== undefined ? `${timeline.source === "cutlist" ? "CUT" : "镜"} ${shownCut.label} · ${shownCut.title}` : "时间轴"}
      </span>
      <span className="oh-story-timeline-clock">
        <em>{formatClock(currentTime)} / {formatClock(safeTotal)}</em>
        <small>{timeline.source === "cutlist" ? `剪辑单 · ${String(timeline.cuts.length)} 段` : `镜头序列 · ${String(timeline.cuts.length)} 镜`}</small>
      </span>
    </div>
    <div className="oh-story-tl-scroll">
      <div className="oh-story-timeline-tracks oh-story-tl-canvas">
      <div className="oh-story-tl-row oh-story-tl-ruler-row" aria-hidden="true">
        <span className="oh-story-tl-label" />
        <div className="oh-story-tl-ruler">
          {ticks.map((tick, idx) => <span key={`${String(tick)}-${String(idx)}`} style={{ left: pctOf(tick) }}>{formatClock(tick)}</span>)}
        </div>
      </div>

      <div className="oh-story-tl-row">
        <span className="oh-story-tl-label">画面</span>
        <div className="oh-story-tl-track">
          {timeline.cuts.map((cut, idx) => {
            const share = cut.durationSeconds / safeTotal;
            const active = activeCutIndex === idx;
            return <button
              key={cut.id}
              type="button"
              className="oh-story-tl-cut"
              data-cut-id={cut.id}
              data-active={active ? "true" : undefined}
              data-alt={idx % 2 === 1 ? "true" : undefined}
              data-tight={share < 0.018 ? "true" : undefined}
              style={{ left: pctOf(cut.startSeconds), width: `max(3px, calc(${pctOf(cut.durationSeconds)} - 2px))` }}
              title={`${cut.label} · ${cut.title} · ${formatClock(cut.startSeconds)} (${String(Number(cut.durationSeconds.toFixed(1)))}s)`}
              aria-label={`跳转到片段 ${cut.label} ${cut.title}`}
              aria-pressed={active}
              onClick={() => { onSeek(cut.startSeconds, idx); }}
            >{cut.label}</button>;
          })}
        </div>
      </div>

      {timeline.subtitles.length > 0 && <div className="oh-story-tl-row">
        <span className="oh-story-tl-label">台词</span>
        <div className="oh-story-tl-track">
          {timeline.subtitles.map((sub) => {
            const dur = Math.max(0.1, sub.endSeconds - sub.startSeconds);
            const share = dur / safeTotal;
            return <button
              key={sub.id}
              type="button"
              className="oh-story-tl-sub"
              data-tight={share < 0.015 ? "true" : undefined}
              style={{ left: pctOf(sub.startSeconds), width: `max(4px, calc(${pctOf(dur)} - 2px))` }}
              title={`${formatClock(sub.startSeconds)}–${formatClock(sub.endSeconds)} · ${sub.text}`}
              aria-label={`台词 ${sub.text}`}
              onClick={() => { onSeek(sub.startSeconds, sub.cutIndex); }}
            >{sub.text}</button>;
          })}
        </div>
      </div>}

      {timeline.audioCues.length > 0 && <div className="oh-story-tl-row">
        <span className="oh-story-tl-label">音频</span>
        <div className="oh-story-tl-track">
          {timeline.audioCues.map((cue) => {
            const dur = Math.max(0.2, cue.endSeconds - cue.startSeconds);
            const share = dur / safeTotal;
            return <button
              key={cue.id}
              type="button"
              className="oh-story-tl-audio"
              data-kind={cue.kind}
              data-tight={share < 0.02 ? "true" : undefined}
              style={{ left: pctOf(cue.startSeconds), width: `max(5px, calc(${pctOf(dur)} - 2px))` }}
              title={`${cue.kind === "bgm" ? "配乐" : cue.kind === "voice" ? "配音" : cue.kind === "sfx" ? "音效" : "原声"} · ${cue.label}`}
              aria-label={`音频 ${cue.label}`}
              onClick={() => { onSeek(cue.startSeconds); }}
            >{cue.label}</button>;
          })}
        </div>
      </div>}

      <div
        className="oh-story-tl-playhead"
        aria-hidden="true"
        style={{ left: `calc(var(--tl-label-width, 46px) + (100% - var(--tl-label-width, 46px)) * ${String(progress)})` }}
      />
      </div>
    </div>
  </div>;
}

/** Scroll the card an Agent focus_target selected into view; without it the tab switches but the card stays off-screen. */
function useScrollIntoView(selectedId: string | undefined) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: "nearest" }); }, [selectedId]);
  return ref;
}

/** Opens the document a prompt is written in, with the cursor at the prompt. Undefined while there is none to edit, or the Agent writes it. */
function promptEditor({ documents, updatingPaths, onNavigate }: Pick<Props, "documents" | "updatingPaths" | "onNavigate">, entry: DramaDocumentTarget | undefined, prompt: string | undefined): (() => void) | undefined {
  const [first] = prompt?.trim().split("\n") ?? [];
  if (entry === undefined || first === undefined || first === "" || updatingPaths?.includes(entry.path) === true) return undefined;
  const text = documents?.[entry.path] ?? "";
  // The words can stand in the heading too; the quoted line is the prompt.
  const quoted = text.indexOf(`> ${first}`, entry.offset);
  const at = quoted < 0 ? text.indexOf(first, entry.offset) : quoted + 2;
  return () => { onNavigate({ path: entry.path, offset: at < 0 ? entry.offset : at, id: entry.id }); };
}

function PromptText({ label, text, onEdit }: { readonly label: string; readonly text: string | undefined; readonly onEdit?: (() => void) | undefined }) {
  return <><strong>{label}{onEdit !== undefined && <button type="button" aria-label={`改${label}提示词`} onClick={onEdit}>改提示词</button>}</strong><p>{text?.trim() || "还没有提示词"}</p></>;
}

function MissingDocument({ document, documentPaths, what, onNavigate, onDiscuss, updatingPaths }: {
  readonly updatingPaths?: readonly string[] | undefined;
  readonly document: string;
  readonly documentPaths: readonly string[];
  readonly what: string;
  readonly onNavigate: (target: DramaDocumentTarget) => void;
  readonly onDiscuss?: (() => void) | undefined;
}) {
  const present = documentPaths.includes(document);
  const fileName = document.split("/").at(-1) ?? document;
  return <div className="oh-story-production-empty">
    <strong>还没有可展示的{what}</strong>
    <p>{present
      ? `${fileName} 已存在，但还没有整理出可展示条目。可以先打开文稿核对标题格式。`
      : `本集还没有「${fileName}」。可以先在对话里让 AI 帮你整理，完成后这里会自动出现。`}</p>
    {present
      ? <button type="button" disabled={updatingPaths?.includes(document)} onClick={() => { onNavigate({ path: document, offset: 0, id: document }); }}>打开 {fileName}</button>
      : onDiscuss !== undefined && <button type="button" onClick={onDiscuss}>去对话整理{what}</button>}
  </div>;
}

function ReferenceButton({ id, production, documents, onNavigate, updatingPaths }: { readonly updatingPaths?: readonly string[] | undefined; readonly id: string; readonly production: DramaEpisodeProduction; readonly documents?: Readonly<Record<string, string>> | undefined; readonly onNavigate: (target: DramaDocumentTarget) => void }) { const target = production.targets.get(id); const name = targetDisplayName(production, id, documents); return <button type="button" title={id} disabled={target === undefined || updatingPaths?.includes(target.path)} onClick={(event) => { event.stopPropagation(); if (target !== undefined) onNavigate(target); }}>{name === id ? "关联原文" : name}</button>; }
function MediaPreview({ version, interactive = true }: { readonly version: DramaMediaVersion; readonly interactive?: boolean }) {
  if (isAudioMediaVersion(version)) {
    return <audio className="oh-story-media-preview oh-story-audio-preview" src={version.url} controls={interactive} preload="metadata" />;
  }
  return version.kind === "image" ? <img className="oh-story-media-preview" src={version.url} alt={version.targetId} loading="lazy" /> : <video className="oh-story-media-preview" src={version.url} controls={interactive} muted={!interactive} preload="metadata" />;
}
function VersionStrip({ targetId, versions, selectedVersionId, selections, onSelectionsChange }: { readonly targetId: string; readonly versions: readonly DramaMediaVersion[]; readonly selectedVersionId?: string | undefined; readonly selections: Readonly<Record<string, string>>; readonly onSelectionsChange: (value: Record<string, string>) => void }) { const selected = selectedVersionId ?? versions.find((version) => version.id === selections[targetId])?.id ?? versions.at(-1)?.id; return <div className="oh-story-version-strip" aria-label={`${targetId} 成果版本`}>{versions.map((version, index) => <button type="button" aria-pressed={version.id === selected} aria-label={`选择 ${targetId} 版本 ${String(index + 1)}`} data-selected={version.id === selected || undefined} key={version.id} onClick={(event) => { event.stopPropagation(); onSelectionsChange({ ...selections, [targetId]: version.id }); }}><MediaPreview version={version} interactive={false} /><span>V{String(index + 1)}</span></button>)}</div>; }
