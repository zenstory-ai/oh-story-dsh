import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref } from "react";
import { EPISODE_DOCUMENTS } from "../creative-paths.js";
// Type-only: erased from the browser bundle, but a modality added to the host registry
// without a label below becomes a type error instead of an unlabelled chip.
import type { DramaAdapterOptionalEnvStatus, DramaAdapterStatus } from "../drama-adapters.js";
import {
  cleanAssetDescription,
  deduplicateEpisodeAssets,
  parseCutList,
  parseEpisodeAspect,
  parseEpisodeTitle,
  parseScreenplayScenes,
  productionCompleteness,
  targetDisplayName,
  type DramaAssetKind,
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
import { copyText } from "./copy-text.js";
import { errorText, message, pluralMessage, useI18n, type I18n, type Message, type PlainKey, type UiText } from "./i18n.js";
import { generationServiceMissing, ServiceNote, type GenerationModality, type OrderNoteFor } from "./drama-service-note.js";
import { documentTitle } from "./file-tree.js";
import { DRAMA_MEDIA_SERVICES, readyServices } from "./media-service-catalog.js";
import { MediaServiceList, MediaServicesHelp } from "./media-services.js";
import { holdsUnsavedSetting, useMediaSettingsRefresh } from "./media-setting-editor.js";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, ClapperIcon, CloseIcon } from "./workbench-icons.js";
import { endpoint, handleTabKey, onEscape } from "./workbench-ui.js";

export { cleanAssetDescription, targetDisplayName };
import type { CanvasViewport } from "./canvas-viewport.js";
import { isAudioMediaVersion, ProductionCanvas, type DramaMediaVersion } from "./production-canvas.js";
import { agreedToRepeat, OrderQuestion, type OrderAnswers } from "./order-question.js";
import { checkOrder, generatingRun, namesJob, orderQuestion, type UnseenJob } from "./production-media-runs.js";
import { documentsRead, nativeBatchPrompt, nativeCompositionPrompt, nativeMusicProductionPrompt, nativeProductionPrompt, nativeVisualImagePromptRequest } from "./production-prompts.js";
import { activeProductionJobId, cancelJob, compositionInFlight, createPendingJob, jobUnfinished, mediaBelongsToEpisode, PRODUCTION_STATUS_LABELS, queuedItemForJob, reconcileProductionJobs, reconcileSequence, referencesForTarget, reorderSequence, sequenceIssues, sequenceSourceEligible, selectedVersionForTarget, type CanvasPoint, type ProductionJob, type ProductionMediaVersion, type ProductionQueueEntry, type ProductionSequenceItem, type SequenceIssue } from "./production-runtime.js";
import { useStableCallback } from "./use-stable-callback.js";

export type { DramaMediaVersion };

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
  /** Documents that exist but were not read yet, so `production` lacks what they hold. */
  readonly unreadPaths?: readonly string[] | undefined;
  /** The text of each document, by path, whose changes are not on disk. The views show it; the Agent cannot. */
  readonly unsaved?: Readonly<Record<string, string>> | undefined;
  /** Saves one document; the text that is on disk by then, or undefined when it did not get there. */
  readonly onSaveDocument?: ((path: string) => Promise<string | undefined>) | undefined;
  readonly cutListError?: UiText | undefined;
  readonly documentError?: UiText | undefined;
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

const SECTION_LABELS: Readonly<Record<DramaProductionSection, PlainKey>> = {
  overview: "drama.overview",
  assets: "drama.design",
  shots: "drama.storyboard",
  sequence: "drama.finalCut",
  canvas: "drama.canvas",
  tasks: "drama.jobs"
};
const PRIMARY_SECTIONS: readonly DramaProductionSection[] = ["overview", "assets", "shots", "sequence", "canvas"];
type CardKind = DramaAssetKind | "music";
const CARD_LABELS: Readonly<Record<CardKind, PlainKey>> = {
  character: "drama.asset.character", scene: "drama.asset.location", prop: "drama.asset.prop", state: "drama.asset.state", unknown: "drama.design", music: "drama.music"
};
/** One character that stands in for a missing picture. */
const CARD_MARKS: Readonly<Record<CardKind, PlainKey>> = {
  character: "drama.asset.character.mark", scene: "drama.asset.location.mark", prop: "drama.asset.prop.mark", state: "drama.design.mark", unknown: "drama.design.mark", music: "drama.music.mark"
};
/** What a card says while the documents do not describe it. */
const CARD_DESCRIPTIONS: Readonly<Record<CardKind, PlainKey>> = {
  character: "drama.asset.character.material", scene: "drama.asset.location.material", prop: "drama.asset.prop.material", state: "drama.asset.state.material", unknown: "drama.design.material", music: "drama.music.material"
};
const JOB_KIND_LABELS: Readonly<Record<ProductionJob["kind"], PlainKey>> = { image: "drama.image", video: "drama.video", composition: "drama.finalCut" };
const SERVICE_MISSING: Readonly<Record<GenerationModality, PlainKey>> = {
  image: "drama.service.missing.image", video: "drama.service.missing.video", music: "drama.service.missing.music"
};
const PREPARE_ONLY: Readonly<Record<GenerationModality, PlainKey>> = {
  image: "drama.next.prepareOnly.image", video: "drama.next.prepareOnly.video", music: "drama.next.prepareOnly.music"
};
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
  /** `subject` is the shot's name, or the number of those in a batch. */
  | { readonly subject: UiText | number; readonly unseen: readonly UnseenJob[] }
  | { readonly unsaved: readonly string[] };
type AskedOrder = OrderDoubt & {
  readonly episode: string;
  readonly order: Order;
  /** What the creator has already answered about it. */
  readonly answers: OrderAnswers;
};
/** What follows once the Agent has prepared an order. */
const whatNext = (kind: GenerationModality, missingService: boolean): Message => message(missingService ? PREPARE_ONLY[kind] : "drama.next.confirm");
/** What to say in place of what the episode's documents called `names` hold, while one of them was not read yet: that nothing is there would be untrue. */
function unreadNote({ t }: I18n, { production, unreadPaths, documentError }: Pick<Props, "production" | "unreadPaths" | "documentError">, ...names: readonly string[]): string | undefined {
  return names.some((name) => unreadPaths?.includes(`${production.episodeDirectory}/${name}`) === true)
    ? t(documentError === undefined ? "drama.reading" : "drama.unreadable")
    : undefined;
}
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

export function formatAudioTrackLabel(raw: string): string {
  const trimmed = raw.trim();
  const unwrapped = trimmed.replace(/^保留原声\s*[（(](.+)[）)]$/u, "$1").trim();
  return unwrapped === "" ? trimmed : unwrapped;
}

function mediaLibraryDisplayName(production: DramaEpisodeProduction, version: DramaMediaVersion): UiText {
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

export function productionCanvasAvailable(production: DramaEpisodeProduction, documents: Readonly<Record<string, string>> | undefined): boolean {
  const screenplay = documents?.[`${production.episodeDirectory}/剧本.md`]?.trim();
  return production.shots.length + production.assets.length + production.visualAssets.length > 0 || (screenplay !== undefined && screenplay !== "");
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  return `${String(Math.floor(safe / 60))}:${String(safe % 60).padStart(2, "0")}`;
}

function formatDurationShort({ t }: I18n, seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds >= 60) return formatClock(seconds);
  return t("drama.seconds", { seconds: Number(seconds.toFixed(1)) });
}

const twoDigits = (value: number): string => String(value).padStart(2, "0");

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
      title: shot?.title ?? item.shotId,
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

/** The optional variables that name a model. Without one, every job has to name its own. */
function modelEnvVars(adapter: DramaAdapterPreflightStatus): readonly DramaAdapterOptionalEnvStatus[] {
  return (adapter.optionalEnv ?? []).filter((item) => /MODEL/u.test(item.name));
}

/**
 * DeepSeek writes the prompts; the pictures, videos, speech and music come from
 * provider APIs that the produce Skill calls. Nothing in the conversation says so,
 * and the keys live in the host environment, so the 生产 view states it up front —
 * as one compact status pill per concern, with the detail one click away.
 */
export function ProductionStatus({ sessionId, diagnostics, updatingPaths, onNavigate, initialPreflight, initialOpen = false, inline = false, hasGeneratedMedia = false, openRequest = 0 }: {
  readonly sessionId: string;
  readonly diagnostics: DramaEpisodeProduction["diagnostics"];
  readonly updatingPaths?: readonly string[] | undefined;
  readonly onNavigate: (target: DramaDocumentTarget) => void;
  readonly initialPreflight?: DramaPreflight | "failed" | undefined;
  readonly initialOpen?: boolean | undefined;
  readonly inline?: boolean | undefined;
  readonly hasGeneratedMedia?: boolean | undefined;
  /** Counts the requests to open the panel from elsewhere, such as 去连接 beside a generate button. */
  readonly openRequest?: number | undefined;
}) {
  const { t, plural, text, rich, list } = useI18n();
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
      if (statusRef.current !== null && event.target instanceof Node && !statusRef.current.contains(event.target) && !holdsUnsavedSetting(statusRef.current)) {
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
    void copyText(path).then((copied) => {
      setCopyState(copied ? "copied" : "failed");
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
  const detailSummary = preflight === "failed" ? t("drama.details.checkFailed")
    : protocolErrors > 0 ? plural("drama.details.errors", protocolErrors)
      : !hasGeneratedMedia && diagnostics.length > 0 ? plural("drama.details.warnings", diagnostics.length)
        : typeof preflight !== "object" ? undefined
          : !preflight.python.ok || !preflight.adapterConfig.ok ? t("drama.details.incomplete")
            : configured === total ? t("drama.details.ready")
              : anyConfigured ? t("drama.details.partial") : hasGeneratedMedia ? undefined : t("drama.details.noService");
  const devAdapterHints = typeof preflight === "object"
    ? preflight.adapters.flatMap((adapter) => {
      const { label } = adapter;
      const hints: string[] = [];
      if (!adapter.configured && adapter.missing.length > 0) {
        hints.push(t("drama.details.missing", { label, names: list(adapter.missing) }));
      }
      const missingModels = modelEnvVars(adapter).filter((item) => !item.configured);
      if (adapter.configured && missingModels.length > 0) {
        hints.push(t("drama.details.model", { label, names: list(missingModels.map((item) => item.name)) }));
      }
      if (adapter.configured && adapter.hostOnly.length > 0) {
        hints.push(t("drama.details.hostOnly", { label, names: list(adapter.hostOnly) }));
      }
      for (const item of modelEnvVars(adapter)) hints.push(t("drama.details.note", { label, name: item.name, note: item.note }));
      return hints;
    })
    : [];
  const diagnosticList = diagnostics.length > 0 && <section className="oh-story-status-panel oh-story-production-diagnostics" id="oh-story-production-diagnostics" aria-label={t("drama.format")}>
    <ul>{diagnostics.slice(0, 8).map((item) => <li data-severity={item.severity} key={`${item.path}:${String(item.offset)}:${item.code}`}>
      <button type="button" disabled={updatingPaths?.includes(item.path)} onClick={() => { onNavigate({ path: item.path, offset: item.offset, id: item.targetId ?? item.code }); }}>{item.path.split("/").at(-1)}<span>:{item.line}</span></button>
      <span>{text(item.message)}</span>
    </li>)}</ul>
    {diagnostics.length > 8 && <p>{plural("drama.format.more", diagnostics.length - 8)}</p>}
  </section>;
  return <div ref={statusRef} className="oh-story-production-status" data-inline={inline || undefined}>
    <div className="oh-story-status-pills">
      <button ref={triggerRef} type="button" className="oh-story-status-pill" data-tone={detailTone} aria-expanded={open} aria-controls="oh-story-production-details" onClick={() => { if (!open) refresh(); setOpen(!open); }}>
        <i aria-hidden="true" />{t("shared.productionDetails")}{detailSummary !== undefined && <em>{detailSummary}</em>}<b aria-hidden="true" />
      </button>
    </div>
    {open && <div id="oh-story-production-details" className="oh-story-production-details" role="region" aria-label={t("drama.details.panel")}>
      <header className="oh-story-details-head">
        <div>
          <strong>{t("shared.productionDetails")}</strong>
          <span>{typeof preflight === "object" ? t("drama.details.media", { ready: configured, total }) : t("drama.details.mediaUnknown")}</span>
        </div>
        <button type="button" className="oh-story-details-close" aria-label={t("drama.details.close")} onClick={() => { setOpen(false); triggerRef.current?.focus(); }}><CloseIcon /></button>
      </header>
      <div className="oh-story-details-body">
        {preflight === "failed" && <section className="oh-story-status-panel" aria-label={t("drama.details.failed")}><p>{t("drama.details.failed.text")}</p><button type="button" onClick={() => { setPreflight(undefined); setAttempt((value) => value + 1); }}>{t("drama.details.checkAgain")}</button></section>}
        {typeof preflight === "object" && <section className="oh-story-status-panel" id="oh-story-production-environment" aria-label={t("drama.details.environment")}>
          {refreshFailed && <button type="button" onClick={refresh}>{t("drama.details.refreshFailed")}</button>}
          <p className="oh-story-details-intro">{t(hasGeneratedMedia ? "drama.details.introMedia" : "drama.details.intro")}</p>
          <MediaServiceList label={t("media.services.drama")} services={DRAMA_MEDIA_SERVICES} preflight={preflight} />
          <MediaServicesHelp services={DRAMA_MEDIA_SERVICES} writable={preflight.writable} />
          <details className="oh-story-dev-diagnostics">
            <summary>{t("drama.details.developer")}</summary>
            <div className="oh-story-dev-diagnostics-body">
              <ul className="oh-story-provider-list">
                <li data-ready={preflight.python.ok || undefined} data-error={!preflight.python.ok || undefined}><i aria-hidden="true" /><span>{t("drama.details.runtime")}</span><strong>Python</strong><small>{preflight.python.ok ? preflight.python.version : t("drama.details.python", { version: preflight.python.version ?? t("shared.notFound"), minimum: preflight.python.minimum })}</small></li>
              </ul>
              {devAdapterHints.length > 0 && <ul className="oh-story-dev-hints">{devAdapterHints.map((hint) => <li key={hint}>{hint}</li>)}</ul>}
              <p>{rich("drama.details.tool", { tool: <code>oh_story_media_run</code> })}</p>
              <footer>
                <span>{t(preflight.adapterConfig.generated
                  ? preflight.adapterConfig.ok ? "drama.details.config" : "drama.details.config.failed"
                  : preflight.adapterConfig.ok ? "drama.details.config.custom" : "drama.details.config.customBad")}</span>
                <code title={preflight.adapterConfig.path}>{adapterFile}</code>
                <button type="button" onClick={() => { copyAdapterPath(preflight.adapterConfig.path); }}>{t(copyState === "copied" ? "shared.copied" : copyState === "failed" ? "drama.details.copyFailed" : "drama.details.copyPath")}</button>
              </footer>
              {diagnosticList}
            </div>
          </details>
        </section>}
        {typeof preflight !== "object" && diagnostics.length > 0 && <details className="oh-story-dev-diagnostics">
          <summary>{t("drama.details.developer")}</summary>
          <div className="oh-story-dev-diagnostics-body">
            {diagnosticList}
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
  const i18n = useI18n();
  const { t, plural, text, list } = i18n;
  const [notice, setNotice] = useState<UiText>();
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
  const send = async (prompt: string, sent: UiText): Promise<void> => {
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
  /** Whether a document an order is read from is still to come, which it then says. The order would lack what that holds. */
  const stillReading = (order: Order): boolean => {
    const [first, ...others] = documentsRead(order.kind, "target" in order ? order.target.id : undefined)
      .filter((name) => unreadNote(i18n, props, name) !== undefined)
      .map((name) => message("drama.unsaved.document", { title: documentTitle(name) }));
    if (first === undefined) return false;
    const documents = others.reduce((all, name) => message("shared.list.pair", { first: all, second: name }), first);
    setNotice(message("drama.notice.unread", { documents }));
    return true;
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
    else setNotice(message("drama.unsaved.failed", { title: documentTitle(failed) }));
  };
  const unsentText = (order: GenerationOrder): string => {
    if (order.kind === "music") return t("drama.service.unsent.music", { title: order.music.title });
    if (!("target" in order)) return t(order.kind === "image" ? "drama.service.unsentBatch.image" : "drama.service.unsentBatch.video");
    return t(order.kind === "image" ? "drama.service.unsent.image" : "drama.service.unsent.video", { title: targetDisplayName(props.production, order.target.id) });
  };
  /** The note stands beside the pressed button. When another section is open, it names the order and stands above that one. */
  const missingServiceNote = (away = false) => missingService && <ServiceNote
    message={away ? unsentText(missingService.order) : t(SERVICE_MISSING[missingService.order.kind])}
    away={away}
    trigger={missingService.order.trigger}
    onConnect={() => { setMissingService(undefined); setDetailsRequest((count) => count + 1); }}
    onProceed={() => { setMissingService(undefined); orderAgain(missingService.order, { ...missingService.answers, withoutService: true }); }}
    onCancel={() => { setMissingService(undefined); }}
  />;
  const question = asked !== undefined && ("unsaved" in asked
    ? <OrderQuestion
      label={t("drama.unsaved")}
      text={t("drama.unsaved.question", { documents: list(asked.unsaved.map((path) => message("drama.unsaved.document", { title: documentTitle(path) }))) })}
      confirmLabel={t("drama.unsaved.confirm")}
      onConfirm={() => { answered(asked); void saveAndOrder(asked.order, asked.answers, asked.unsaved); }}
      onCancel={() => { answered(asked); }}
    />
    : <OrderQuestion
      label={t("drama.repeat")}
      text={text(orderQuestion(asked.subject, asked.unseen))}
      confirmLabel={t("drama.repeat.confirm")}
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
  const commitJobs = useCallback((next: ProductionJob[]) => {
    jobsRef.current = next;
    props.onJobsChange(next);
  }, [props.onJobsChange]);
  const failJob = (job: ProductionJob, error: unknown): void => {
    commitJobs(jobsRef.current.map((item) => item.id === job.id ? { ...item, status: "failed", error: errorText(error) } : item));
  };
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
      await send(nativeProductionPrompt(props.production, job, references, unseen, missingService), message("drama.notice.preparing", { title: targetDisplayName(props.production, job.targetId), next: whatNext(kind, missingService) }));
    } catch (error) {
      failJob(job, error);
    }
  };

  const createJob = async (targetId: string, kind: "image" | "video", prompt: string, answers: OrderAnswers = {}, { section, trigger, card }: Placed = placedNow()) => {
    if (isLocked(`${kind}:${targetId}`)) return;
    withdrawQuestions(answers);
    const order: Order = { section, trigger, card, kind, target: { id: targetId, prompt } };
    if (stillReading(order)) return;
    const name = targetDisplayName(props.production, targetId);
    if (prompt.trim() === "") { setNotice(message("drama.notice.noPrompt", { title: name })); return; }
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
    if (isLocked(keysOf(order)[0]) || stillReading(order) || !onDisk(order, answers)) return;
    await trackSubmitting(keysOf(order), async () => {
      try {
        await send(nativeVisualImagePromptRequest(props.production, visual), message("drama.notice.writingPrompt", { title: visual.title }));
      } catch (error) {
        setNotice(errorText(error));
      }
    });
  };

  const prepareMusic = async (music: DramaMusicPrompt, answers: OrderAnswers = {}, { section, trigger }: Placed = placedNow()) => {
    const order: GenerationOrder = { section, trigger, kind: "music", music };
    if (isLocked(keysOf(order)[0])) return;
    withdrawQuestions(answers);
    if (stillReading(order) || !onDisk(order, answers)) return;
    await submitGeneration(order, answers, async (missingService) => {
      if (!onDisk(order, answers)) return;
      try {
        await send(nativeMusicProductionPrompt(props.production, music, missingService), message("drama.notice.preparingMusic", { title: music.title, next: whatNext("music", missingService) }));
      } catch (error) {
        setNotice(errorText(error));
      }
    });
  };

  const createBatch = async (kind: "image" | "video", answers: OrderAnswers = {}, { section, trigger }: Placed = placedNow(), { leftOut, over }: BatchLimits = { leftOut: [], over: jobsRef.current.flatMap((job) => jobUnfinished(job) ? [] : [job.id]) }) => {
    if (isLocked(`batch:${kind}`)) return;
    withdrawQuestions(answers);
    if (stillReading({ section, trigger, kind, leftOut, over })) return;
    const all = batchProductionCandidates(props.production, kind);
    if (all.length === 0) { setNotice(message(kind === "image" ? "drama.notice.noKeyframePrompts" : "drama.notice.noVideoPrompts")); return; }
    /** Another button is ordering it now, or did while the creator was being asked about this batch, and that order was not called off. */
    const ordered = (id: string): boolean => isLocked(`${kind}:${id}`)
      || leftOut.includes(id) && jobsRef.current.some((job) => job.kind === kind && !over.includes(job.id) && job.status !== "canceled" && job.status !== "failed" && job.orderedIds?.includes(id) === true);
    const free = all.filter(({ id }) => !ordered(id));
    if (free.length === 0) { setNotice(message("drama.notice.batchPressed")); return; }
    const order: GenerationOrder = { section, trigger, kind, over, leftOut: all.flatMap((item) => free.includes(item) ? [] : [item.id]) };
    /** What is left of the batch without the shots being generated now, or undefined when it must not go out now. */
    const review = () => {
      const checks = free.map((item) => ({ item, ...check(item.id, kind) }));
      const open = checks.filter(({ refusal }) => refusal === undefined);
      const unseen = open.flatMap((item) => item.unseen);
      if (open.length === 0) setNotice(message("drama.notice.batchRefused", { reason: checks[0]?.refusal ?? "" }));
      else if (!agreedToRepeat(unseen, answers)) ask(order, answers, { subject: open.filter((item) => item.unseen.length > 0).length, unseen });
      else if (onDisk(order, answers)) return { candidates: open.map(({ item }) => item), unseen };
      return undefined;
    };
    if (review() === undefined) return;
    await submitGeneration(order, answers, async (missingService) => {
      const reviewed = review();
      if (reviewed === undefined) return;
      const { candidates, unseen } = reviewed;
      const preparing = message("drama.notice.preparingBatch", { count: candidates.length, next: whatNext(kind, missingService) });
      const sent = all.length === candidates.length ? preparing
        : pluralMessage(free.length < all.length ? "drama.notice.skippedPressed" : "drama.notice.skipped", all.length - candidates.length, { next: preparing });
      const batchId = kind === "image" ? "BATCH-KEYFRAMES" : "BATCH-VIDEOS";
      const job = createPendingJob({ id: crypto.randomUUID(), targetId: batchId, orderedIds: candidates.map((item) => item.id), kind, prompt: candidates.map((item) => `${item.id}\n${item.prompt}`).join("\n\n"), expectedOutputs: candidates.length });
      commitJobs([...jobsRef.current, { ...job, status: "preparing" }]); props.onSectionChange("tasks");
      try { await send(nativeBatchPrompt(props.production, job, candidates, unseen, missingService), sent); }
      catch (error) { failJob(job, error); }
    });
  };

  const dispatchComposition = async (job: ProductionJob) => {
    const ordered = compositionSources(props.production, props.sequence, visualVersions);
    commitJobs([...jobsRef.current, job]); props.onSectionChange("tasks");
    try { await send(nativeCompositionPrompt(props.production, job, ordered), message("drama.notice.composing")); }
    catch (error) { failJob(job, error); }
  };

  /**
   * Calls a job off and stops the turn that may work on it. One that waits for the creator may have been
   * confirmed in Chat a moment ago, or by a message still in the queue, so nothing is said to be free of
   * charge, and a job that was started meanwhile stays what it is.
   */
  const cancelTurn = async (job: ProductionJob) => {
    const waits = job.status === "awaiting_confirmation";
    try {
      if (props.sessionRunning) await props.onCancelTurn();
      if (!waits || jobsRef.current.some(({ id, status }) => id === job.id && status === job.status)) commitJobs(cancelJob(jobsRef.current, job.id, mediaRunsRef.current));
      setNotice(!waits ? message("drama.notice.stoppingTurn")
        : message(props.sessionRunning ? "drama.notice.withdrawnStopping" : "drama.notice.withdrawn", {
          title: targetDisplayName(props.production, job.targetId),
          next: message(props.queue.length > 0 ? "drama.notice.queuedReplies" : "drama.notice.noConfirmation")
        }));
    }
    catch (error) { setNotice(errorText(error)); }
  };
  const stopMediaRun = async (runId: string) => {
    try {
      const requested = await props.onStopMediaRun?.(runId);
      setNotice(message(requested === true ? "drama.notice.stoppingRun" : "drama.notice.runOver"));
    } catch (error) { setNotice(errorText(error)); }
  };
  const removeQueuedJob = async (job: ProductionJob, itemId: string) => {
    try { await props.onRemoveQueued(itemId); commitJobs(jobsRef.current.map((item) => item.id === job.id ? { ...item, status: "canceled", progress: 0 } : item)); setNotice(message("drama.notice.dequeued", { title: targetDisplayName(props.production, job.targetId) })); }
    catch (error) { setNotice(errorText(error)); }
  };
  const composeSequence = (answers: OrderAnswers = {}, { section, trigger }: Placed = placedNow()) => {
    if (isLocked("composition")) return;
    withdrawQuestions(answers);
    const order: Order = { section, trigger, kind: "composition" };
    if (stillReading(order)) return;
    const [issue] = sequenceIssues(props.sequence, visualVersions, props.production.episodeDirectory);
    if (issue !== undefined) { setNotice(sequenceIssueText(issue, props.production)); return; }
    if (!onDisk(order, answers)) return;
    // short-drama-edit renders to this fixed path, so the job correlates on the deliverable
    // rather than on a job id in the filename, and ignores a cut that was already there.
    const outputPath = `${props.production.episodeDirectory}/${ASSEMBLED_CUT_PATH}`;
    void trackSubmitting(["composition"], () => dispatchComposition(createPendingJob({
      id: crypto.randomUUID(),
      targetId: props.production.episodeDirectory,
      kind: "composition",
      prompt: "",
      outputPath,
      supersededOutputIds: props.libraryVersions.flatMap((version) => version.path === outputPath ? [version.id] : [])
    })));
  };

  const activeJobs = props.jobs.filter(jobUnfinished).length;
  const canvasAvailable = productionCanvasAvailable(props.production, props.documents);
  // That something is unknown is certain only once every document was read.
  const diagnostics = props.production.diagnostics.filter(({ code }) => !code.startsWith("unknown_") || (props.unreadPaths ?? []).length === 0);
  return <div ref={productionRef} className="oh-story-production">
    <div className="oh-story-production-head">
      <div className="oh-story-production-bar">
        <div className="oh-story-production-tabs" role="tablist" aria-label={t("drama.view")}>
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
          >{t(SECTION_LABELS[item])}</button>)}
        </div>
        <div className="oh-story-production-meta">
          <button
            type="button"
            className="oh-story-tasks-trigger"
            aria-pressed={props.section === "tasks"}
            onClick={() => { props.onSectionChange("tasks"); }}
          >{t("drama.jobs")}{activeJobs > 0 && <span className="oh-story-tasks-badge" aria-label={plural("drama.jobs.active", activeJobs)}>{activeJobs}</span>}</button>
          <ProductionStatus
            inline
            sessionId={props.sessionId}
            diagnostics={diagnostics}
            updatingPaths={props.updatingPaths}
            hasGeneratedMedia={props.versions.length > 0}
            onNavigate={props.onNavigate}
            openRequest={detailsRequest}
          />
        </div>
      </div>
      {/* The answer to a press: in view here even when the button is far down the section. */}
      {notice !== undefined && <div className="oh-story-production-notice" role="status"><span>{text(notice)}</span><button type="button" aria-label={t("shared.notice.close")} onClick={() => { setNotice(undefined); }}><CloseIcon /></button></div>}
    </div>
    {!askedBeside && question}
    {missingService !== undefined && missingService.order.section !== props.section && missingServiceNote(true)}
    {props.updatingPaths?.map((path) => <div key={path} className="oh-story-production-notice" role="status">
      {t("drama.notice.updating", { file: path.split("/").at(-1) ?? path })}
    </div>)}
    {props.documentError !== undefined && <div className="oh-story-production-notice" role="alert">
      <span title={text(props.documentError)}>{t("drama.notice.documentsStale")}</span>
      <button type="button" onClick={props.onRefresh}>{t("drama.notice.rereadDocuments")}</button>
    </div>}
    {props.cutListError !== undefined && (props.section === "overview" || props.section === "sequence") &&
      <div className="oh-story-production-notice" role="alert">
        <span title={text(props.cutListError)}>{t("drama.notice.cutListStale")}</span>
        <button type="button" onClick={props.onRefresh}>{t("drama.notice.rereadCutList")}</button>
      </div>}
    {props.section === "overview" && <OverviewBoard {...props} />}
    {props.section === "shots" && <ShotBoard {...props} submittingIds={submittingIds} orderNote={orderNote} onCreateJob={(id, kind, prompt, card) => createJob(id, kind, prompt, {}, placedNow(card))} onBatch={createBatch} />}
    {props.section === "assets" && <AssetBoard {...props} submittingIds={submittingIds} orderNote={orderNote} onCreateJob={(id, kind, prompt) => createJob(id, kind, prompt)} onWriteImagePrompts={(visual) => writeImagePromptsForVisual(visual)} onPrepareMusic={(music) => prepareMusic(music)} />}
    {props.section === "tasks" && <TaskBoard production={props.production} jobs={props.jobs} queue={props.queue} sessionRunning={props.sessionRunning} mediaRuns={mediaRuns} onStopMediaRun={stopMediaRun} onCancel={cancelTurn} onRemoveQueued={removeQueuedJob} onOpenChat={props.onOpenChat} onRefresh={props.onRefresh} onContinueInChat={props.onContinueInChat} onSectionChange={props.onSectionChange} />}
    {props.section === "sequence" && <SequenceBoard {...props} reading={unreadNote(i18n, props, "分镜.md", "图片提示词.md", "视频提示词.md")} versions={visualVersions} production={props.production} episodeDirectory={props.production.episodeDirectory} submitting={submittingIds.has("composition")} orderNote={orderNote} onCompose={() => { composeSequence(); }} />}
    {props.section === "canvas" && (canvasAvailable
      ? <ProductionCanvas key={props.production.episodeDirectory} updatingPaths={props.updatingPaths} readingImagePrompts={unreadNote(i18n, props, "图片提示词.md")} readingVideoPrompts={unreadNote(i18n, props, "视频提示词.md")} production={props.production} documents={props.documents} selectedId={props.selectedId} canvas={props.canvas} viewport={props.viewport} versions={props.versions} jobs={props.jobs.map((job) => queuedItemForJob(job.id, props.queue) === undefined ? job : { ...job, status: "pending" as const })} selections={props.selections} onSelectionsChange={props.onSelectionsChange} submittingIds={submittingIds} onPrepare={(id, kind, prompt, card) => createJob(id, kind, prompt, {}, placedNow(card))} orderNote={orderNote} onWriteImagePrompts={(node) => writeImagePromptsForVisual({ id: node.id, title: node.title, path: node.target?.path })} onOpenMedia={props.onOpenMedia} onContinueInChat={props.onContinueInChat === undefined ? undefined : (targetId) => { props.onContinueInChat?.(targetId); }} onSelect={props.onSelect} onNavigate={props.onNavigate} onCanvasChange={props.onCanvasChange} onViewportChange={props.onViewportChange} />
      : <section className="oh-story-canvas-shell" aria-label={t("drama.canvas.label.empty")}><MissingDocument {...props} reading={unreadNote(i18n, props, ...EPISODE_DOCUMENTS)} content="canvas" /></section>)}
  </div>;
}

function OverviewBoard(props: Props) {
  const i18n = useI18n();
  const { t, plural } = i18n;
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

  const readingAny = unreadNote(i18n, props, ...EPISODE_DOCUMENTS);
  const readingSettings = unreadNote(i18n, props, "视觉设定.md", "图片提示词.md");
  const facts = [
    displayDuration > 0 ? t(assembledCut !== undefined || cutList !== undefined ? "drama.overview.duration.finalCut" : "drama.overview.duration.storyboard", { duration: formatDurationShort(i18n, displayDuration) }) : undefined,
    props.production.shots.length > 0 ? plural("drama.shots.count", props.production.shots.length) : undefined,
    dedupAssets.length > 0 && readingSettings === undefined ? plural("drama.overview.design", dedupAssets.length) : undefined
  ].filter((value): value is string => value !== undefined);

  const isWritten = (path: string): boolean => props.production.documentPaths.includes(path) || props.documents?.[path] !== undefined;
  // The row leads to what is still missing; pictures come before the video that uses them. Without their
  // document, each card of 设定 has 去写图片提示词.
  const promptPath = imagePromptCount < dedupAssets.length
    ? isWritten(imagePromptPath) ? imagePromptPath : undefined
    : isWritten(videoPromptPath) ? videoPromptPath : imagePromptPath;
  const written: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly state: DramaStageState;
    /** Set while a document the row counts was not read yet. */
    readonly reading: string | undefined;
    readonly targetPath?: string | undefined;
    readonly fact: string;
    readonly onClick: () => void;
  }> = [
    {
      id: "script",
      targetPath: screenplayPath,
      label: t("drama.screenplay"),
      reading: unreadNote(i18n, props, "剧本.md"),
      state: screenplayText.trim() !== "" || isWritten(screenplayPath) ? "done" : "todo",
      fact: scenes.length > 0
        ? [plural("drama.scenes.count", scenes.length), ...totalLines > 0 ? [plural("drama.lines.count", totalLines)] : []].join(" · ")
        : t(screenplayText.trim() !== "" ? "drama.stage.written" : "drama.stage.notStarted"),
      onClick: () => { props.onNavigate({ path: screenplayPath, offset: 0, id: screenplayPath }); }
    },
    {
      id: "settings",
      targetPath: dedupAssets.length === 0 ? visualPath : undefined,
      label: t("shared.file.visualDesign"),
      reading: readingSettings,
      state: stageState(readyAssetCount, dedupAssets.length),
      fact: dedupAssets.length > 0
        ? plural("drama.stage.design", dedupAssets.length, { ready: readyAssetCount, total: dedupAssets.length })
        : t("drama.stage.notStarted"),
      onClick: () => {
        if (dedupAssets.length > 0) props.onSectionChange("assets");
        else props.onNavigate({ path: visualPath, offset: 0, id: visualPath });
      }
    },
    {
      id: "shots",
      label: t("drama.storyboard"),
      reading: unreadNote(i18n, props, "分镜.md", "视频提示词.md"),
      state: stageState(readyKeyframeCount + readyVideoCount, shotCount * 2),
      fact: shotCount > 0
        ? [
          plural("drama.shots.short", shotCount),
          totalShotSeconds > 0 ? formatDurationShort(i18n, totalShotSeconds) : undefined,
          t("drama.stage.keyframes", { ready: readyKeyframeCount, total: shotCount }),
          t("drama.stage.videos", { ready: readyVideoCount, total: shotCount })
        ].filter(Boolean).join(" · ")
        : t("drama.stage.notStarted"),
      onClick: () => { props.onSectionChange("shots"); }
    },
    {
      id: "prompts",
      targetPath: promptPath,
      label: t("drama.prompts"),
      reading: unreadNote(i18n, props, ...EPISODE_DOCUMENTS.filter((name) => name !== "剧本.md")),
      state: stageState(imagePromptCount + videoPromptCount, dedupAssets.length + shotCount),
      fact: [
        dedupAssets.length > 0 ? t("drama.stage.images", { ready: imagePromptCount, total: dedupAssets.length }) : undefined,
        shotCount > 0 ? t("drama.stage.videos", { ready: videoPromptCount, total: shotCount }) : undefined,
        props.production.music.length > 0 ? t("drama.stage.music", { count: props.production.music.length }) : undefined
      ].filter(Boolean).join(" · ") || t("drama.stage.notStarted"),
      onClick: () => {
        if (promptPath === undefined) props.onSectionChange("assets");
        else props.onNavigate({ path: promptPath, offset: 0, id: promptPath });
      }
    },
    {
      id: "film",
      label: t("drama.stage.film"),
      reading: unreadNote(i18n, props, "剪辑单.md"),
      state: assembledCut !== undefined ? "done" : cutList !== undefined ? "partial" : "todo",
      fact: [
        cutList !== undefined ? plural("drama.stage.cuts", cutList.cuts.length, { duration: formatClock(cutList.totalSeconds) }) : undefined,
        t(assembledCut !== undefined ? "drama.stage.rendered" : cutList !== undefined ? "drama.stage.toRender" : "drama.stage.toAssemble")
      ].filter(Boolean).join(" · "),
      onClick: () => { props.onSectionChange("sequence"); }
    }
  ];
  const stages = written.map(({ reading, ...stage }) => reading === undefined ? stage : { ...stage, state: "partial" as const, fact: reading });

  const mediaShots = shotPreviews.filter((item) => item.media !== undefined);
  const sampledShots = mediaShots.length > 6
    ? sampleEvenly(mediaShots, 6)
    : [...mediaShots, ...shotPreviews.filter((item) => item.media === undefined)].slice(0, 6);
  const generatedAssets = assetPreviews.filter((item) => item.image !== undefined);
  const shownAssets = (generatedAssets.length > 0 ? generatedAssets : assetPreviews).slice(0, 6);

  return <section className="oh-drama-overview" aria-label={t("drama.overview.label")}>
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
                aria-label={t("drama.overview.video")}
              />
              <span className="oh-drama-overview-media-badge">{t("drama.overview.latest")}</span>
            </div>
          : firstShotWithMedia?.media !== undefined
            ? <button
                type="button"
                className="oh-drama-overview-stage oh-drama-overview-stage-link"
                onClick={() => { props.onSelect(firstShotWithMedia.shot.id); props.onSectionChange("shots"); }}
              >
                <Thumbnail media={firstShotWithMedia.media} title={firstShotWithMedia.shot.title} />
                <span className="oh-drama-overview-media-badge">{t(firstShotWithMedia.media.kind === "image" ? "drama.overview.shotKeyframe" : "drama.overview.shotVideo", { number: twoDigits(firstShotWithMedia.index) })}</span>
              </button>
            : firstAssetWithMedia?.image !== undefined
              ? <button
                  type="button"
                  className="oh-drama-overview-stage oh-drama-overview-stage-link"
                  onClick={() => { props.onSelect(firstAssetWithMedia.entry.asset.id); props.onSectionChange("assets"); }}
                >
                  <img className="oh-drama-portrait-frame" src={firstAssetWithMedia.image.url} alt={firstAssetWithMedia.entry.asset.title} loading="lazy" />
                  <span className="oh-drama-overview-media-badge">{t("drama.overview.asset", { title: firstAssetWithMedia.entry.asset.title })}</span>
                </button>
              : <div className="oh-drama-overview-empty-frame">
                  <strong>{readingAny ?? t("drama.noImage")}</strong>
                  <span>{readingAny !== undefined ? "" : t(props.production.shots.length > 0 ? "drama.overview.emptyShots" : "drama.overview.empty")}</span>
                </div>}
      </div>
      <div className="oh-drama-overview-panel">
        <header className="oh-drama-overview-head">
          <span className="oh-drama-overview-eyebrow">{episodeCode}</span>
          <h2>{episodeTitle}</h2>
          {facts.length > 0 && <p className="oh-drama-overview-facts">{facts.join(" · ")}</p>}
        </header>
        <div className="oh-drama-overview-stages" role="list" aria-label={t("drama.overview.stages")}>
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
      {sampledShots.length > 0 && <section className="oh-drama-overview-section oh-drama-overview-shots" aria-label={t("drama.overview.shots")}>
        <header className="oh-drama-section-head">
          <div><h3>{t("drama.overview.shots")}</h3><span>{plural("drama.shots.short", props.production.shots.length)}</span></div>
          <button type="button" className="oh-drama-section-link" onClick={() => { props.onSectionChange("shots"); }}>{t("drama.viewAll")}<ChevronRightIcon /></button>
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
                : <Thumbnail media={media} title={shot.title} />}
              {media !== undefined && <span className="oh-drama-overview-shot-num">{String(index).padStart(2, "0")}</span>}
              {media !== undefined && shot.durationSeconds !== undefined && <span className="oh-drama-overview-shot-dur">{shot.durationSeconds}s</span>}
            </div>
            <div className="oh-drama-overview-shot-title" title={shot.title}>{shot.title}</div>
          </button>)}
        </div>
      </section>}

      {(scenes.length > 0 || shownAssets.length > 0) && <div className="oh-drama-overview-split" data-columns={scenes.length > 0 && shownAssets.length > 0 ? "two" : "one"}>
        {scenes.length > 0 && <section className="oh-drama-overview-section oh-drama-overview-scenes" aria-label={t("drama.overview.scenes")}>
          <header className="oh-drama-section-head">
            <div><h3>{t("drama.overview.scenes")}</h3><span>{plural("drama.scenes.count", scenes.length)}</span></div>
            <button type="button" className="oh-drama-section-link" disabled={props.updatingPaths?.includes(screenplayPath)} onClick={() => { props.onNavigate({ path: screenplayPath, offset: 0, id: screenplayPath }); }}>{t("drama.overview.readScreenplay")}<ChevronRightIcon /></button>
          </header>
          <div className="oh-drama-scene-list">
            {scenes.map((scene) => {
              const sceneShotCount = props.production.shots.filter((shot) => shot.sceneIds.includes(scene.id) || shot.source === scene.id).length;
              const meta = [
                scene.space,
                scene.time,
                sceneShotCount > 0 ? plural("drama.shots.short", sceneShotCount) : undefined,
                scene.dialogueCount > 0 ? plural("drama.lines.count", scene.dialogueCount) : undefined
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

        {shownAssets.length > 0 && <section className="oh-drama-overview-section oh-drama-overview-assets" aria-label={t("shared.file.visualDesign")}>
          <header className="oh-drama-section-head">
            <div><h3>{t("shared.file.visualDesign")}</h3><span>{readingSettings ?? plural("drama.items.count", dedupAssets.length)}</span></div>
            <button type="button" className="oh-drama-section-link" onClick={() => { props.onSectionChange("assets"); }}>{t("drama.viewAll")}<ChevronRightIcon /></button>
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
                  ? <div className="oh-story-asset-placeholder" aria-hidden="true">{t(CARD_MARKS[entry.asset.kind])}</div>
                  : <Thumbnail media={image} title={entry.asset.title} />}
              </div>
              <div className="oh-drama-overview-asset-meta">
                <strong title={entry.asset.title}>{entry.asset.title}</strong>
                <span>{t(CARD_LABELS[entry.asset.kind])}</span>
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
  const i18n = useI18n();
  const { t, plural } = i18n;
  const selectedRef = useScrollIntoView(props.selectedId);
  const imageBatchCount = batchProductionCandidates(props.production, "image").length;
  const videoBatchCount = batchProductionCandidates(props.production, "video").length;
  const readingVideoPrompts = unreadNote(i18n, props, "视频提示词.md");
  if (props.production.shots.length === 0) return <section className="oh-story-shot-board"><MissingDocument {...props} reading={unreadNote(i18n, props, "分镜.md")} content="shots" /></section>;
  return <section className="oh-story-shot-board"><div className="oh-story-production-actions"><OrderButton submittingIds={props.submittingIds} order="batch:image" disabled={imageBatchCount === 0} title={imageBatchCount === 0 ? t("drama.order.keyframes.none") : plural("drama.order.keyframes.count", imageBatchCount)} onClick={() => { void props.onBatch("image"); }}>{t("drama.order.keyframes")}</OrderButton><OrderButton submittingIds={props.submittingIds} order="batch:video" disabled={videoBatchCount === 0} title={videoBatchCount === 0 ? readingVideoPrompts ?? t("drama.order.videos.none") : plural("drama.order.videos.count", videoBatchCount)} onClick={() => { void props.onBatch("video"); }}>{t("drama.order.videos")}</OrderButton>{props.orderNote("batch:image")}{props.orderNote("batch:video")}</div><div className="oh-story-shot-grid">{props.production.shots.map((shot, index) => {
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
      key={shot.id}
      {...selectableCard(props, t("drama.shot.label", { title: shot.title }), shot.id, selectedRef)}
    >
      {selected === undefined ? <div className="oh-story-shot-placeholder"><strong>{t("drama.shot.number", { number: twoDigits(index + 1) })}</strong><span>{readingVideoPrompts ?? t("drama.noImage")}</span></div> : <MediaPreview version={selected} />}<header><h3>{shot.title}</h3><span>{shot.durationSeconds === undefined ? t("drama.shot.noDuration") : t("drama.seconds", { seconds: shot.durationSeconds })}</span></header>{shot.shotSpec !== undefined && <p>{shot.shotSpec}</p>}<dl><dt>{t("drama.shot.start")}</dt><dd>{shot.start ?? t("drama.shot.empty")}</dd><dt>{t("drama.shot.end")}</dt><dd>{shot.end ?? t("drama.shot.empty")}</dd>{shot.sound !== undefined && <><dt>{t("drama.shot.sound")}</dt><dd>{shot.sound}</dd></>}</dl>
      {versions.length > 0 && <div className="oh-story-shot-status">{selectedImage !== undefined && <span><CheckIcon size={12} />{t("drama.keyframe")}</span>}{selectedVideo !== undefined && <span><CheckIcon size={12} />{t("drama.video")}</span>}</div>}<div className="oh-story-reference-links">{shot.sceneIds.length > 0 ? shot.sceneIds.map((sceneId) => <ReferenceButton updatingPaths={props.updatingPaths} key={sceneId} id={sceneId} production={props.production} documents={props.documents} onNavigate={props.onNavigate} />) : shot.source !== undefined && <ReferenceButton updatingPaths={props.updatingPaths} id={shot.source} production={props.production} documents={props.documents} onNavigate={props.onNavigate} />}{shot.references.map((id) => <ReferenceButton updatingPaths={props.updatingPaths} id={id} production={props.production} onNavigate={props.onNavigate} key={id} />)}{shot.group !== undefined && <ReferenceButton updatingPaths={props.updatingPaths} id={shot.group.id} production={props.production} onNavigate={props.onNavigate} />}</div>
      <div className="oh-story-card-actions">{shot.keyframePrompt !== undefined && <OrderButton submittingIds={props.submittingIds} order={`image:${shot.id}`} quiet={selectedImage !== undefined} onClick={(event) => { event.stopPropagation(); void props.onCreateJob(shot.id, "image", shot.keyframePrompt ?? ""); }}>{t(selectedImage !== undefined ? "drama.order.keyframeAgain" : "drama.order.keyframe")}</OrderButton>}{videoPrompt !== undefined && <OrderButton submittingIds={props.submittingIds} order={`video:${videoTargetId}`} quiet={selectedVideo !== undefined} onClick={(event) => { event.stopPropagation(); void props.onCreateJob(videoTargetId, "video", videoPrompt, shot.id); }}>{t(selectedVideo !== undefined ? "drama.order.videoAgain" : "drama.order.video")}</OrderButton>}</div>{props.orderNote(`image:${shot.id}`)}{videoPrompt !== undefined && props.orderNote(`video:${videoTargetId}`, shot.id)}{versions.length > 1 && <VersionStrip targetId={shot.id} versions={versions} selectedVersionId={selected?.id} selections={props.selections} onSelectionsChange={props.onSelectionsChange} />}<details className="oh-story-card-details" onClick={(event) => { event.stopPropagation(); }}><summary>{t("drama.source")}</summary><PromptText kind="keyframe" text={shot.keyframePrompt} onEdit={editPrompt(shot, shot.keyframePrompt)} /><PromptText kind="video" text={videoPrompt ?? readingVideoPrompts} onEdit={editPrompt(shot.group?.prompt !== undefined ? shot.group : shot.motion, videoPrompt)} /><SourceButton {...props} entry={shot} /></details>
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
  const i18n = useI18n();
  const { t, plural, text } = i18n;
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | "image" | "video" | "audio">("all");
  const assets = useMemo(() => deduplicateEpisodeAssets(props.production), [props.production]);
  const musicItems = props.production.music;
  const readingImagePrompts = unreadNote(i18n, props, "图片提示词.md");
  const needle = query.trim().toLocaleLowerCase();
  const library = props.libraryVersions.filter((version) => (kind === "all" || effectiveMediaKind(version) === kind) && (needle === "" || `${text(targetDisplayName(props.production, version.targetId))} ${version.targetId} ${version.path ?? ""}`.toLocaleLowerCase().includes(needle)));
  const selectedRef = useScrollIntoView(props.selectedId);
  const referenceTarget = props.selectedId?.startsWith("SHOT-") === true ? props.selectedId : undefined;
  const toggleReference = (versionId: string) => {
    if (referenceTarget === undefined) return;
    const current = props.manualReferences[referenceTarget] ?? [];
    const next = current.includes(versionId) ? current.filter((id) => id !== versionId) : [...current, versionId];
    const mutable = Object.fromEntries(Object.entries(props.manualReferences).map(([target, ids]) => [target, [...ids]]));
    props.onManualReferencesChange({ ...mutable, [referenceTarget]: next });
  };
  if (assets.length === 0 && musicItems.length === 0 && props.libraryVersions.length === 0) return <section className="oh-story-assets"><MissingDocument {...props} reading={unreadNote(i18n, props, "视觉设定.md", "图片提示词.md", "视频提示词.md")} content="design" /></section>;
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
      const order = `${unresolvedVisual ? "prompt" : "image"}:${asset.id}`;
      return <AssetCard
        key={asset.id}
        {...props}
        entry={asset}
        label={t("drama.asset.label", { title: asset.title })}
        kind={asset.kind}
        selectedRef={selectedRef}
        versions={versions}
        selected={selected}
        chip={selected === undefined && unresolvedVisual ? readingImagePrompts ?? t("drama.asset.noPrompt") : undefined}
        description={description ?? t(CARD_DESCRIPTIONS[asset.kind])}
        order={order}
        prompts={<PromptText kind="image" text={prompt ?? readingImagePrompts} onEdit={prompt === undefined ? undefined : promptEditor(props, asset, prompt)} />}
      >{unresolvedVisual
          ? readingImagePrompts === undefined && <OrderButton submittingIds={props.submittingIds} order={order} onClick={() => { void props.onWriteImagePrompts(asset); }}>{t("drama.order.writeImagePrompt")}</OrderButton>
          : prompt !== undefined && <OrderButton submittingIds={props.submittingIds} order={order} quiet={selected !== undefined} onClick={() => { void props.onCreateJob(asset.id, "image", prompt); }}>{t(selected !== undefined ? "drama.order.again" : "drama.order.asset")}</OrderButton>}</AssetCard>;
    })}{musicItems.map((music) => {
      const versions = props.versions.filter((version) => version.targetId === music.id);
      const selected = versions.find((version) => version.id === props.selections[music.id]) ?? versions.at(-1);
      const order = `music:${music.id}`;
      return <AssetCard
        key={music.id}
        {...props}
        entry={music}
        label={t("drama.music.label", { title: music.title })}
        kind="music"
        selectedRef={selectedRef}
        versions={versions}
        selected={selected}
        description={music.purpose ?? music.mood ?? music.range ?? t(CARD_DESCRIPTIONS.music)}
        order={order}
        prompts={<><PromptText kind="music" text={music.prompt} />{music.range !== undefined && <PromptText kind="range" text={music.range} />}</>}
      >{music.prompt !== undefined && <OrderButton submittingIds={props.submittingIds} order={order} quiet={selected !== undefined} onClick={() => { void props.onPrepareMusic(music); }}>{t(selected !== undefined ? "drama.order.again" : "drama.order.asset")}</OrderButton>}</AssetCard>;
    })}</div>
    <div className="oh-story-media-library"><header><div><strong>{t("drama.library")}</strong><span>{plural("drama.library.count", props.libraryVersions.length, { shown: library.length })}</span></div><div><input aria-label={t("drama.library.search")} value={query} placeholder={t("drama.library.search.hint")} onChange={(event) => { setQuery(event.target.value); }} /><select aria-label={t("drama.library.kind")} value={kind} onChange={(event) => { setKind(event.target.value as typeof kind); }}><option value="all">{t("drama.library.all")}</option><option value="image">{t("drama.image")}</option><option value="video">{t("drama.video")}</option><option value="audio">{t("drama.audio")}</option></select></div></header>
      {referenceTarget !== undefined && <p className="oh-story-projection-note">{t("drama.library.choose", { title: targetDisplayName(props.production, referenceTarget) })}</p>}
      <div className="oh-story-media-library-grid">{library.map((version) => { const selected = referenceTarget !== undefined && (props.manualReferences[referenceTarget] ?? []).includes(version.id); const label = text(mediaLibraryDisplayName(props.production, version)); const siblings = props.libraryVersions.filter((item) => item.targetId === version.targetId && text(mediaLibraryDisplayName(props.production, item)) === label); return <article key={version.id}><MediaPreview version={version} interactive={isAudioMediaVersion(version)} /><strong title={version.path ?? label}>{label}{siblings.length > 1 && ` V${String(siblings.indexOf(version) + 1)}`}</strong><footer>{version.path !== undefined && <button type="button" onClick={() => { props.onOpenMedia(version.path!); }}>{t("drama.openFile")}</button>}{referenceTarget !== undefined && effectiveMediaKind(version) === "image" && <button type="button" aria-pressed={selected} aria-label={t(selected ? "drama.library.used.label" : "drama.library.use.label", { title: targetDisplayName(props.production, referenceTarget) })} onClick={() => { toggleReference(version.id); }}>{t(selected ? "drama.library.used" : "drama.library.use")}</button>}</footer></article>; })}</div>
    </div>
  </section>;
}

function TaskBoard({ production, jobs, queue, sessionRunning, mediaRuns, onStopMediaRun, onCancel, onRemoveQueued, onOpenChat, onRefresh, onContinueInChat, onSectionChange }: {
  readonly production: DramaEpisodeProduction;
  readonly jobs: readonly ProductionJob[];
  readonly queue: readonly ProductionQueueEntry[];
  readonly sessionRunning: boolean;
  readonly mediaRuns: readonly MediaRun[];
  readonly onStopMediaRun: (jobId: string) => Promise<void>;
  readonly onCancel: (job: ProductionJob) => Promise<void>;
  readonly onRemoveQueued: (job: ProductionJob, itemId: string) => Promise<void>;
  readonly onOpenChat?: (() => void) | undefined;
  readonly onRefresh: () => void;
  readonly onContinueInChat?: ((targetId?: string, prompt?: string) => void) | undefined;
  readonly onSectionChange: (section: DramaProductionSection) => void;
}) {
  const { t, text } = useI18n();
  const activeJobId = activeProductionJobId(jobs, queue, sessionRunning);
  /** A button that is gone once it has done its work leaves the keyboard on its card, not at the top of DSH. */
  const pressed = useRef<{ readonly button: Element; readonly card: HTMLElement }>(undefined);
  useLayoutEffect(() => {
    if (pressed.current?.button.isConnected !== false) return;
    if (document.activeElement === document.body) pressed.current.card.focus({ preventScroll: true });
    pressed.current = undefined;
  });
  if (jobs.length === 0) return <section className="oh-story-create-empty">
    <span className="oh-story-create-icon" aria-hidden="true"><ClapperIcon size={22} /></span>
    <h2>{t("drama.jobs.empty")}</h2>
    <p>{t("drama.jobs.empty.text")}</p>
    <button type="button" className="oh-story-create-primary" onClick={() => { onSectionChange("shots"); }}>{t("drama.jobs.goToStoryboard")}</button>
  </section>;
  return <section className="oh-story-task-board">
    <p className="oh-story-board-hint">{t("drama.jobs.hint")}</p>
    {[...jobs].reverse().map((job) => {
      const queued = queuedItemForJob(job.id, queue);
      const displayStatus = PRODUCTION_STATUS_LABELS[queued === undefined ? job.status : "pending"];
      const targetName = text(targetDisplayName(production, job.targetId));
      const needsRecovery = job.status === "failed" || job.status === "dispatched_unknown";
      const run = job.status === "running" ? generatingRun(job, jobs, mediaRuns) : undefined;
      return <article key={job.id} data-job-id={job.id} data-status={job.status} tabIndex={-1} onClick={({ target, currentTarget: card }) => {
        const button = (target as Element).closest("button");
        if (button !== null) pressed.current = { button, card };
      }}><header><strong>{targetName}</strong><span>{t(JOB_KIND_LABELS[job.kind])}</span><span>{t(displayStatus)}</span></header><div className="oh-story-task-progress"><i style={{ width: `${String(job.progress)}%` }} /></div><details><summary>{t("drama.source")}</summary><p>{job.targetId}</p><p>{t("drama.jobs.id", { id: job.id })}</p><p>{job.prompt === "" && job.outputPath !== undefined ? t("drama.job.composition") : job.prompt}</p></details>{job.expectedOutputs > 1 && <small>{t("drama.jobs.results", { done: job.completedOutputs, expected: job.expectedOutputs })}</small>}{job.error !== undefined && <div className="oh-story-error">{text(job.error)}</div>}{job.output !== undefined && <MediaPreview version={job.output} />}<footer>{queued !== undefined && jobUnfinished(job) && <button type="button" onClick={() => { void onRemoveQueued(job, queued.id); }}>{t("drama.jobs.dequeue")}</button>}{run !== undefined
        ? namesJob(run, job.id)
          ? <ConfirmButton label={t(run.status === "stopping" ? "drama.jobs.stoppingRun" : "drama.jobs.stopRun")} confirmLabel={t("drama.jobs.stopRun.confirm")} disabled={run.status === "stopping"} hint={t("drama.jobs.stopRun.hint")} onConfirm={() => { void onStopMediaRun(run.jobId); }} />
          : <small>{t("drama.jobs.unnamedRun")}</small>
        : activeJobId === job.id && <button type="button" onClick={() => { void onCancel(job); }}>{t("drama.jobs.stopTurn")}</button>}{queued === undefined && job.status === "awaiting_confirmation" && <>
          <button type="button" onClick={() => { void onCancel(job); }}>{t(sessionRunning ? "drama.jobs.stopReply" : "shared.cancel")}</button>
          {onOpenChat !== undefined && <button type="button" onClick={onOpenChat}>{t("drama.jobs.reply")}</button>}
        </>}{needsRecovery && <button type="button" onClick={onRefresh}>{t("drama.jobs.refresh")}</button>}{needsRecovery && onContinueInChat !== undefined && <button type="button" onClick={() => { onContinueInChat(undefined, job.error === undefined
              ? t("drama.draft.checkJob", { name: targetName, id: job.id })
              : t("drama.draft.checkJob.error", { name: targetName, id: job.id, error: job.error })); }}>{t("drama.jobs.discuss")}</button>}</footer></article>;
    })}
  </section>;
}

const SEQUENCE_ISSUE_TEXTS = {
  noImage: "drama.sequence.noImage",
  gone: "drama.sequence.gone",
  unreadable: "drama.sequence.unreadable"
} as const satisfies Record<SequenceIssue["reason"], string>;

/** Speaks an issue in the creator's terms: the row number and shot name instead of its id. */
export function sequenceIssueText({ index, shotId, reason }: SequenceIssue, production: DramaEpisodeProduction | undefined): Message {
  return message(SEQUENCE_ISSUE_TEXTS[reason], { number: twoDigits(index + 1), title: targetDisplayName(production, shotId) });
}

export function SequenceBoard(props: Pick<Props, "jobs" | "sequence" | "versions" | "onSequenceChange"> & Partial<Pick<Props, "onSelect" | "onSectionChange">> & {
  readonly documents?: Readonly<Record<string, string>> | undefined;
  readonly libraryVersions?: readonly DramaMediaVersion[] | undefined;
  readonly selections?: Readonly<Record<string, string>> | undefined;
  readonly onOpenMedia?: ((path: string) => void) | undefined;
  readonly production?: DramaEpisodeProduction;
  readonly episodeDirectory?: string;
  /** Set while a document that lists the shots or their pictures was not read yet. */
  readonly reading?: string | undefined;
  /** The order for a cut is being sent. */
  readonly submitting?: boolean | undefined;
  readonly orderNote?: OrderNoteFor | undefined;
  readonly onCompose: () => void;
}) {
  const { t, plural, text } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [selectedCutIndex, setSelectedCutIndex] = useState<number | undefined>(undefined);

  /** Why no cut can be assembled, whatever pictures there are. */
  const blocked: PlainKey | undefined = props.submitting === true || compositionInFlight(props.jobs) ? "drama.sequence.assembling"
    : props.sequence.length < 2 ? "drama.sequence.tooFew" : undefined;
  const scopedVersions = props.versions.filter((version): version is ProductionMediaVersion => isVisualMediaVersion(version) && (props.episodeDirectory === undefined || mediaBelongsToEpisode(version.path, props.episodeDirectory)));
  const groupVideoIds = useMemo(
    () => new Set(scopedVersions.filter((version) => version.kind === "video" && version.targetId.startsWith("GROUP-")).map((version) => version.id)),
    [scopedVersions]
  );
  const assembledCut = findAssembledCut(props.versions, props.libraryVersions, props.episodeDirectory);
  // What a shot has is certain only once those documents were read.
  const issues = props.reading !== undefined ? [] : sequenceIssues(props.sequence, scopedVersions, props.episodeDirectory).map((issue) => text(sequenceIssueText(issue, props.production)));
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

  if (props.sequence.length === 0 && assembledCut === undefined && timelineWidget === null) return props.reading !== undefined ? <div className="oh-story-production-empty" role="status"><strong>{props.reading}</strong></div> : <section className="oh-story-create-empty">
    <span className="oh-story-create-icon" aria-hidden="true"><ClapperIcon size={22} /></span>
    <h2>{t("drama.sequence.empty")}</h2>
    <p>{t("drama.sequence.empty.text")}</p>
    {props.onSectionChange !== undefined && <button type="button" className="oh-story-create-primary" onClick={() => { props.onSectionChange?.("shots"); }}>{t("drama.sequence.goToStoryboard")}</button>}
  </section>;

  return <section className="oh-story-sequence">
    {assembledCut !== undefined
      ? <div className="oh-story-sequence-cut" data-aspect={aspect} aria-label={t("drama.sequence.preview")}>
          <header className="oh-story-sequence-cut-head">
            <div><strong>{t("drama.overview.latest")}</strong><span>{(assembledCut.path ?? ASSEMBLED_CUT_PATH).split("/").at(-1)}</span></div>
            {assembledCut.path !== undefined && props.onOpenMedia !== undefined && <button type="button" onClick={() => { props.onOpenMedia?.(assembledCut.path!); }}>{t("drama.openFile")}</button>}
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
    <div className="oh-story-sequence-summary">{(props.reading === undefined || props.sequence.length > 0) && <strong>{plural("drama.shots.count", props.sequence.length)}</strong>}<span>{props.reading !== undefined && blocked !== "drama.sequence.assembling" ? props.reading : blocked !== undefined ? t(blocked) : issues.length === 0 ? t("drama.sequence.ready") : plural("drama.sequence.missing", issues.length)}</span><button type="button" disabled={blocked !== undefined || issues.length > 0} title={blocked !== undefined ? t(blocked) : issues[0] ?? t("drama.sequence.assemble.hint")} onClick={props.onCompose}>{t("drama.sequence.assemble")}</button></div>
    {props.orderNote?.("composition")}
    {issues.length > 0 && <ul className="oh-story-sequence-issues">{issues.slice(0, 3).map((issue) => <li key={issue}>{issue}</li>)}{issues.length > 3 && <li>{plural("drama.sequence.more", issues.length - 3)}</li>}</ul>}
    <ol>{props.sequence.map((item, index) => {
      const version = item.versionId === undefined ? undefined : versionById.get(item.versionId);
      const choices = scopedVersions.filter((candidate) => candidate.path !== undefined && sequenceSourceEligible(item.shotId, candidate));
      const explicitMissing = item.sourceVersionId !== undefined && !choices.some((choice) => choice.id === item.sourceVersionId);
      const shot = shotById.get(item.shotId);
      const shotKeyframe = shot !== undefined && version !== undefined && (isSharedGroupVideo(shot, version) || groupVideoIds.has(version.id))
        ? selectShotVersion(shot, scopedVersions, props.selections ?? {}, "image")
        : undefined;
      const thumbnailVersion = shotKeyframe ?? version;
      const shotName = text(targetDisplayName(props.production, item.shotId));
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
        <span>{twoDigits(index + 1)}</span>
        {thumbnailVersion === undefined ? <div className="oh-story-sequence-missing">{props.reading ?? t("drama.noImage")}</div> : <MediaPreview version={thumbnailVersion} interactive={false} />}
        <div className="oh-story-sequence-main">
          <div className="oh-story-sequence-meta">
            <strong title={item.shotId}>{shotName}</strong>
            {shot?.durationSeconds !== undefined && <span className="oh-story-sequence-badge">{shot.durationSeconds}s</span>}
            {rowCut !== undefined && timeline.source === "cutlist" && <span className="oh-story-sequence-badge oh-story-sequence-cut-badge">{t("drama.cut.number", { number: rowCut.label })}</span>}
          </div>
          <div className="oh-story-sequence-pick">
            {version === undefined && !explicitMissing && props.reading === undefined && <button type="button" className="oh-story-sequence-generate" aria-label={t("drama.sequence.generate", { title: shotName })} onClick={() => { props.onSelect?.(item.shotId); props.onSectionChange?.("shots"); }}>{t("drama.jobs.goToStoryboard")}</button>}
            {(choices.length > 0 || explicitMissing) && <select aria-label={t("drama.sequence.source", { title: shotName })} title={version?.path} value={item.sourceVersionId ?? ""} onChange={(event) => { chooseSource(item.shotId, event.target.value); }}>
            <option value="">{t("drama.sequence.source.auto")}</option>
            {explicitMissing && <option value={item.sourceVersionId} disabled>{t("drama.sequence.source.gone")}</option>}
            {choices.map((choice) => {
              // Own versions carry the V-numbers of the version strip in 分镜; a borrowed still keeps the name of what it shows.
              const own = choice.targetId === item.shotId;
              const siblings = own && shot !== undefined ? versionsForShot(shot, props.versions) : props.versions.filter((candidate) => candidate.targetId === choice.targetId);
              const number = own || siblings.length > 1 ? ` V${String(siblings.findIndex((candidate) => candidate.id === choice.id) + 1)}` : "";
              return <option value={choice.id} title={choice.path} key={choice.id}>{`${own ? "" : `${text(targetDisplayName(props.production, choice.targetId))} · `}${t(choice.kind === "video" ? "drama.video" : "drama.still")}${number}`}</option>;
            })}
          </select>}
          </div>
        </div>
        <div className="oh-story-sequence-move">
          <button type="button" aria-label={t("drama.sequence.moveUp", { title: shotName })} disabled={index === 0} onClick={() => { move(index, -1); }}><ChevronUpIcon /></button>
          <button type="button" aria-label={t("drama.sequence.moveDown", { title: shotName })} disabled={index === props.sequence.length - 1} onClick={() => { move(index, 1); }}><ChevronDownIcon /></button>
        </div>
      </li>;
    })}</ol>
  </section>;
}

const AUDIO_LABELS: Readonly<Record<SequenceTimelineAudio["kind"], PlainKey>> = {
  bgm: "drama.music", voice: "shared.media.voiceover", sfx: "drama.soundEffect", sound: "shared.media.sourceAudio"
};

function SequenceTimeline({ timeline, totalDuration, currentTime, activeCutIndex, onSeek }: {
  readonly timeline: SequenceTimelineModel;
  readonly totalDuration: number;
  readonly currentTime: number;
  readonly activeCutIndex: number | undefined;
  readonly onSeek: (seconds: number, cutIndex?: number) => void;
}) {
  const { t, plural } = useI18n();
  const safeTotal = Math.max(totalDuration, 0.1);
  const pctOf = (seconds: number): string => `${String(Math.max(0, Math.min(100, (seconds / safeTotal) * 100)))}%`;
  const progress = Math.max(0, Math.min(1, currentTime / safeTotal));
  const step = safeTotal > 120 ? 20 : safeTotal > 60 ? 10 : safeTotal > 20 ? 5 : 2;
  const ticks: number[] = [];
  for (let tick = 0; tick <= safeTotal + 0.01; tick += step) ticks.push(Math.min(safeTotal, tick));
  const shownCut = activeCutIndex === undefined ? timeline.cuts[0] : timeline.cuts[activeCutIndex];

  return <div className="oh-story-timeline" role="region" aria-label={t("drama.timeline")}>
    <div className="oh-story-timeline-header">
      <span className="oh-story-timeline-now">
        {shownCut !== undefined ? `${t(timeline.source === "cutlist" ? "drama.cut.number" : "drama.shot.number", { number: shownCut.label })} · ${shownCut.title}` : t("drama.timeline.empty")}
      </span>
      <span className="oh-story-timeline-clock">
        <em>{formatClock(currentTime)} / {formatClock(safeTotal)}</em>
        <small>{plural(timeline.source === "cutlist" ? "drama.timeline.cutList" : "drama.timeline.shots", timeline.cuts.length)}</small>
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
        <span className="oh-story-tl-label">{t("drama.timeline.picture")}</span>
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
              aria-label={t("drama.timeline.cut", { label: cut.label, title: cut.title })}
              aria-pressed={active}
              onClick={() => { onSeek(cut.startSeconds, idx); }}
            >{cut.label}</button>;
          })}
        </div>
      </div>

      {timeline.subtitles.length > 0 && <div className="oh-story-tl-row">
        <span className="oh-story-tl-label">{t("drama.timeline.lines")}</span>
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
              aria-label={t("drama.timeline.line", { text: sub.text })}
              onClick={() => { onSeek(sub.startSeconds, sub.cutIndex); }}
            >{sub.text}</button>;
          })}
        </div>
      </div>}

      {timeline.audioCues.length > 0 && <div className="oh-story-tl-row">
        <span className="oh-story-tl-label">{t("drama.audio")}</span>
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
              title={`${t(AUDIO_LABELS[cue.kind])} · ${cue.label}`}
              aria-label={t("drama.timeline.sound", { label: cue.label })}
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
/** A card that a click or Enter selects, unless the press was meant for a control in it. */
function selectableCard({ selectedId, onSelect }: Pick<Props, "selectedId" | "onSelect">, label: string, id: string, selectedRef: Ref<HTMLElement>) {
  return {
    role: "group",
    tabIndex: 0,
    "aria-label": label,
    ref: selectedId === id ? selectedRef : undefined,
    "data-selected": selectedId === id || undefined,
    onKeyDown: (event: ReactKeyboardEvent) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onSelect(id);
      }
    },
    onClick: (event: ReactMouseEvent) => {
      if (event.target instanceof Element && event.target.closest(INTERACTIVE_CARD_DESCENDANTS) !== null) return;
      onSelect(id);
    }
  };
}

/** One card in 设定: a reference picture or a piece of music. */
function AssetCard({ entry, label, kind, selectedRef, versions, selected, chip, description, order, orderNote, prompts, children, ...props }: Pick<Props, "selectedId" | "onSelect" | "selections" | "onSelectionsChange" | "updatingPaths" | "onNavigate"> & {
  readonly entry: DramaDocumentTarget & { readonly title: string };
  readonly label: string;
  readonly kind: CardKind;
  readonly selectedRef: Ref<HTMLElement>;
  readonly versions: readonly DramaMediaVersion[];
  readonly selected: DramaMediaVersion | undefined;
  /** What the card lacks, while it has no result. */
  readonly chip?: string | undefined;
  readonly description: string;
  readonly order: string;
  readonly orderNote: OrderNoteFor;
  readonly prompts: ReactNode;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const status = selected === undefined ? chip : t("drama.generated");
  return <article className={`oh-story-asset-card${kind === "music" ? " oh-story-music-card" : ""}`} {...selectableCard(props, label, entry.id, selectedRef)}>
    <div className="oh-story-asset-media" data-kind={kind}>{selected === undefined ? <div className="oh-story-asset-placeholder" aria-hidden="true">{t(CARD_MARKS[kind])}</div> : <MediaPreview version={selected} />}<small>{t(CARD_LABELS[kind])}</small></div>
    <div className="oh-story-asset-head"><h3>{entry.title}</h3>{status !== undefined && <span className="oh-story-status-chip" data-status={selected === undefined ? "warning" : "ready"}><i aria-hidden />{status}</span>}</div>
    <p className="oh-story-asset-description">{description}</p>
    <div className="oh-story-card-actions">{children}</div>
    {orderNote(order)}
    {versions.length > 1 && <VersionStrip targetId={entry.id} versions={versions} selectedVersionId={selected?.id} selections={props.selections} onSelectionsChange={props.onSelectionsChange} />}
    <details className="oh-story-card-details"><summary>{t("drama.source")}</summary>{prompts}<SourceButton {...props} entry={entry} /></details>
  </article>;
}

/** A button that places an order: it stays locked while the order named by `order` is on its way. */
function OrderButton({ submittingIds, order, quiet, disabled, title, onClick, children }: {
  readonly submittingIds: ReadonlySet<string>;
  readonly order: string;
  /** There is a result already, so asking again is the lesser action. */
  readonly quiet?: boolean;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly onClick: (event: ReactMouseEvent) => void;
  readonly children: string;
}) {
  const { t } = useI18n();
  const busy = submittingIds.has(order);
  return <button type="button" data-quiet={quiet === true ? "true" : undefined} disabled={disabled === true || busy} title={title} onClick={onClick}>{busy ? t("drama.order.sending") : children}</button>;
}

function SourceButton({ entry: { path, offset, id }, updatingPaths, onNavigate }: Pick<Props, "updatingPaths" | "onNavigate"> & { readonly entry: DramaDocumentTarget }) {
  const { t } = useI18n();
  return <><button type="button" disabled={updatingPaths?.includes(path)} onClick={() => { onNavigate({ path, offset, id }); }}>{t("shared.document.viewSource")}</button><small>{id}</small></>;
}

function Thumbnail({ media, title }: { readonly media: DramaMediaVersion; readonly title: string }) {
  return media.kind === "image" ? <img src={media.url} alt={title} loading="lazy" /> : <video src={media.url} muted playsInline preload="metadata" />;
}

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

const PROMPT_LABELS = {
  keyframe: { name: "drama.keyframe", edit: "drama.prompt.edit.keyframe" },
  video: { name: "drama.video", edit: "drama.prompt.edit.video" },
  image: { name: "drama.image", edit: "drama.prompt.edit.image" },
  music: { name: "drama.music" },
  range: { name: "drama.prompt.range" }
} as const satisfies Record<string, { readonly name: PlainKey; readonly edit?: PlainKey }>;

function PromptText({ kind, text, onEdit }: { readonly text: string | undefined } & (
  | { readonly kind: "keyframe" | "video" | "image"; readonly onEdit: (() => void) | undefined }
  | { readonly kind: "music" | "range"; readonly onEdit?: undefined }
)) {
  const { t } = useI18n();
  return <><strong>{t(PROMPT_LABELS[kind].name)}{onEdit !== undefined && <button type="button" aria-label={t(PROMPT_LABELS[kind].edit)} onClick={onEdit}>{t("drama.prompt.edit")}</button>}</strong><p>{text?.trim() || t("drama.prompt.none")}</p></>;
}

/** The document each section is read from. `draft` tells the Agent what is missing and what to do about it, in the creator's words. */
const MISSING_CONTENT = {
  shots: { file: "分镜.md", missing: "drama.missing.storyboard", title: "drama.missing.shots", discuss: "drama.missing.shots.discuss", draft: "drama.missing.shots.draft" },
  design: { file: "图片提示词.md", missing: "drama.missing.imagePrompts", title: "drama.missing.design", discuss: "drama.missing.design.discuss", draft: "drama.missing.design.draft" },
  canvas: { file: "分镜.md", missing: "drama.missing.storyboard", title: "drama.missing.canvas", discuss: "drama.missing.canvas.discuss", draft: "drama.missing.canvas.draft" }
} as const;

function MissingDocument({ production: { episodeDirectory, documentPaths }, updatingPaths, onNavigate, onContinueInChat, reading, content }: Pick<Props, "production" | "updatingPaths" | "onNavigate" | "onContinueInChat"> & {
  /** Set while a document that could show something here was not read yet. */
  readonly reading: string | undefined;
  readonly content: keyof typeof MISSING_CONTENT;
}) {
  const { t } = useI18n();
  if (reading !== undefined) return <div className="oh-story-production-empty" role="status"><strong>{reading}</strong></div>;
  const { file, missing, title, discuss, draft } = MISSING_CONTENT[content];
  const document = `${episodeDirectory}/${file}`;
  const present = documentPaths.includes(document);
  return <div className="oh-story-production-empty">
    <strong>{t(title)}</strong>
    <p>{present ? t("drama.missing.unreadable", { file }) : t(missing)}</p>
    {present
      ? <button type="button" disabled={updatingPaths?.includes(document)} onClick={() => { onNavigate({ path: document, offset: 0, id: document }); }}>{t("drama.missing.open", { file })}</button>
      : onContinueInChat !== undefined && <button type="button" onClick={() => { onContinueInChat(undefined, t(draft, { episode: episodeDirectory.split("/").at(-1) ?? "" })); }}>{t(discuss)}</button>}
  </div>;
}

function ReferenceButton({ id, production, documents, onNavigate, updatingPaths }: { readonly updatingPaths?: readonly string[] | undefined; readonly id: string; readonly production: DramaEpisodeProduction; readonly documents?: Readonly<Record<string, string>> | undefined; readonly onNavigate: (target: DramaDocumentTarget) => void }) { const { t, text } = useI18n(); const target = production.targets.get(id); const name = targetDisplayName(production, id, documents); return <button type="button" title={id} disabled={target === undefined || updatingPaths?.includes(target.path)} onClick={(event) => { event.stopPropagation(); if (target !== undefined) onNavigate(target); }}>{name === id ? t("drama.source.linked") : text(name)}</button>; }
function MediaPreview({ version, interactive = true }: { readonly version: DramaMediaVersion; readonly interactive?: boolean }) {
  if (isAudioMediaVersion(version)) {
    return <audio className="oh-story-media-preview oh-story-audio-preview" src={version.url} controls={interactive} preload="metadata" />;
  }
  return version.kind === "image" ? <img className="oh-story-media-preview" src={version.url} alt={version.targetId} loading="lazy" /> : <video className="oh-story-media-preview" src={version.url} controls={interactive} muted={!interactive} preload="metadata" />;
}
function VersionStrip({ targetId, versions, selectedVersionId, selections, onSelectionsChange }: { readonly targetId: string; readonly versions: readonly DramaMediaVersion[]; readonly selectedVersionId?: string | undefined; readonly selections: Readonly<Record<string, string>>; readonly onSelectionsChange: (value: Record<string, string>) => void }) { const { t } = useI18n(); const selected = selectedVersionId ?? versions.find((version) => version.id === selections[targetId])?.id ?? versions.at(-1)?.id; return <div className="oh-story-version-strip" aria-label={t("drama.versions", { title: targetId })}>{versions.map((version, index) => <button type="button" aria-pressed={version.id === selected} aria-label={t("drama.versions.select", { title: targetId, number: index + 1 })} data-selected={version.id === selected || undefined} key={version.id} onClick={(event) => { event.stopPropagation(); onSelectionsChange({ ...selections, [targetId]: version.id }); }}><MediaPreview version={version} interactive={false} /><span>V{String(index + 1)}</span></button>)}</div>; }
