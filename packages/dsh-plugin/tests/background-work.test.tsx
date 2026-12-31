// @vitest-environment jsdom
import type { IJobs } from "@deepseek-ai/dsh-api-job-controller/client";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackgroundWork, WorkOutcome } from "../src/background-work.js";
import { childWorking, isLiveRun, JobsLink, roleState, useLiveRefresh, useMediaRuns, type MediaRun } from "../src/client/background-work.js";

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => { vi.useFakeTimers(); });
const roots: Root[] = [];
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  vi.useRealTimers();
});

/** DSH's client `jobs` service as far as the plugin uses it. */
function jobService(kill: () => Promise<unknown> = () => Promise.resolve({ ok: true, value: { outcome: "requested" } })) {
  let rows: Record<string, unknown> = {};
  const listeners = new Set<() => void>();
  const release = vi.fn();
  const watchRows = vi.fn(() => release);
  return {
    service: { state: { getSnapshot: () => ({ rows, observed: {} }), subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); } }, watchRows, kill: vi.fn(kill) } as unknown as IJobs,
    watchRows, release,
    list: (...jobs: readonly (readonly [id: string, status: string, detail?: string])[]) => {
      rows = jobs.length === 0 ? {} : { s1: jobs.map(([id, status, detail]) => ({ id, status, detail })) };
      for (const listener of listeners) listener();
    }
  };
}

const media = (...runs: readonly (readonly [jobId: string, outcome?: WorkOutcome])[]): BackgroundWork => (
  { roles: {}, media: runs.map(([jobId, outcome]) => ({ jobId, label: `tts.py ${jobId}`, ...(outcome === undefined ? {} : { outcome }) })) });

function mount(link: JobsLink, first: BackgroundWork | undefined) {
  let runs: readonly MediaRun[] = [];
  const refresh = vi.fn();
  function Probe({ work }: { readonly work: BackgroundWork | undefined }) {
    runs = useMediaRuns(link, "s1", work);
    useLiveRefresh(runs.some(isLiveRun), 4_000, refresh);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  const render = (work: BackgroundWork | undefined): void => { act(() => { root.render(<Probe work={work} />); }); };
  render(first);
  return { render, refresh, statuses: () => runs.map(({ jobId, status }) => `${jobId}:${status}`) };
}
const wait = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms); }); };

describe("media runs the browser follows", () => {
  it("joins the Session log with DSH's live list, and follows that list only while a run is open", () => {
    const { service, watchRows, release, list } = jobService();
    const link = new JobsLink();
    link.connect(service);
    const page = mount(link, media(["old", "finished"]));
    expect(watchRows).not.toHaveBeenCalled();

    page.render(media(["old", "finished"], ["a"]));
    expect(watchRows).toHaveBeenCalledExactlyOnceWith("s1");
    // The list has not arrived yet: a run that just started is not called lost.
    expect(page.statuses()).toEqual(["old:finished", "a:running"]);
    act(() => { list(["a", "stopping"]); });
    expect(page.statuses()).toEqual(["old:finished", "a:stopping"]);
    // The list may know the end before the log reaches the page.
    act(() => { list(["a", "completed", "exit code: 1"]); });
    expect(page.statuses()).toEqual(["old:finished", "a:failed"]);
    page.render(media(["old", "finished"], ["a", "failed"]));
    expect(release).toHaveBeenCalledOnce();
  });

  it("stops calling a run live when DSH no longer has it, and believes DSH when it shows up after all", () => {
    const { service, list } = jobService();
    const link = new JobsLink();
    link.connect(service);
    const page = mount(link, media(["a"]));
    wait(2_900);
    expect(page.statuses()).toEqual(["a:running"]);
    wait(200);
    expect(page.statuses()).toEqual(["a:lost"]);
    act(() => { list(["a", "running"]); });
    expect(page.statuses()).toEqual(["a:running"]);
  });

  it("knows that an inherited run belongs to the original Session, and does not wait for it here", () => {
    const { service, watchRows } = jobService();
    const link = new JobsLink();
    link.connect(service);
    const inherited = { jobId: "a", label: "tts.py a", elsewhere: true } as const;
    const page = mount(link, { roles: {}, media: [inherited, { ...inherited, jobId: "b", outcome: "finished" }] });
    wait(10_000);
    expect(page.statuses()).toEqual(["a:elsewhere", "b:finished"]);
    expect(watchRows).not.toHaveBeenCalled();
    expect(page.refresh).not.toHaveBeenCalled();
  });

  it("works from the log alone while DSH has no job service", () => {
    const page = mount(new JobsLink(), media(["a"], ["b", "stopped"]));
    wait(10_000);
    expect(page.statuses()).toEqual(["a:running", "b:stopped"]);
    page.render(media(["a", "interrupted"], ["b", "stopped"]));
    expect(page.statuses()).toEqual(["a:interrupted", "b:stopped"]);
  });

  it("picks the service up when it appears and drops it when it goes", () => {
    const { service, watchRows, release } = jobService();
    const link = new JobsLink();
    mount(link, media(["a"]));
    let disconnect = (): void => {};
    act(() => { disconnect = link.connect(service); });
    expect(watchRows).toHaveBeenCalledOnce();
    act(() => { disconnect(); });
    expect(release).toHaveBeenCalledOnce();
  });

  it("refreshes the files during the run and once more after it", () => {
    const page = mount(new JobsLink(), media(["a"]));
    wait(8_100);
    expect(page.refresh.mock.calls).toEqual([[false], [false]]);
    page.render(media(["a", "finished"]));
    expect(page.refresh.mock.calls.slice(2)).toEqual([[true]]);
    wait(10_000);
    expect(page.refresh).toHaveBeenCalledTimes(3);
  });

  it("asks DSH to stop a job and never claims a stop that did not happen", async () => {
    const link = new JobsLink();
    await expect(link.stop("s1", "a")).rejects.toThrow("没有停止成功");
    const { service } = jobService();
    link.connect(service);
    await expect(link.stop("s1", "a")).resolves.toBe(true);
    expect(service.kill).toHaveBeenCalledWith("s1", "a");
    link.connect(jobService(() => Promise.resolve({ ok: true, value: { outcome: "already-finished" } })).service);
    await expect(link.stop("s1", "a")).resolves.toBe(false);
    link.connect(jobService(() => Promise.resolve({ ok: false, error: { code: "FORBIDDEN" } })).service);
    await expect(link.stop("s1", "a")).rejects.toThrow("没有停止成功");
  });
});

describe("Roles from DSH's Session list", () => {
  type List = Parameters<typeof roleState>[0];
  const sessions = (row: object, listed = true) => ({ ids: listed ? ["child"] : [], byId: { child: { id: "child", origin: "subagent", parentId: "s1", running: false, ...row } } }) as unknown as List;
  const timing = (lastTurnCompleted: boolean) => ({ projectionValues: { subagentTiming: { settledMs: 1, lastTurnCompleted } } });

  it("counts only this Session's own subagents as its work", () => {
    expect(childWorking(sessions({ running: true }), "s1")).toBe(true);
    expect(childWorking(sessions({ running: true }), "s2")).toBe(false);
    expect(childWorking(sessions({ running: true, origin: "fork" }), "s1")).toBe(false);
    expect(childWorking(sessions({}), "s1")).toBe(false);
  });

  it("prefers a running child, then the end the Session was told, then what the child's own Session shows", () => {
    expect(roleState(sessions({ running: true }), "child", "finished")).toBe("running");
    expect(roleState(sessions(timing(false)), "child", "failed")).toBe("failed");
    expect(roleState(sessions(timing(true)), "child", undefined)).toBe("finished");
    expect(roleState(sessions(timing(false)), "child", undefined)).toBe("ended");
    expect(roleState(sessions({}), "child", undefined)).toBe("started");
    // DSH was killed in the middle of the child's turn.
    const open = { projectionValues: { subagentTiming: { settledMs: 0, active: { since: 1, through: 2 } } } };
    expect(roleState(sessions(open), "child", undefined)).toBe("ended");
    expect(roleState(sessions({ ...open, running: true }), "child", undefined)).toBe("running");
    expect(roleState(sessions({ running: true }, false), "child", undefined)).toBe("started");
  });
});
