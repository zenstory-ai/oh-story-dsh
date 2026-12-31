/**
 * Folds media jobs and Role endings from the Session log, so the workbench and the tool cards still
 * know how the work ended after the turn, a page reload or a DSH restart. The live job list forgets
 * a job when its host closes, and Chat rows cover only the window the browser has loaded.
 */
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-jobs/types";
import type { SessionEvent, SessionHeader } from "@deepseek-ai/dsh-session";
import type {} from "@deepseek-ai/dsh-session-projection";
import type {} from "@deepseek-ai/dsh-subagent";
import * as z from "zod";
import { outcomeOf, type BackgroundWork, type MediaRunRecord, type WorkOutcome } from "./background-work.js";
import { LOST_WORK_NOTICE } from "./lost-work.js";
import { MEDIA_JOB_KIND } from "./media-run-jobs.js";

/** The Session the log belongs to, which a job's recorded owner is compared with, and what it says. */
interface State { readonly sessionId: string; readonly work: BackgroundWork }

function endRuns(state: BackgroundWork, jobIds: readonly string[], outcome: WorkOutcome): BackgroundWork {
  const open = (run: MediaRunRecord): boolean => run.outcome === undefined && jobIds.includes(run.jobId);
  return state.media.some(open) ? { ...state, media: state.media.map((run) => open(run) ? { ...run, outcome } : run) } : state;
}

function fold(state: BackgroundWork, event: SessionEvent, sessionId: string): BackgroundWork {
  switch (event.type) {
    case "job/registered": {
      const { jobId, kind, label, owner } = event.data;
      if (kind !== MEDIA_JOB_KIND) return state;
      return { ...state, media: [...state.media, { jobId, label, ...owner === sessionId ? {} : { elsewhere: true } }] };
    }
    case "job/settled":
      return endRuns(state, [event.data.jobId], event.data.cause === "teardown" ? "interrupted" : outcomeOf(event.data.status, event.data.detail));
    case "user/message": {
      const { source } = event.data;
      if (source.kind === LOST_WORK_NOTICE) {
        // A run that DSH saw end has its outcome already.
        const ended = endRuns(state, source.jobIds, "lost");
        return source.runIds.length === 0 ? ended : { ...ended, roles: { ...ended.roles, ...Object.fromEntries(source.runIds.map((id) => [id, "interrupted" as const])) } };
      }
      if (source.kind !== "subagent-settled" || source.stopReason === undefined) return state;
      const outcome = source.stopReason === "completed" ? "finished" : source.stopReason === "aborted" ? "stopped" : "failed";
      return { ...state, roles: { ...state.roles, [source.senderSessionId]: outcome } };
    }
    default:
      return state;
  }
}

function apply(state: State, event: SessionEvent): State {
  const work = fold(state.work, event, state.sessionId);
  return work === state.work ? state : { ...state, work };
}

const outcomeSchema = z.enum(["finished", "failed", "stopped", "interrupted", "lost"]);
const schema = z.object({
  media: z.array(z.object({ jobId: z.string(), label: z.string(), outcome: outcomeSchema.optional(), elsewhere: z.literal(true).optional() })),
  roles: z.record(z.string(), outcomeSchema)
}) as z.ZodType<BackgroundWork>;

export const backgroundWorkProjection = {
  key: "ohStoryBackground" as const,
  stateVersion: 1,
  stateSchema: z.object({ sessionId: z.string(), work: schema }),
  init: ({ id }: Pick<SessionHeader, "id">): State => ({ sessionId: id, work: { media: [], roles: {} } }),
  apply,
  wire: {
    // Kept out of Session list rows (the map entry carries the matching type mark).
    summary: false,
    viewSchema: schema,
    view: (state: State) => state.work
  }
};

export function registerBackgroundWorkProjection(context: Context): void {
  void context.inject(["sessionProjections"], async (child) => {
    await child.sessionProjections.register(backgroundWorkProjection);
  });
}
