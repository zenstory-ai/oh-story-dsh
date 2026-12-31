/**
 * What the Session log says about work that outlives the turn that started it: media runs
 * (`oh_story_media_run` jobs) and Roles. Shared with the browser bundle.
 */
import type { SessionProjectionSummaryExcluded } from "@deepseek-ai/dsh-session-projection/types";

/**
 * `interrupted`: DSH or the Session closed first and ended the work. `lost`: the log holds no end, as
 * after DSH was killed, so a media script may still be running on its own.
 */
export type WorkOutcome = "finished" | "failed" | "stopped" | "interrupted" | "lost";

export interface MediaRunRecord {
  readonly jobId: string;
  /** The script file name and its arguments, credentials masked. */
  readonly label: string;
  /** Absent while the log holds no end. After a crash that lasts until the lost-run message arrives. */
  readonly outcome?: WorkOutcome;
  /** The job belongs to the Session this one was forked from: its end is never recorded here. */
  readonly elsewhere?: true;
}

export interface BackgroundWork {
  readonly media: readonly MediaRunRecord[];
  /** How each Role last ended, by its child Session id; only for Roles whose end this Session was told. */
  readonly roles: Readonly<Record<string, WorkOutcome>>;
}

declare module "@deepseek-ai/dsh-session-projection/types" {
  interface SessionProjectionMap {
    /** Media runs and settled Roles of this Session (see background-work-projection.ts). */
    ohStoryBackground: SessionProjectionSummaryExcluded<BackgroundWork>;
  }
}

/** A script that fails is still a `completed` job: only its exit code tells. */
export function outcomeOf(status: string, detail: string | undefined): WorkOutcome {
  if (status === "killed") return "stopped";
  return status === "completed" && detail === "exit code: 0" ? "finished" : "failed";
}
