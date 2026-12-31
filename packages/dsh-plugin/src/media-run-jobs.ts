/**
 * Paid media runs as DSH background jobs (`ctx.jobs`).
 *
 * A provider run can take longer than a tool call or an Agent Mode program may, and a call that is cut
 * off kills a run that may already be charged. As a job the run belongs to the Session instead: the
 * call returns at once, Stop does not end it, and DSH tells the model when it finishes.
 *
 * DSH tells the model nothing about a job that ends because its Session or the host closed, and drops
 * a completion notice still queued at that moment. {@link reportLostMediaRuns} tells the model when the
 * Session is opened again.
 */
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { JobOutcome, JobOutputSource, JobRegistry, JobToolCall } from "@deepseek-ai/dsh-jobs";
import { boundContextSummary, createUserMessage, type ContextFormed, type ToolCallId } from "@deepseek-ai/dsh-llm";
import type { SessionEvent, SessionId } from "@deepseek-ai/dsh-session";
import type {} from "@deepseek-ai/dsh-subagent";
import type { SubprocessHandle } from "@deepseek-ai/dsh-subprocess";
import type {} from "@deepseek-ai/dsh-tool-registry-ptc/types";
import { redactCredentials } from "./credential-env.js";
import type { MediaRunResult } from "./media-run-tool.js";
import { isChildSessionHeader } from "./session-origin.js";

export const MEDIA_JOB_KIND = "oh-story-media";
export const LOST_NOTICE = "oh-story-media-lost";

declare module "@deepseek-ai/dsh-jobs" {
  interface JobKindMap {
    [MEDIA_JOB_KIND]: typeof MEDIA_JOB_KIND;
  }
}

declare module "@deepseek-ai/dsh-llm" {
  interface MessageSourceMap {
    [LOST_NOTICE]: { kind: typeof LOST_NOTICE; jobIds: readonly string[] } & ContextFormed;
  }
}

/**
 * The job registry, when a run started for this Agent would live on and be reported. That needs DSH's
 * Web host (`jobController`), because other hosts may exit once the turn ends, and the Session's top
 * Agent, because a subagent's jobs are killed when it finishes.
 */
export function backgroundJobs(agent: Agent): JobRegistry | undefined {
  if (agent.ctx.get("jobController" as never) === undefined) return undefined;
  const subagents = agent.ctx.get("subagents");
  try {
    if (subagents !== undefined && subagents.rootOf(agent) !== agent) return undefined;
  } catch {
    return undefined;
  }
  return agent.ctx.get("jobs");
}

/** One captured stream as whole redacted lines: a key split across two reads would escape redaction. */
function redactedLines(
  channel: "stdout" | "stderr",
  handle: () => SubprocessHandle | undefined,
  finished: () => boolean,
  credentials: Readonly<Record<string, string>>
): JobOutputSource {
  let partial = "";
  return {
    channel,
    read(from) {
      const output = handle()?.collected[channel]?.readFrom(from);
      if (output === undefined) return { text: "", nextOffset: from, lossy: false };
      // After a gap the first line is a fragment that may start inside a key.
      const text = output.lossy ? output.text.replace(/^[^\r\n]*[\r\n]?/u, "") : partial + output.text;
      const end = finished() ? text.length : Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r")) + 1;
      partial = text.slice(end);
      return { text: redactCredentials(text.slice(0, end), credentials), nextOffset: output.nextOffset, lossy: output.lossy };
    }
  };
}

function jobOutcome(result: MediaRunResult, canceled: boolean): JobOutcome {
  const detail = result.exitCode === undefined ? `signal: ${result.signal ?? "unknown"}` : `exit code: ${result.exitCode}`;
  if (canceled || result.exitCode === undefined) return { status: "killed", detail };
  return { status: "completed", detail, exitCode: result.exitCode };
}

export interface MediaJobRequest {
  readonly label: string;
  readonly owner: SessionId;
  readonly toolCall: JobToolCall;
  readonly credentials: Readonly<Record<string, string>>;
  /** Run the script to its end; `onStart` receives the live process. */
  readonly run: (signal: AbortSignal, onStart: (handle: SubprocessHandle) => void) => Promise<MediaRunResult>;
}

/**
 * Start the run as a job, or return the live job that already runs the same command. Looking and
 * starting are one synchronous step, so two calls cannot both start it. Throws only before anything
 * ran: when DSH refused the job, or while an earlier run of the command is still being stopped.
 */
export function startMediaJob(jobs: JobRegistry, request: MediaJobRequest): { readonly jobId: string; readonly alreadyRunning: boolean } {
  const live = jobs.list(request.owner).find((job) => job.kind === MEDIA_JOB_KIND && job.label === request.label && (job.status === "running" || job.status === "stopping"));
  // Neither is right here: that run brings no result, and a second one beside it could be charged as well.
  if (live?.status === "stopping") {
    throw new Error(`its previous run, background job ${live.id}, is still being stopped. Wait for that job to end with job_output, then check what it left behind before you ask the creator to run it again. The provider may already have charged for it.`);
  }
  if (live !== undefined) return { jobId: live.id, alreadyRunning: true };
  const controller = new AbortController();
  const { signal } = controller;
  let handle: SubprocessHandle | undefined;
  let finished = false;
  const jobId = jobs.start({
    kind: MEDIA_JOB_KIND,
    label: request.label,
    owner: request.owner,
    toolCall: request.toolCall,
    output: (["stdout", "stderr"] as const).map((channel) => redactedLines(channel, () => handle, () => finished, request.credentials)),
    run: (job) => {
      const names = Object.keys(request.credentials);
      job.append(`Media settings passed from DSH: ${names.length === 0 ? "none set" : names.join(", ")}.\n`);
      return {
        cancel: () => { controller.abort(); },
        done: request.run(signal, (started) => { handle = started; }).then(
          (result) => jobOutcome(result, signal.aborted),
          (error: unknown): JobOutcome => signal.aborted ? { status: "killed" } : { status: "failed", detail: (error as Error).message }
        ).finally(() => { finished = true; })
      };
    }
  });
  return { jobId, alreadyRunning: false };
}

/** This Session's media jobs that no message told the model the end of, with how each ended. */
function untoldJobs(events: readonly SessionEvent[], session: SessionId): Map<string, { readonly label: string; ended?: string }> {
  const untold = new Map<string, { readonly label: string; ended?: string }>();
  const reads = new Map<ToolCallId, string>();
  const kills = new Map<ToolCallId, string>();
  /** The model stopped a job itself, so DSH sends it no message; a job the creator stopped is still reported. */
  const stoppedByModel = (args: string | undefined): void => {
    for (const id of untold.keys()) if (args?.includes(id)) untold.delete(id);
  };
  for (const event of events) {
    let told: string | undefined;
    // A Session copied from another one also copies its job records, under the original owner.
    if (event.type === "job/registered" && event.data.kind === MEDIA_JOB_KIND && event.data.owner === session) untold.set(event.data.jobId, { label: event.data.label });
    else if (event.type === "job/settled") {
      const { jobId, cause, status, detail } = event.data;
      const job = untold.get(jobId);
      if (job !== undefined) job.ended = cause === "teardown" ? "interrupted" : cause === "kill" ? "killed" : detail ?? status;
    } else if (event.type === "user/message") told = JSON.stringify(event.data.content);
    else if (event.type === "tool/call" && event.data.name === "job_output") reads.set(event.data.callId, event.data.arguments);
    else if (event.type === "tool/call" && event.data.name === "job_kill") kills.set(event.data.callId, event.data.arguments);
    else if (event.type === "tool/result" && event.data.message.isError !== true) {
      told = reads.get(event.data.message.toolCallId);
      stoppedByModel(kills.get(event.data.message.toolCallId));
    } else if (event.type === "tool/ptc-dispatch" && event.data.name === "job_kill" && !event.data.isError) stoppedByModel(JSON.stringify(event.data.arguments));
    else if (event.type === "tool/ptc-dispatch" && event.data.name === "job_output" && !event.data.isError) told = JSON.stringify(event.data.arguments);
    if (told === undefined) continue;
    const own = event.type === "user/message" && event.data.source.kind === LOST_NOTICE;
    for (const [id, job] of untold) if ((own || job.ended !== undefined) && told.includes(id)) untold.delete(id);
  }
  return untold;
}

/** Tell the model about media jobs whose end it missed because this Session or the host closed. */
export async function reportLostMediaRuns(agent: Agent): Promise<void> {
  const { session } = agent;
  if (isChildSessionHeader(session.header)) return;
  const untold = untoldJobs(await session.readEvents(), session.id);
  if (untold.size === 0) return;
  // Still running, or about to be announced by DSH or by an earlier call of this function.
  for (const job of agent.ctx.get("jobs")?.list(session.id) ?? []) untold.delete(job.id);
  const pending = JSON.stringify([...agent.inbox.nextTurn, ...agent.inbox.nextStep]);
  const lost = [...untold].filter(([id]) => !pending.includes(id));
  if (lost.length === 0) return;
  agent.inject(createUserMessage({
    source: { kind: LOST_NOTICE, jobIds: lost.map(([id]) => id), form: "notice", summary: boundContextSummary(`媒体任务已中断或结果未送达：${lost.map(([, job]) => job.label).join("；")}`) },
    content: [{
      type: "text",
      text: `DSH or this Session closed before you were told how these media jobs ended: ${lost.map(([id, job]) => `${id} (${job.label}), ${job.ended ?? "interrupted"}`).join("; ")}. None of them is running now, and the provider may already have charged for them. Do not run them again yet. Check which output files exist. For production_tool.py, run its audit in the shell; when that reports orphaned_provider_job, get the result with collect --job-id. Ask the creator before you submit anything again.`
    }]
  }));
}
