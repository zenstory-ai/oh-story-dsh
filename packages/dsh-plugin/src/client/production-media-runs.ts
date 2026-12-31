/** Which production jobs a media run belongs to, and what that means for ordering them again. */
import { isLiveRun, type MediaRun } from "./background-work.js";
import { targetDisplayName, type DramaEpisodeProduction } from "./drama-production.js";
import { resolveSourceEntry } from "./production-prompts.js";
import type { ProductionJob } from "./production-runtime.js";

const PRODUCTION_SCRIPT = "production_tool.py ";

function names(run: MediaRun, jobId: string): boolean {
  return run.label.startsWith(PRODUCTION_SCRIPT) && run.label.split(/[\s=]+/u).includes(jobId);
}

/**
 * The run that tells how this job stands: a live one, else the newest. An attempt here that did not
 * finish, such as a refused collect, says nothing about a run that belongs to the original Session.
 */
export function runForJob(job: ProductionJob, runs: readonly MediaRun[]): MediaRun | undefined {
  const own = runs.filter((run) => names(run, job.id));
  const newest = own.at(-1);
  return own.findLast(isLiveRun)
    ?? (newest?.status === "finished" ? newest : own.findLast((run) => run.status === "elsewhere") ?? newest);
}

/** Leaves out the runs that belong to a job of another episode, so they are not taken for unnamed ones here. */
export function runsForEpisode(runs: readonly MediaRun[], jobs: Readonly<Record<string, readonly ProductionJob[]>>, episode: string | undefined): readonly MediaRun[] {
  const named = (run: MediaRun, own: boolean): boolean => Object.entries(jobs)
    .some(([directory, list]) => (directory === episode) === own && list.some((job) => names(run, job.id)));
  return runs.filter((run) => named(run, true) || !named(run, false));
}

/**
 * The run that is, or may be, generating this job now. A production run whose command names none of
 * the jobs, as when the Agent chose its own batch name, may belong to any running job that has no run
 * of its own. A cut is assembled without a media run.
 */
export function generatingRun(job: ProductionJob, jobs: readonly ProductionJob[], runs: readonly MediaRun[]): MediaRun | undefined {
  if (job.kind === "composition") return undefined;
  // The end of a run elsewhere never arrives here; only its results can tell.
  const maybeLive = (run: MediaRun): boolean => isLiveRun(run) || run.status === "elsewhere" && job.status !== "succeeded";
  const own = runForJob(job, runs);
  if (own !== undefined) return maybeLive(own) ? own : undefined;
  if (job.status !== "running") return undefined;
  const unnamed = runs.filter((run) => run.label.startsWith(PRODUCTION_SCRIPT) && !jobs.some((item) => names(run, item.id)));
  return unnamed.findLast(isLiveRun) ?? unnamed.findLast(maybeLive);
}

/** Why the workbench offers no stop button for a job that this run is, or may be, generating. */
export function backgroundNote(run: MediaRun): string {
  return run.status === "elsewhere"
    ? "在原来的对话里生成，这里看不到它是否完成。要查看或停止，请回到那个对话。"
    : "后台有生成任务在运行，工作台认不出是不是这一项。要停止，请先在对话区的后台任务里核对。";
}

const MAY_BE_CHARGED = "供应商可能已经接单并计费，请先在对话里检查并取回成果，不要直接重新生成。";
const ENDED_EARLY: Partial<Record<MediaRun["status"], string>> = {
  failed: "这次生成没有正常完成。",
  stopped: "这次生成已在本机停止。",
  interrupted: "DSH 中途关闭，这次生成被打断了。",
  lost: "没有这次生成结束的记录，它可能还在运行。"
};

/** What to tell the creator when this job's run ended without finishing, or was lost sight of. */
export function endedEarly(run: MediaRun | undefined): string | undefined {
  const reason = run === undefined ? undefined : ENDED_EARLY[run.status];
  return reason === undefined ? undefined : `${reason}${MAY_BE_CHARGED}`;
}

const TARGET_ID = /^(?:SHOT|IMG|MOTION|GROUP)(?:-[A-Z0-9]+)+$/iu;

/**
 * What a job generates. Undefined when its record does not list that much: after a page reload a batch
 * is known only by what the Agent registered, which may be a name of its own.
 */
function targetsOf(job: ProductionJob): readonly string[] | undefined {
  if (job.orderedIds !== undefined) return job.orderedIds;
  const listed = job.targetId.split(/[\s、，,;；]+/u).filter((id) => id !== "");
  return listed.length >= job.expectedOutputs && listed.every((id) => TARGET_ID.test(id)) ? listed : undefined;
}

/**
 * Why this target must not be ordered now: a second order for something that is already being
 * generated would be charged again. A job that does not say what it generates may include any target
 * of its kind.
 */
export function orderRefusal(
  production: DramaEpisodeProduction,
  targetId: string,
  kind: ProductionJob["kind"],
  jobs: readonly ProductionJob[],
  runs: readonly MediaRun[]
): string | undefined {
  const source = (id: string): string => resolveSourceEntry(production, id.toLocaleUpperCase(), kind);
  const name = targetDisplayName(production, targetId);
  for (const job of jobs) {
    const run = job.kind === kind ? generatingRun(job, jobs, runs) : undefined;
    if (run === undefined) continue;
    const targets = targetsOf(job);
    if (targets !== undefined && !targets.some((id) => source(id) === source(targetId))) continue;
    if (run.status === "elsewhere") return `「${name}」可能还在原来的对话里生成，这里看不到它是否完成。请回到那个对话查看或重新生成，避免重复计费。`;
    if (targets === undefined) return `有一批${kind === "image" ? "图片" : "视频"}正在生成，工作台认不出里面有没有「${name}」。请等它完成，避免重复计费。`;
    return `「${name}」正在生成，请等它完成；要重新生成，先到「生成记录」里停止它。`;
  }
  return undefined;
}
