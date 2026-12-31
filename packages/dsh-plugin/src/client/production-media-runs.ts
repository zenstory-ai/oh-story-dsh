/** Which production jobs a live or ended media run belongs to. */
import { isLiveRun, type MediaRun } from "./background-work.js";
import type { ProductionJob } from "./production-runtime.js";

const PRODUCTION_SCRIPT = "production_tool.py ";

function names(run: MediaRun, jobId: string): boolean {
  return run.label.startsWith(PRODUCTION_SCRIPT) && run.label.split(/[\s=]+/u).includes(jobId);
}

/** The newest run whose command names this job. */
export function runForJob(job: ProductionJob, runs: readonly MediaRun[]): MediaRun | undefined {
  return runs.findLast((run) => names(run, job.id));
}

/**
 * Whether a production run is live whose command names none of these jobs, as when the Agent chose its
 * own batch name. It may belong to any job still marked as running.
 */
export function unnamedRunLive(jobs: readonly ProductionJob[], runs: readonly MediaRun[]): boolean {
  return runs.some((run) => isLiveRun(run) && run.label.startsWith(PRODUCTION_SCRIPT) && !jobs.some((job) => names(run, job.id)));
}

/** Whether this job is, or may be, what a live media run is generating. A cut is assembled without one. */
export function mediaRunning(job: ProductionJob, jobs: readonly ProductionJob[], runs: readonly MediaRun[]): boolean {
  if (job.kind === "composition") return false;
  const run = runForJob(job, runs);
  return run !== undefined && isLiveRun(run) || job.status === "running" && unnamedRunLive(jobs, runs);
}

const MAY_BE_CHARGED = "供应商可能已经接单并计费，请先在对话里检查并取回成果，不要直接重新生成。";
const ENDED_EARLY: Partial<Record<MediaRun["status"], string>> = {
  failed: "这次生成没有正常完成。",
  stopped: "这次生成已在本机停止。",
  interrupted: "DSH 中途关闭，这次生成被打断了。",
  unknown: "这次生成已经不在运行，不知道是否完成。"
};

/** What to tell the creator when this job's run ended without finishing. */
export function endedEarly(run: MediaRun | undefined): string | undefined {
  const reason = run === undefined ? undefined : ENDED_EARLY[run.status];
  return reason === undefined ? undefined : `${reason}${MAY_BE_CHARGED}`;
}

/** A live job that already generates this target, alone or as part of a batch. */
export function liveJobFor(targetId: string, kind: ProductionJob["kind"], jobs: readonly ProductionJob[], runs: readonly MediaRun[]): ProductionJob | undefined {
  return jobs.find((job) => job.kind === kind
    && (job.targetId === targetId || job.targetId.startsWith("BATCH-") && job.prompt.split("\n").includes(targetId))
    && mediaRunning(job, jobs, runs));
}
