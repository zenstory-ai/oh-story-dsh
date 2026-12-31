/** Which production jobs a media run and a result belong to, and what that means for ordering them again. */
import { isLiveRun, type MediaRun } from "./background-work.js";
import { targetDisplayName, type DramaEpisodeProduction } from "./drama-production.js";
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

const REASONS: Partial<Record<MediaRun["status"], string>> = {
  failed: "这次生成没有正常完成。",
  stopped: "这次生成已在本机停止。",
  interrupted: "DSH 中途关闭，这次生成被打断了。",
  lost: "有一次生成没有结束记录，它可能还在运行。",
  elsewhere: "原来的对话里可能还在生成它，这里看不到是否完成。"
};

/**
 * What to tell the creator when this job's last run ended without finishing, or when one was lost sight
 * of. The latter is said whatever happened since: a collect that was refused does not end it.
 */
export function endedEarly(job: ProductionJob, jobs: readonly ProductionJob[], runs: readonly MediaRun[]): string | undefined {
  const last = runsOf(job, jobs, runs).at(-1);
  const reasons = new Set([last, unseenRun(job, jobs, runs)].map((run) => run && REASONS[run.status]));
  const reason = [...reasons].join("");
  return reason === "" ? undefined : `${reason}供应商可能已经接单并计费，请先在对话里检查并取回成果，不要直接重新生成。`;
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
  readonly refusal?: string;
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
      const refusal = !namesJob(live, job.id) ? `后台有生成任务在运行，工作台认不出里面有没有「${name}」。请等它结束，避免重复扣费。`
        : targets === undefined ? `有一批${kind === "image" ? "图片" : "视频"}正在生成，工作台认不出里面有没有「${name}」。请等它完成，避免重复扣费。`
          : `「${name}」正在生成，请等它完成；要重新生成，先到「生成任务」里停止它。`;
      return { refusal, unseen: [] };
    }
    const run = unseenRun(job, jobs, runs);
    const delivered = job.status === "succeeded" && job.uncounted !== true || versions.some((version) => isTarget(version.targetId) && mediaVersionMatchesJob(version, job.id));
    if (run !== undefined && !delivered) unseen.push({ id: job.id, run });
  }
  return { unseen };
}

/** What the creator confirms before ordering all the same. `subject` names the shot, or counts those of a batch. */
export function orderQuestion(subject: string, unseen: readonly UnseenJob[]): string {
  const reason = unseen.every(({ run }) => run.status === "elsewhere")
    ? "可能还在原来的对话里生成，这里看不到是否完成"
    : "以前的生成没有结束记录，可能还在运行";
  return `${subject}${reason}。现在重新生成，可能会重复扣费。`;
}
