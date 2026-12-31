/**
 * Folds media jobs and Role endings from the Session log, so the workbench and the tool cards still
 * know how the work ended after the turn, a page reload or a DSH restart. The live job list forgets
 * a job when its host closes, and Chat rows cover only the window the browser has loaded.
 */
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-jobs/types";
import type { SessionEvent } from "@deepseek-ai/dsh-session";
import type {} from "@deepseek-ai/dsh-session-projection";
import type {} from "@deepseek-ai/dsh-subagent";
import * as z from "zod";
import { outcomeOf, type BackgroundWork, type MediaRunRecord, type WorkOutcome } from "./background-work.js";
import { LOST_NOTICE, MEDIA_JOB_KIND } from "./media-run-jobs.js";

function endRuns(state: BackgroundWork, jobIds: readonly string[], outcome: WorkOutcome): BackgroundWork {
  const open = (run: MediaRunRecord): boolean => run.outcome === undefined && jobIds.includes(run.jobId);
  return state.media.some(open) ? { ...state, media: state.media.map((run) => open(run) ? { ...run, outcome } : run) } : state;
}

function apply(state: BackgroundWork, event: SessionEvent): BackgroundWork {
  switch (event.type) {
    case "job/registered":
      return event.data.kind === MEDIA_JOB_KIND
        ? { ...state, media: [...state.media, { jobId: event.data.jobId, label: event.data.label }] }
        : state;
    case "job/settled":
      return endRuns(state, [event.data.jobId], event.data.cause === "teardown" ? "interrupted" : outcomeOf(event.data.status, event.data.detail));
    case "user/message": {
      const { source } = event.data;
      if (source.kind === LOST_NOTICE) return endRuns(state, source.jobIds, "interrupted");
      if (source.kind !== "subagent-settled" || source.stopReason === undefined) return state;
      const outcome = source.stopReason === "completed" ? "finished" : source.stopReason === "aborted" ? "stopped" : "failed";
      return { ...state, roles: { ...state.roles, [source.senderSessionId]: outcome } };
    }
    default:
      return state;
  }
}

const outcomeSchema = z.enum(["finished", "failed", "stopped", "interrupted"]);
const schema = z.object({
  media: z.array(z.object({ jobId: z.string(), label: z.string(), outcome: outcomeSchema.optional() })),
  roles: z.record(z.string(), outcomeSchema)
}) as z.ZodType<BackgroundWork>;

export const backgroundWorkProjection = {
  key: "ohStoryBackground" as const,
  stateVersion: 1,
  stateSchema: schema,
  init: (): BackgroundWork => ({ media: [], roles: {} }),
  apply,
  wire: {
    // Kept out of Session list rows (the map entry carries the matching type mark).
    summary: false,
    viewSchema: schema,
    view: (state: BackgroundWork) => state
  }
};

export function registerBackgroundWorkProjection(context: Context): void {
  void context.inject(["sessionProjections"], async (child) => {
    await child.sessionProjections.register(backgroundWorkProjection);
  });
}
