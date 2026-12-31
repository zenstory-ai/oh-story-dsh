/** Which production jobs a media run and a result belong to, and what that means for ordering them again. */
import { isLiveRun, type MediaRun } from "./background-work.js";
import { targetDisplayName, type DramaEpisodeProduction } from "./drama-production.js";
import { message, pluralMessage, type PlainKey, type UiText } from "./i18n.js";
import { resolveSourceEntry } from "./production-prompts.js";
import type { ProductionJob, ProductionMediaVersion } from "./production-runtime.js";

const PRODUCTION_SCRIPT = "production_tool.py ";

/** Whether the command of a run says that it generates this job. */
export function namesJob(run: MediaRun, jobId: string): boolean {
  return run.label.startsWith(PRODUCTION_SCRIPT) && run.label.split(/[\s=]+/u).includes(jobId);
}

export function mediaVersionMatchesJob(version: ProductionMediaVersion, jobId: string): boolean {
  if (version.path === undefined || jobId.trim() === "") return false;
  const escaped = jobId.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const basename = version.path.split("/").at(-1) ?? "";
  return new RegExp(`(?:^|[-_.])${escaped}(?:[-_.]|$)`, "u").test(basename);
}

/** Leaves out the runs that belong to a job of another episode, so they are not taken for unnamed ones here. */
export function runsForEpisode(runs: readonly MediaRun[], jobs: Readonly<Record<string, readonly ProductionJob[]>>, episode: string | undefined): readonly MediaRun[] {
  const named = (run: MediaRun, own: boolean): boolean => Object.entries(jobs)
    .some(([directory, list]) => (directory === episode) === own && list.some((job) => namesJob(run, job.id)));
  return runs.filter((run) => named(run, true) || !named(run, false));
}

const isUnfinished = (job: ProductionJob): boolean => job.status === "running" || job.status === "dispatched_unknown" || job.status === "succeeded" && job.uncounted === true;

/**
 * The runs that can tell how this job stands: those that name it, or else, while it is unfinished, the
 * production runs that name no job, as when the Agent chose its own batch name. Such a run of the
 * original Session, ended or not, can only belong to a job registered there. A cut is assembled
 * without a media run.
 */
function runsOf(job: ProductionJob, jobs: readonly ProductionJob[], runs: readonly MediaRun[]): readonly MediaRun[] {
  if (job.kind === "composition") return [];
  const own = runs.filter((run) => namesJob(run, job.id));
  if (own.length > 0 || !isUnfinished(job)) return own;
  return runs.filter((run) => run.label.startsWith(PRODUCTION_SCRIPT)
    && (run.elsewhere !== true || job.inherited === true)
    && !jobs.some((item) => namesJob(run, item.id)));
}

/** The run of this Session that is, or may be, generating this job now. */
export function generatingRun(job: ProductionJob, jobs: readonly ProductionJob[], runs: readonly MediaRun[]): MediaRun | undefined {
  return runsOf(job, jobs, runs).findLast(isLiveRun);
}

/** A run whose end this Session can never see: it may still be going on, and be charged for. */
type UnseenRun = Pick<MediaRun, "status"> & Partial<Pick<MediaRun, "label">>;

/**
 * This job's run out of sight. A fork copies the log up to the last completed turn, so the original
 * Session may have started one that the copy does not know of.
 */
function unseenRun(job: ProductionJob, jobs: readonly ProductionJob[], runs: readonly MediaRun[]): UnseenRun | undefined {
  const known = runsOf(job, jobs, runs).findLast(({ status }) => status === "elsewhere" || status === "lost");
  if (known !== undefined || job.inherited !== true || job.kind === "composition" || !isUnfinished(job)) return known;
  return runs.some((run) => namesJob(run, job.id)) ? undefined : { status: "elsewhere" };
}

/** Whether every result of this job may be here: without a known count, not while a run may still add one. */
export function mayBeComplete(job: ProductionJob, jobs: readonly ProductionJob[], runs: readonly MediaRun[]): boolean {
  return job.uncounted !== true || generatingRun(job, jobs, runs) === undefined && unseenRun(job, jobs, runs) === undefined;
}

const REASONS: Partial<Record<MediaRun["status"], PlainKey>> = {
  failed: "drama.run.failed",
  stopped: "drama.run.stopped",
  interrupted: "drama.run.interrupted",
  lost: "drama.run.lost",
  elsewhere: "drama.run.elsewhere"
};

/**
 * What to tell the creator when this job's last run ended without finishing, or when one was lost sight
 * of. The latter is said whatever happened since: a collect that was refused does not end it.
 */
export function endedEarly(job: ProductionJob, jobs: readonly ProductionJob[], runs: readonly MediaRun[]): UiText | undefined {
  const last = runsOf(job, jobs, runs).at(-1);
  const [first, second] = new Set([last, unseenRun(job, jobs, runs)].flatMap((run) => (run && REASONS[run.status]) ?? []));
  if (first === undefined) return undefined;
  return message("drama.run.charged", { reason: second === undefined ? message(first) : message("drama.run.both", { first: message(first), second: message(second) }) });
}

const TARGET_ID = /^(?:SHOT|IMG|MOTION|GROUP)(?:-[A-Z0-9]+)+$/iu;

/** The targets a registered name spells out, unless it is a name of the Agent's own. */
export function listedTargets(targetId: string): readonly string[] | undefined {
  const listed = targetId.split(/[\s、，,;；]+/u).filter((id) => id !== "");
  return listed.every((id) => TARGET_ID.test(id)) ? listed : undefined;
}

/**
 * What a job generates. Undefined when its record does not list that much: after a page reload a batch
 * is known only by what the Agent registered, which may be a name of its own.
 */
function targetsOf(job: ProductionJob): readonly string[] | undefined {
  if (job.orderedIds !== undefined) return job.orderedIds;
  const listed = listedTargets(job.targetId);
  return listed !== undefined && listed.length >= job.expectedOutputs ? listed : undefined;
}

/** An earlier job that may include the target, and its run that may still be going on out of sight. */
export interface UnseenJob { readonly id: string; readonly run: UnseenRun }

export interface OrderCheck {
  /** Why the target must not be ordered now: a second order for it would be charged again. */
  readonly refusal?: UiText;
  /** What the creator must know, and confirm, before it is ordered. */
  readonly unseen: readonly UnseenJob[];
}

/** A job that does not say what it generates may include any target of its kind. */
export function checkOrder(
  production: DramaEpisodeProduction,
  targetId: string,
  kind: "image" | "video",
  jobs: readonly ProductionJob[],
  runs: readonly MediaRun[],
  versions: readonly ProductionMediaVersion[]
): OrderCheck {
  const source = (id: string): string => resolveSourceEntry(production, id.toLocaleUpperCase(), kind);
  const isTarget = (id: string): boolean => source(id) === source(targetId);
  const name = targetDisplayName(production, targetId);
  const unseen: UnseenJob[] = [];
  for (const job of jobs) {
    const targets = targetsOf(job);
    if (job.kind !== kind || targets?.some(isTarget) === false) continue;
    const live = generatingRun(job, jobs, runs);
    if (live !== undefined) {
      const refusal = message(!namesJob(live, job.id) ? "drama.refusal.background"
        : targets !== undefined ? "drama.refusal.generating"
          : kind === "image" ? "drama.refusal.images" : "drama.refusal.videos", { name });
      return { refusal, unseen: [] };
    }
    const run = unseenRun(job, jobs, runs);
    const delivered = job.status === "succeeded" && job.uncounted !== true || versions.some((version) => isTarget(version.targetId) && mediaVersionMatchesJob(version, job.id));
    if (run !== undefined && !delivered) unseen.push({ id: job.id, run });
  }
  return { unseen };
}

/** What the creator confirms before ordering all the same. `subject` is the shot's name, or the number of those in a batch. */
export function orderQuestion(subject: UiText | number, unseen: readonly UnseenJob[]): UiText {
  const elsewhere = unseen.every(({ run }) => run.status === "elsewhere");
  return typeof subject === "number"
    ? pluralMessage(elsewhere ? "drama.repeat.batchElsewhere" : "drama.repeat.batchLost", subject)
    : message(elsewhere ? "drama.repeat.elsewhere" : "drama.repeat.lost", { name: subject });
}
