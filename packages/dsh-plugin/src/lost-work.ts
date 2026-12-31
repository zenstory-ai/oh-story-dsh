/**
 * Background media jobs and Roles whose end the model was never told.
 *
 * The model was told that a notice or a result will arrive and to end its turn. DSH sends none when the
 * Session or the host closes first, drops one that reaches an archived Session or is still queued at a
 * close, and keeps a copied Session's notices with the original. So the first step of each turn compares
 * the log with what the model was told, and adds one message about the rest. That covers a restart, a
 * plugin loaded later, an unarchived Session and a copy alike. The message is logged together with the
 * step it enters, so it is repeated only if that step never happened.
 */
import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-jobs";
import { boundContextSummary, createUserMessage, type ContextFormed, type ToolCallId, type UserMessage } from "@deepseek-ai/dsh-llm";
import type { Session } from "@deepseek-ai/dsh-session";
import type {} from "@deepseek-ai/dsh-subagent";
import type {} from "@deepseek-ai/dsh-tool-jobs";
import type {} from "@deepseek-ai/dsh-tool-registry-ptc/types";
import type { JsonValue } from "@deepseek-ai/dsh-util-values";
import { MEDIA_JOB_KIND } from "./media-run-jobs.js";
import { OH_STORY_ROLE_TOOL_NAME } from "./role-tool.js";
import { isChildSessionHeader } from "./session-origin.js";

export const LOST_WORK_NOTICE = "oh-story-lost-work";

declare module "@deepseek-ai/dsh-llm" {
  interface MessageSourceMap {
    [LOST_WORK_NOTICE]: {
      kind: typeof LOST_WORK_NOTICE;
      /** Media jobs of this Session. */
      jobIds: readonly string[];
      /** Roles of this Session, by child Session id. */
      runIds: readonly string[];
      /** Media jobs and Roles of the Session this one was copied from. */
      inheritedIds: readonly string[];
    } & ContextFormed;
  }
}

interface UntoldWork {
  /** The command of a job, or the DSH name and the role of a Role. */
  readonly label: string;
  /** Started by the Session this one was copied from, which alone hears about it. */
  readonly inherited: boolean;
  /** How a job ended, once the log says so. */
  ended?: string;
}

/** What DSH's own job notice says, or nothing: a job ID in any other message, such as the creator's question, tells no end. */
const jobNotice = ({ source, content }: Pick<UserMessage, "source" | "content">): string => source.kind === "tool-jobs" ? JSON.stringify(content) : "";

interface FinishedCall { readonly name: string; readonly args: string; readonly meta?: JsonValue | undefined }

/** Everything this Session's log says was started and never says the model heard the end of. */
async function untoldWork(session: Session): Promise<{ readonly jobs: Map<string, UntoldWork>; readonly roles: Map<string, UntoldWork> }> {
  const jobs = new Map<string, UntoldWork>();
  const roles = new Map<string, UntoldWork>();
  const calls = new Map<ToolCallId, FinishedCall>();
  const startedRoles = new Map<string, { readonly runId: string; readonly label: string }>();
  const tellEnded = (text: string): void => {
    for (const [id, job] of jobs) if (job.ended !== undefined && text.includes(id)) jobs.delete(id);
  };
  const finishCall = ({ name, args, meta }: FinishedCall, inherited: boolean): void => {
    if (name === "job_output") tellEnded(args);
    // DSH sends no notice about a job the model stopped itself; one the creator stopped is still reported.
    else if (name === "job_kill") for (const id of jobs.keys()) { if (args.includes(id)) jobs.delete(id); }
    if (name === OH_STORY_ROLE_TOOL_NAME) {
      const started = meta as { readonly kind?: string; readonly runId: string; readonly name: string } | undefined;
      if (started?.kind !== "started") return;
      const role = { runId: started.runId, label: `${started.name} (${(JSON.parse(args) as { role: string }).role})` };
      startedRoles.set(started.name, role);
      roles.set(role.runId, { label: role.label, inherited });
    } else if (name === "send_message") {
      // A Role that already reported works again and owes another result.
      const role = startedRoles.get((JSON.parse(args) as { agent: string }).agent);
      if (role !== undefined) roles.set(role.runId, { label: role.label, inherited });
    }
  };
  for (const event of await session.readEvents()) {
    const inherited = event.seq < session.inheritedEventCount;
    switch (event.type) {
      case "job/registered":
        if (event.data.kind === MEDIA_JOB_KIND) jobs.set(event.data.jobId, { label: event.data.label, inherited: event.data.owner !== session.id });
        break;
      case "job/settled": {
        const { jobId, cause, status, detail } = event.data;
        const job = jobs.get(jobId);
        if (job !== undefined) job.ended = cause === "teardown" ? "interrupted" : cause === "kill" ? "killed" : detail ?? status;
        break;
      }
      case "user/message": {
        const { source } = event.data;
        if (source.kind === "subagent-settled") roles.delete(source.senderSessionId);
        else if (source.kind === LOST_WORK_NOTICE) {
          for (const id of [...source.jobIds, ...source.runIds, ...source.inheritedIds]) { jobs.delete(id); roles.delete(id); }
        } else tellEnded(jobNotice(event.data));
        break;
      }
      case "tool/call":
        calls.set(event.data.callId, { name: event.data.name, args: event.data.arguments });
        break;
      case "tool/result": {
        const call = calls.get(event.data.message.toolCallId);
        if (call !== undefined && event.data.message.isError !== true) finishCall({ ...call, meta: event.data.meta }, inherited);
        break;
      }
      case "tool/ptc-dispatch":
        if (!event.data.isError) finishCall({ name: event.data.name, args: JSON.stringify(event.data.arguments), meta: event.data.meta }, inherited);
        break;
    }
  }
  return { jobs, roles };
}

type UntoldList = readonly (readonly [id: string, work: UntoldWork])[];
const ids = (list: UntoldList): string[] => list.map(([id]) => id);
const jobList = (list: UntoldList): string => list.map(([id, { label, ended }]) => `${id} (${label})${ended === undefined ? "" : `, ${ended}`}`).join("; ");
const roleList = (list: UntoldList): string => list.map(([, { label }]) => label).join("; ");

/** The message about work whose end the model will not hear otherwise; `claimed` is about to reach it. */
export async function lostWorkNotice(agent: Agent, claimed: readonly UserMessage[]): Promise<UserMessage | undefined> {
  const { session } = agent;
  if (isChildSessionHeader(session.header)) return undefined;
  // All read before the log: DSH itself announces what ends from here on.
  const live = new Set<string>((agent.ctx.get("jobs")?.list(session.id) ?? []).filter((job) => job.status === "running" || job.status === "stopping").map((job) => job.id));
  // A Role that has just ended keeps its slot until its result is queued, so no slot means no Role is left.
  const rolesRunning = (agent.ctx.get("subagents")?.capacityOf(agent).running ?? 0) > 0;
  const arriving = [...agent.inbox.nextTurn, ...agent.inbox.nextStep, ...claimed];
  const jobNotices = arriving.map(jobNotice).join("\n");
  const roleResults = new Set<string>(arriving.flatMap(({ source }) => source.kind === "subagent-settled" ? [source.senderSessionId] : []));
  const untold = await untoldWork(session);
  const jobs = [...untold.jobs].filter(([id, job]) => !jobNotices.includes(id) && (job.inherited || !live.has(id)));
  const roles = [...untold.roles].filter(([id, role]) => !roleResults.has(id) && (role.inherited || !rolesRunning));
  if (jobs.length === 0 && roles.length === 0) return undefined;

  const ended = jobs.filter(([, job]) => !job.inherited && job.ended !== undefined);
  const open = jobs.filter(([, job]) => !job.inherited && job.ended === undefined);
  const cutOff = roles.filter(([, role]) => !role.inherited);
  const copiedJobs = jobs.filter(([, job]) => job.inherited);
  const copiedRoles = roles.filter(([, role]) => role.inherited);
  const checkFirst = "Check which output files exist. For production_tool.py, run its audit in the shell; when that reports orphaned_provider_job, get the result with collect --job-id. Ask the creator before you submit anything again.";
  const text: string[] = [];
  const summary: string[] = [];
  if (ended.length > 0) {
    summary.push(`${ended.length} 个媒体任务已中断或结果未送达`);
    text.push(`These media jobs ended, but you were not told, because DSH closed or this Session was closed or archived: ${jobList(ended)}. None of them is running now, and the provider may already have charged for them. Do not run them again yet. ${checkFirst}`);
  }
  // Not only a killed DSH: a normal exit can close the log before a script that needs a moment has stopped.
  if (open.length > 0) {
    summary.push(`${open.length} 个媒体任务在 DSH 关闭时没有留下结局，可能仍在运行`);
    text.push(`DSH stopped before it could record how these media jobs ended: ${jobList(open)}. Their scripts may still be running outside DSH, and the provider may still charge for them. No notice will arrive. Do not run them again yet. First look in the shell for a process that still runs the script; while there is one, wait for its output files. Finding none proves nothing when the command ran in DSH's sandbox, which can hide the processes outside it. Then do not say that the script has stopped: ask the creator to look for it in the system's process list. ${checkFirst}`);
  }
  if (cutOff.length > 0) {
    summary.push(`${cutOff.length} 个 Role 已中断或结果未送达`);
    text.push(`These Roles were cut off or their results were dropped, because DSH closed or this Session was closed or archived: ${roleList(cutOff)}. None of them is running now and no result will arrive, so do not wait for them. If the work is still needed, check what they already wrote, then continue a Role by sending its name a message with send_message, or start it again with oh_story_role.`);
  }
  if (copiedJobs.length > 0) {
    summary.push(`${copiedJobs.length} 个媒体任务属于原对话`);
    text.push(`These media jobs belong to the original conversation that this one was copied from: ${jobList(copiedJobs)}. No notice about them will arrive here, and you cannot read or stop them here. They may still be running and may already be charged. Do not run them again. Ask the creator to look in the original conversation, and check the output files.`);
  }
  if (copiedRoles.length > 0) {
    summary.push(`${copiedRoles.length} 个 Role 属于原对话`);
    text.push(`These Roles belong to the original conversation that this one was copied from: ${roleList(copiedRoles)}. Their results go there, not here, so do not wait for them. They may still be writing to the same project files. Ask the creator before you start the same work here.`);
  }
  return createUserMessage({
    source: { kind: LOST_WORK_NOTICE, jobIds: ids([...ended, ...open]), runIds: ids(cutOff), inheritedIds: ids([...copiedJobs, ...copiedRoles]), form: "notice", summary: boundContextSummary(summary.join("；")) },
    content: [{ type: "text", text: text.join("\n\n") }]
  });
}

export function registerLostWorkNotice(context: Context): void {
  const logger = context.logger("oh-story");
  context.on("agent/pre-step", async ({ agent, step, messages }, next) => {
    const decision = await next();
    // A turn without a message makes no model request, and this must not cause one.
    if (step !== 1 || decision.kind !== "enter" || decision.messages.length === 0) return decision;
    try {
      const notice = await lostWorkNotice(agent, messages);
      return notice === undefined ? decision : { ...decision, messages: [notice, ...decision.messages] };
    } catch (error) {
      logger.warn("checking Session %s for lost background work failed: %s", agent.session.id, error);
      return decision;
    }
  });
}
