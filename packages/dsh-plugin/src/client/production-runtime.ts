import { dramaPath, inDramaProject } from "../creative-paths.js";
import type { PreparationEnded, ValidatedProductionIntent } from "../production-intent.js";
import type { MediaRun } from "./background-work.js";
import { message, type PlainKey, type UiText } from "./i18n.js";
import { endedEarly, generatingRun, listedTargets, mayBeComplete, mediaVersionMatchesJob, namesJob } from "./production-media-runs.js";

export type ProductionJobKind = "image" | "video" | "composition";
export type ProductionJobStatus = "preparing" | "awaiting_confirmation" | "pending" | "running" | "dispatched_unknown" | "succeeded" | "failed" | "canceled";

/** One name per state, wherever a job is shown. */
export const PRODUCTION_STATUS_LABELS: Readonly<Record<ProductionJobStatus, PlainKey>> = {
  preparing: "drama.status.preparing",
  awaiting_confirmation: "drama.status.waiting",
  pending: "drama.status.queued",
  running: "drama.status.generating",
  dispatched_unknown: "drama.status.unknown",
  succeeded: "shared.completed",
  failed: "shared.failed",
  canceled: "drama.status.canceled"
};

const UNFINISHED: ReadonlySet<ProductionJobStatus> = new Set(["preparing", "awaiting_confirmation", "pending", "running"]);

/** Whether the job still waits for the queue, the creator or the generation itself. */
export function jobUnfinished(job: ProductionJob): boolean {
  return UNFINISHED.has(job.status);
}

export interface ProductionMediaVersion {
  readonly id: string;
  readonly targetId: string;
  readonly kind: "image" | "video" | "audio";
  readonly url: string;
  /** Workspace-relative path when the result is owned by the DSH FileSystem. */
  readonly path?: string | undefined;
}

export interface ProductionJob {
  readonly id: string;
  readonly targetId: string;
  /** Everything the creator ordered with this job in the workbench. Absent on a job the Agent registered. */
  readonly orderedIds?: readonly string[] | undefined;
  /** Registered before this Session was forked, so a run of the original Session may be generating it. */
  readonly inherited?: true | undefined;
  readonly kind: ProductionJobKind;
  readonly status: ProductionJobStatus;
  readonly progress: number;
  readonly prompt: string;
  readonly error?: UiText | undefined;
  readonly output?: ProductionMediaVersion | undefined;
  readonly expectedOutputs: number;
  /** The Agent registered the job without saying how many files it makes, so `expectedOutputs` is a guess. */
  readonly uncounted?: true | undefined;
  readonly completedOutputs: number;
  /**
   * Deliverable whose name the job cannot influence. Drama Skills 0.7 renders the
   * assembled cut to a fixed path, so it carries no job id to correlate on.
   */
  readonly outputPath?: string | undefined;
  /** Versions already at `outputPath` when the job was dispatched, so an earlier cut never completes it. */
  readonly supersededOutputIds?: readonly string[] | undefined;
}

export interface ProductionSequenceItem {
  readonly shotId: string;
  /** Creator-chosen source for this cut; absent keeps automatic video-first resolution. */
  readonly sourceVersionId?: string | undefined;
  /** Resolved source used for preview and composition; recomputed as media changes. */
  readonly versionId?: string | undefined;
}

export interface CanvasPoint {
  readonly x: number;
  readonly y: number;
}

export interface ProductionQueueEntry {
  readonly id: string;
  readonly preview: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/**
 * DSH Queue rows from the host `inbox` projection's `next-turn` list. DSH 0.1.7 removed
 * `SessionSnapshot.queue`; reading it threw and blanked the whole workbench (#50). The
 * projection is wire JSON and absent without agent-loop, so every row is checked rather than
 * trusted. Like DSH's own QueueDock, a row whose prompt RPC already has a transcript echo is
 * a turn being claimed, not a queued one. The preview is the row's full text: the job-id label
 * is matched against it, and the old 200-character preview could cut that label off.
 */
export function productionQueueFromInbox(rows: unknown, claimedRequestIds: ReadonlySet<string> = new Set()): ProductionQueueEntry[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const item = record(row);
    if (item === undefined || typeof item.id !== "string" || !Array.isArray(item.content)) return [];
    const source = record(item.source);
    if (source?.kind === "user" && typeof source.rpcId === "string" && claimedRequestIds.has(source.rpcId)) return [];
    const preview = item.content.flatMap((block) => {
      const value = record(block);
      return value?.type === "text" && typeof value.text === "string" ? [value.text] : [];
    }).join(" ");
    return [{ id: item.id, preview }];
  });
}

export function createPendingJob(input: {
  readonly id: string;
  readonly targetId: string;
  readonly orderedIds?: readonly string[] | undefined;
  readonly kind: ProductionJobKind;
  readonly prompt: string;
  readonly expectedOutputs?: number | undefined;
  readonly outputPath?: string | undefined;
  readonly supersededOutputIds?: readonly string[] | undefined;
}): ProductionJob {
  return {
    id: input.id,
    targetId: input.targetId,
    orderedIds: input.orderedIds,
    kind: input.kind,
    status: "pending",
    progress: 0,
    prompt: input.prompt,
    expectedOutputs: Math.max(1, Math.floor(input.expectedOutputs ?? 1)),
    completedOutputs: 0,
    outputPath: input.outputPath,
    supersededOutputIds: input.supersededOutputIds
  };
}

/** Once the turn that prepares the job is over, the creator reads it in Chat: usually the parameters to confirm, sometimes what was still missing. */
export function endPreparation(jobs: readonly ProductionJob[], { jobId, outcome }: PreparationEnded): ProductionJob[] {
  return jobs.map((job): ProductionJob => {
    if (job.id !== jobId || job.status !== "preparing") return job;
    if (outcome === "shown") return { ...job, status: "awaiting_confirmation" };
    return outcome === "stopped"
      ? { ...job, status: "canceled" }
      : { ...job, status: "failed", error: message("drama.job.interrupted") };
  });
}

/**
 * The jobs after one was called off before the creator confirmed it, by the creator or as the Agent
 * reports. One that was started stays: something may run for it and be charged.
 */
export function withdrawUnconfirmed(jobs: readonly ProductionJob[], jobId: string): ProductionJob[] {
  return jobs.map((job): ProductionJob => (
    job.id === jobId && (job.status === "preparing" || job.status === "awaiting_confirmation")
      ? { ...job, status: "canceled", progress: 0 }
      : job));
}

/**
 * The jobs after the creator stopped one. That ends the turn, not a run which may belong to the job: when
 * one failed or was lost sight of, the job may still be charged, so it does not count as canceled.
 */
export function cancelJob(jobs: readonly ProductionJob[], jobId: string, mediaRuns: readonly MediaRun[]): ProductionJob[] {
  return jobs.map((job): ProductionJob => {
    if (job.id !== jobId) return job;
    const error = endedEarly(job, jobs, mediaRuns);
    return error === undefined ? { ...job, status: "canceled", progress: 0 } : { ...job, status: "dispatched_unknown", error };
  });
}

/**
 * The jobs after the Agent registered one it is about to run. A job ordered in the workbench keeps its
 * target and kind: the Agent names a batch in its own words, which would lose track of what is in it.
 */
export function trackJob(
  jobs: readonly ProductionJob[],
  intent: Extract<ValidatedProductionIntent, { readonly action: "track_job" }>,
  inherited: true | undefined
): ProductionJob[] {
  const { jobId, targetId, jobKind: kind, prompt, expectedOutputs } = intent;
  const known = jobs.find((job) => job.id === jobId);
  if (known === undefined) {
    const count = expectedOutputs ?? listedTargets(targetId)?.length;
    return [...jobs, {
      ...createPendingJob({ id: jobId, targetId, kind, prompt: prompt ?? "", expectedOutputs: count }),
      inherited,
      uncounted: count === undefined ? true : undefined,
      status: "running",
      progress: 10
    }];
  }
  return jobs.map((job) => job !== known ? job : {
    ...job,
    ...job.orderedIds === undefined ? { targetId, kind } : {},
    status: "running",
    progress: Math.max(10, job.progress),
    prompt: prompt ?? job.prompt,
    expectedOutputs: expectedOutputs ?? job.expectedOutputs,
    uncounted: expectedOutputs === undefined ? job.uncounted : undefined,
    error: undefined
  });
}

export function selectedVersionForTarget(
  targetId: string,
  versions: readonly ProductionMediaVersion[],
  selections: Readonly<Record<string, string>>,
  kind?: ProductionMediaVersion["kind"]
): ProductionMediaVersion | undefined {
  const candidates = versions.filter((version) => version.targetId === targetId && (kind === undefined || version.kind === kind));
  return candidates.find((version) => version.id === selections[targetId]) ?? candidates.at(-1);
}

/**
 * Upstream's edit stage owns what it writes under 制作成果/成片/ — the cut, its segments, and clips
 * normalised into 成片/规格统一/ — so none of it is a new version of a shot or asset, even when a
 * filename carries that shot's or MOTION's ID.
 */
const EDIT_OUTPUT_DIRECTORY = /(?:^|\/)制作成果\/成片\//u;

export function mediaTargetFromPath(path: string, knownTargets: readonly string[]): string | undefined {
  if (EDIT_OUTPUT_DIRECTORY.test(path)) return undefined;
  const upper = path.toLocaleUpperCase();
  const segments = upper.split("/");
  const filename = segments.at(-1) ?? "";
  return [...knownTargets].sort((left, right) => right.length - left.length).find((target) => {
    const canonical = target.toLocaleUpperCase();
    return segments.includes(canonical)
      || filename === canonical
      || filename.startsWith(`${canonical}.`)
      || filename.startsWith(`${canonical}-`);
  });
}

export function outputsForJob(job: ProductionJob, versions: readonly ProductionMediaVersion[]): ProductionMediaVersion[] {
  const matched = job.outputPath === undefined
    ? versions.filter((version) => mediaVersionMatchesJob(version, job.id))
    : (() => {
        const superseded = new Set(job.supersededOutputIds ?? []);
        return versions.filter((version) => version.path === job.outputPath && !superseded.has(version.id));
      })();
  const seen = new Set<string>();
  return matched.filter((version) => {
    if (seen.has(version.id)) return false;
    seen.add(version.id);
    return true;
  });
}

/**
 * True while a composition the creator already dispatched has not settled. Every composition
 * for an episode renders to the same upstream path, so a second one dispatched now would be
 * completed by the first one's cut — and, once marked succeeded, could no longer be removed
 * from the DSH Queue.
 */
export function compositionInFlight(jobs: readonly ProductionJob[]): boolean {
  return jobs.some((job) => job.kind === "composition"
    && (job.status === "awaiting_confirmation" || job.status === "pending" || job.status === "running"));
}

/**
 * A composition whose Turn ended without a cut stays dispatched_unknown so a late cut can still
 * complete it, and compositionInFlight lets the creator compose again. Both render to the same
 * upstream path, so once a new composition is dispatched its cut would complete the old job too.
 * Fail the old one instead, keeping the check findings its error already reports.
 */
export function settleSupersededCompositions(jobs: readonly ProductionJob[], next: ProductionJob): ProductionJob[] {
  if (next.kind !== "composition") return [...jobs];
  return jobs.map((job) => (
    job.id !== next.id
    && job.kind === "composition"
    && job.status === "dispatched_unknown"
    && (job.targetId === next.targetId || (job.outputPath !== undefined && job.outputPath === next.outputPath))
      ? { ...job, status: "failed" }
      : job
  ));
}

export function referencesForTarget(
  targetId: string,
  production: {
    readonly shots: readonly {
      readonly id: string;
      readonly references: readonly string[];
      readonly motion?: { readonly id: string } | undefined;
      readonly group?: { readonly id: string } | undefined;
    }[];
    readonly motions?: readonly { readonly id: string; readonly shotId?: string | undefined }[] | undefined;
    readonly groups?: readonly { readonly id: string; readonly memberShotIds: readonly string[] }[] | undefined;
  },
  versions: readonly ProductionMediaVersion[],
  selections: Readonly<Record<string, string>>,
  libraryVersions: readonly ProductionMediaVersion[] = versions,
  manualReferences: Readonly<Record<string, readonly string[]>> = {}
): ProductionMediaVersion[] {
  const directShot = production.shots.find((item) => item.id === targetId);
  const group = production.groups?.find((item) => item.id === targetId);
  const motion = production.motions?.find((item) => item.id === targetId);
  const shots = directShot !== undefined
    ? [directShot]
    : group !== undefined
      ? production.shots.filter((item) => group.memberShotIds.includes(item.id) || item.group?.id === targetId)
      : motion?.shotId !== undefined
        ? production.shots.filter((item) => item.id === motion.shotId)
        : production.shots.filter((item) => item.group?.id === targetId || item.motion?.id === targetId);
  if (shots.length === 0) return [];
  const declaredIds = new Set(shots.flatMap((shot) => shot.references));
  const declared = [...declaredIds].flatMap((id) => {
    const version = selectedVersionForTarget(id, versions, selections, "image");
    return version === undefined ? [] : [version];
  });
  const manualKeys = new Set<string>([targetId, ...shots.map((shot) => shot.id)]);
  const manual = [...manualKeys].flatMap((key) => manualReferences[key] ?? []).flatMap((id) => {
    const version = libraryVersions.find((item) => item.id === id && item.kind === "image");
    return version === undefined ? [] : [version];
  });
  return [...new Map([...declared, ...manual].map((version) => [version.id, version])).values()];
}

export function mediaBelongsToEpisode(path: string | undefined, episodeDirectory: string): boolean {
  if (path === undefined) return true;
  if (path.startsWith(`${episodeDirectory}/`)) return true;
  // `我的短剧/剧集/EP001` is delivered to `我的短剧/交付/EP001`.
  const drama = dramaPath(episodeDirectory);
  return drama !== undefined && path.startsWith(`${inDramaProject(drama.project, drama.inProject.replace(/^剧集\//u, "交付/"))}/`);
}

export function sequenceSourceEligible(shotId: string, version: ProductionMediaVersion): boolean {
  return version.kind === "video"
    ? version.targetId === shotId
    : version.kind === "image" && (version.targetId === shotId || version.targetId.startsWith("IMG-"));
}

export function queuedItemForJob(jobId: string, queue: readonly ProductionQueueEntry[]): ProductionQueueEntry | undefined {
  if (jobId.trim() === "") return undefined;
  const escaped = jobId.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  // The prompts label the id as 「任务 ID：<id>」. Anchor on that label so an id merely quoted inside
  // another job's output paths cannot mark this job as queued.
  const labelled = new RegExp(`任务\\s*ID\\s*[：:]\\s*${escaped}(?:[\\s.,;、。]|$)`, "u");
  return queue.find((item) => labelled.test(item.preview));
}

/** The job the running turn works on, which stopping the turn stops. One that waits for the creator is not. */
export function activeProductionJobId(
  jobs: readonly ProductionJob[],
  queue: readonly ProductionQueueEntry[],
  sessionRunning: boolean
): string | undefined {
  if (!sessionRunning) return undefined;
  return [...jobs].reverse().find((job) => (
    jobUnfinished(job) && job.status !== "awaiting_confirmation" && queuedItemForJob(job.id, queue) === undefined
  ))?.id;
}

/** Below 100 while the job is unfinished, also when its count was only a guess. */
function progressOf(job: ProductionJob, outputs: number): number {
  return Math.min(99, Math.round(outputs / job.expectedOutputs * 100));
}

/** Reconcile the lightweight Session projection against DSH Queue/Turn state and real workspace outputs. */
export function reconcileProductionJobs(
  jobs: readonly ProductionJob[],
  queue: readonly ProductionQueueEntry[],
  sessionRunning: boolean,
  versions: readonly ProductionMediaVersion[],
  mediaRuns: readonly MediaRun[] = []
): ProductionJob[] {
  const latestPending = [...jobs].reverse().find((job) => (
    job.status === "pending" && queuedItemForJob(job.id, queue) === undefined
  ));

  // Retire an unfinished composition only once a newer one actually runs, and before outputs are
  // matched, so the newer cut cannot complete it. A dispatch that fails or is withdrawn from the
  // Queue leaves the older one to be finished in Chat.
  const settleCompositions = (list: readonly ProductionJob[]): ProductionJob[] => list
    .filter((job) => job.kind === "composition" && job.status === "running")
    .reduce((current, running) => settleSupersededCompositions(current, running), [...list]);
  // The turn that prepared a job may have been cut short, and the Agent asked to go on later. A run that
  // names the job then proves that it was started after all, also when nobody registered it or it is over
  // by now. A cut is assembled without a media run.
  const resumed = (job: ProductionJob): ProductionJob => (
    (job.status === "canceled" || job.status === "failed") && job.kind !== "composition"
    && mediaRuns.some((run) => namesJob(run, job.id))
      ? { ...job, status: "running", error: undefined }
      : job);
  const reconciled = settleCompositions(jobs).map(resumed).map((job): ProductionJob => {
    const queued = queuedItemForJob(job.id, queue) !== undefined;
    // A terminal job is never revived by a result that arrived later. This matters most for
    // `outputPath`: a shared deliverable name carries no job identity, so without this guard
    // the next cut would complete a job the creator canceled, and bury the error a failed one
    // reported. A job-id correlated failure keeps its old behaviour — that output really is its own.
    // Nobody said how much a batch holds when it is `uncounted`, so a later run can still belong to it.
    if (job.status === "canceled" || job.status === "succeeded" && job.uncounted !== true) return job;
    if (job.status === "failed" && job.outputPath !== undefined) return job;
    const outputs = outputsForJob(job, versions);

    if (outputs.length >= job.expectedOutputs && mayBeComplete(job, jobs, mediaRuns)) {
      return {
        ...job,
        status: "succeeded",
        progress: 100,
        completedOutputs: outputs.length,
        output: outputs[0],
        error: undefined
      };
    }
    // A media run outlives the turn that started it, so while one is live the turn's end settles nothing.
    if (generatingRun(job, jobs, mediaRuns) !== undefined) {
      return { ...job, status: "running", progress: Math.max(10, progressOf(job, outputs.length)), completedOutputs: outputs.length, error: undefined };
    }
    // During a turn a run that names no job may be an earlier one, and this job's own is still to come.
    const stoppedShort = !sessionRunning || mediaRuns.some((run) => namesJob(run, job.id)) ? endedEarly(job, jobs, mediaRuns) : undefined;
    if (stoppedShort !== undefined && !queued && (job.status === "running" || job.status === "dispatched_unknown")) {
      return { ...job, status: "dispatched_unknown", completedOutputs: outputs.length, error: stoppedShort };
    }
    if ((job.status === "preparing" || job.status === "awaiting_confirmation") && outputs.length === 0) return job;
    if (job.status === "running" && queued && outputs.length === 0) return { ...job, status: "pending", progress: 0 };
    if (job.status === "pending" && sessionRunning && !queued && job === latestPending) {
      return { ...job, status: "running", progress: Math.max(10, job.progress), error: undefined };
    }
    if (!sessionRunning && !queued && (job.status === "running" || job.status === "dispatched_unknown")) {
      return {
        ...job,
        status: "dispatched_unknown",
        progress: progressOf(job, outputs.length),
        completedOutputs: outputs.length,
        // Assembly is local ffmpeg, so nothing was billed: a missing cut usually means edit_tool
        // check blocked the render, and those findings — not a billing warning — are what to show.
        error: outputs.length > 0
          ? message("drama.job.foundSome", { found: outputs.length, expected: job.expectedOutputs })
          : job.kind === "composition"
            ? message("drama.job.noFinalCut")
            : message("drama.job.foundNone")
      };
    }
    if (outputs.length > 0) {
      // A turn takes nothing back that is known about an earlier run, such as that it may still be charged.
      const settled = job.status === "failed" || job.status === "dispatched_unknown" && endedEarly(job, jobs, mediaRuns) !== undefined;
      return {
        ...job,
        status: settled ? job.status : queued ? "pending" : "running",
        progress: Math.max(10, progressOf(job, outputs.length)),
        completedOutputs: outputs.length,
        error: settled ? job.error : undefined
      };
    }
    return job;
  });
  return settleCompositions(reconciled);
}

export function reconcileSequence(
  shotIds: readonly string[],
  current: readonly ProductionSequenceItem[],
  versions: readonly ProductionMediaVersion[],
  selections: Readonly<Record<string, string>>,
  episodeDirectory?: string
): ProductionSequenceItem[] {
  const scopedVersions = episodeDirectory === undefined
    ? versions
    : versions.filter((version) => mediaBelongsToEpisode(version.path, episodeDirectory));
  const shotSet = new Set(shotIds);
  const preserved = current.filter((item) => shotSet.has(item.shotId));
  const present = new Set(preserved.map((item) => item.shotId));
  const appended: ProductionSequenceItem[] = shotIds.filter((shotId) => !present.has(shotId)).map((shotId) => ({ shotId }));
  return [...preserved, ...appended].map((item) => {
    if (item.sourceVersionId !== undefined) {
      const explicit = scopedVersions.find((version) => version.id === item.sourceVersionId && sequenceSourceEligible(item.shotId, version));
      return { ...item, versionId: explicit?.id };
    }
    // A produced video remains the preferred cut source even when the version strip currently
    // points at its earlier keyframe. Static assembly is the fallback: use an explicitly selected
    // SHOT/IMG image first, otherwise the current shot's accepted keyframe. Never pull an image
    // from another target merely because it happened to arrive last.
    const video = selectedVersionForTarget(item.shotId, scopedVersions, selections, "video");
    const selectedImageId = selections[item.shotId];
    const selectedImage = selectedImageId === undefined ? undefined : scopedVersions.find((version) => (
      version.id === selectedImageId
      && version.kind === "image"
      && (version.targetId === item.shotId || version.targetId.startsWith("IMG-"))
    ));
    const shotImage = selectedVersionForTarget(item.shotId, scopedVersions, selections, "image");
    const preservedImage = scopedVersions.find((version) => (
      version.id === item.versionId && version.kind === "image" && version.targetId.startsWith("IMG-")
    ));
    const image = selectedImage ?? shotImage ?? preservedImage;
    return { shotId: item.shotId, versionId: video?.id ?? image?.id };
  });
}

/** Why a shot cannot go into the final cut: it has no picture, the chosen one is gone, or its file cannot be read. */
export interface SequenceIssue {
  /** Its place in the sequence. */
  readonly index: number;
  readonly shotId: string;
  readonly reason: "noImage" | "gone" | "unreadable";
}

export function sequenceIssues(sequence: readonly ProductionSequenceItem[], versions: readonly ProductionMediaVersion[], episodeDirectory?: string): SequenceIssue[] {
  const versionById = new Map(versions
    .filter((version) => episodeDirectory === undefined || mediaBelongsToEpisode(version.path, episodeDirectory))
    .map((version) => [version.id, version]));
  return sequence.flatMap(({ shotId, versionId, sourceVersionId }, index): SequenceIssue[] => {
    const version = versionId === undefined ? undefined : versionById.get(versionId);
    if (version === undefined || (version.kind !== "video" && version.kind !== "image")) {
      return [{ index, shotId, reason: sourceVersionId === undefined ? "noImage" : "gone" }];
    }
    return version.path === undefined ? [{ index, shotId, reason: "unreadable" }] : [];
  });
}

export function reorderSequence(sequence: readonly ProductionSequenceItem[], source: number, target: number): ProductionSequenceItem[] {
  if (!Number.isInteger(source) || !Number.isInteger(target)) return [...sequence];
  if (source < 0 || target < 0 || source >= sequence.length || target >= sequence.length || source === target) return [...sequence];
  const next = [...sequence];
  const [item] = next.splice(source, 1);
  if (item !== undefined) next.splice(target, 0, item);
  return next;
}
