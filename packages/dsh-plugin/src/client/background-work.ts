/**
 * Work that goes on while the Session is idle, as the workbench and the tool cards see it: media runs
 * from the Session log joined with DSH's live job list, and Roles from DSH's Session list.
 */
import type { IJobs } from "@deepseek-ai/dsh-api-job-controller/client";
import type { SessionListState } from "@deepseek-ai/dsh-api-session-controller/client";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { outcomeOf, type BackgroundWork, type MediaRunRecord, type WorkOutcome } from "../background-work.js";
import { message, UiError } from "./i18n.js";

type SessionId = Parameters<IJobs["watchRows"]>[0];
type JobId = Parameters<IJobs["kill"]>[1];
type JobRows = ReturnType<IJobs["state"]["getSnapshot"]>["rows"][string];

/** DSH's client job service for this plugin instance; absent where DSH does not run it. */
export class JobsLink {
  private service: IJobs | undefined;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly get = (): IJobs | undefined => this.service;

  connect(service: IJobs): () => void {
    this.set(service);
    return () => { this.set(undefined); };
  }

  /** Ask DSH to stop one job. False when it had already ended. */
  async stop(sessionId: string, jobId: string): Promise<boolean> {
    const result = await this.service?.kill(sessionId as SessionId, jobId as JobId);
    if (result?.ok !== true) throw new UiError(message("shell.jobs.stopFailed"));
    return result.value.outcome === "requested";
  }

  private set(service: IJobs | undefined): void {
    this.service = service;
    for (const listener of [...this.listeners]) listener();
  }
}

/** `elsewhere`: started in the Session this one was forked from, which alone learns how it ends. */
export type MediaRunStatus = "running" | "stopping" | "elsewhere" | WorkOutcome;

export interface MediaRun {
  readonly jobId: string;
  readonly label: string;
  readonly status: MediaRunStatus;
  /** Started in the Session this one was forked from, whatever became of it. */
  readonly elsewhere?: true;
}

/** How long a run may be missing from DSH's list before it counts as lost: the list loads after the page. */
const MISSING_RUN_GRACE_MS = 3_000;

/** Whether this Session's DSH is running it now, so that files keep coming and it can be stopped here. */
export const isLiveRun = (run: MediaRun): boolean => run.status === "running" || run.status === "stopping";

/** A run of this Session whose end is not recorded yet: only DSH's job list tells how it stands. */
const isOpen = (run: MediaRunRecord): boolean => run.outcome === undefined && run.elsewhere !== true;

function statusOf(run: MediaRunRecord, rows: JobRows | undefined, gone: ReadonlySet<string>): MediaRunStatus {
  if (run.outcome !== undefined) return run.outcome;
  if (run.elsewhere === true) return "elsewhere";
  const row = rows?.find((job) => job.id === run.jobId);
  if (row === undefined) return gone.has(run.jobId) ? "lost" : "running";
  return row.status === "running" || row.status === "stopping" ? row.status : outcomeOf(row.status, row.detail);
}

/** This Session's media runs, oldest first. DSH's job list is followed only while a run has no recorded end. */
export function useMediaRuns(link: JobsLink, sessionId: string, work: BackgroundWork | undefined): readonly MediaRun[] {
  const jobs = useSyncExternalStore(link.subscribe, link.get, link.get);
  const open = work?.media.some(isOpen) ?? false;
  useEffect(() => jobs !== undefined && open ? jobs.watchRows(sessionId as SessionId) : undefined, [jobs, open, sessionId]);
  const subscribe = useCallback((notify: () => void) => jobs?.state.subscribe(notify) ?? (() => undefined), [jobs]);
  const getRows = (): JobRows | undefined => jobs?.state.getSnapshot().rows[sessionId];
  const rows = useSyncExternalStore(subscribe, getRows, getRows);
  const missing = jobs === undefined ? "" : (work?.media ?? [])
    .filter((run) => isOpen(run) && rows?.some((job) => job.id === run.jobId) !== true)
    .map((run) => run.jobId).join(" ");
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (missing === "") return;
    const timer = setTimeout(() => { setGone(new Set(missing.split(" "))); }, MISSING_RUN_GRACE_MS);
    return () => { clearTimeout(timer); };
  }, [missing]);
  return useMemo(() => (work?.media ?? []).map((run) => ({ jobId: run.jobId, label: run.label, status: statusOf(run, rows, gone), ...run.elsewhere === true && { elsewhere: true } })), [work, rows, gone]);
}

type SessionList = Pick<SessionListState, "ids" | "byId">;

/** Whether a Role, or any other subagent this Session started, is working now. */
export function childWorking({ ids, byId }: SessionList, sessionId: string): boolean {
  return ids.some((id) => {
    const row = byId[id];
    return row?.running === true && row.origin === "subagent" && row.parentId === sessionId;
  });
}

/** `started`: DSH knows no more yet. `ended`: it stopped working, and this Session was not told how. */
export type RoleState = "started" | "running" | "ended" | WorkOutcome;

/** A Role that DSH continued is running again, so its Session's state comes before its last recorded end. */
export function roleState({ ids, byId }: SessionList, runId: string, outcome: WorkOutcome | undefined): RoleState {
  // Only listed rows carry DSH's running state; others say `false` without knowing.
  const row = ids.some((id) => id === runId) ? byId[runId as SessionId] : undefined;
  if (row?.running === true) return "running";
  if (outcome !== undefined) return outcome;
  const timing = row?.projectionValues?.subagentTiming;
  // A turn left open by a child that is not running was cut off, as when DSH was killed.
  if (timing?.active !== undefined) return "ended";
  const completed = timing?.lastTurnCompleted;
  return completed === undefined ? "started" : completed ? "finished" : "ended";
}

/** The Session that DSH sends a Role's result to: the one that started it, not a fork of that one. */
export function roleParent({ byId }: Pick<SessionList, "byId">, runId: string): string | undefined {
  return byId[runId as SessionId]?.parentId;
}

/**
 * Repeat `refresh` while work goes on, and once more when it ends: a script writes its last file just
 * before it exits.
 */
export function useLiveRefresh(live: boolean, intervalMs: number, refresh: (ended: boolean) => void): void {
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => { refresh(false); }, intervalMs);
    return () => {
      clearInterval(timer);
      refresh(true);
    };
  }, [live, intervalMs, refresh]);
}
