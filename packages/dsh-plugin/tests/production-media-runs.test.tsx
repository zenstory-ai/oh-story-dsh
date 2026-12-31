// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { MediaRun, MediaRunStatus } from "../src/client/background-work.js";
import { DramaProductionView } from "../src/client/drama-production-view.js";
import { parseEpisodeProduction } from "../src/client/drama-production.js";
import { createPendingJob, reconcileProductionJobs, type ProductionJob, type ProductionMediaVersion } from "../src/client/production-runtime.js";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no popovers.
  HTMLElement.prototype.showPopover = () => undefined;
});
const roots: Root[] = [];
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = "";
});

const episode = "剧集/EP001";
const job = (id: string, extra: Partial<ProductionJob> = {}): ProductionJob => (
  { ...createPendingJob({ id, targetId: "SHOT-EP001-001", kind: "image", prompt: "p" }), status: "running", progress: 10, ...extra });
const run = (args: string, status: MediaRunStatus = "running", jobId = "oh-story-media-1"): MediaRun => ({ jobId, label: `production_tool.py ${args}`, status });
/** The jobs after the Session went idle. */
const idle = (jobs: readonly ProductionJob[], runs: readonly MediaRun[], versions: readonly ProductionMediaVersion[] = []) => reconcileProductionJobs(jobs, [], false, versions, runs);

describe("production jobs and the media runs that generate them", () => {
  it("keeps a job generating after the turn ends while its run lives, and revives one it had given up on", () => {
    expect(idle([job("JOB-1")], [])[0]?.status).toBe("dispatched_unknown");
    for (const args of ["run . --job-id JOB-1", "run-batch . --job-ids JOB-0 JOB-1", "collect . --job-id=JOB-1"]) {
      expect(idle([job("JOB-1")], [run(args)])[0]).toMatchObject({ status: "running", error: undefined });
      expect(idle([job("JOB-1", { status: "dispatched_unknown", error: "x" })], [run(args, "stopping")])[0]).toMatchObject({ status: "running", error: undefined });
    }
  });

  it("does not take another job's run, or a narration run, for its own", () => {
    const jobs = [job("JOB-1"), job("JOB-10")];
    expect(idle(jobs, [run("run . --job-id JOB-10")]).map(({ status }) => status)).toEqual(["dispatched_unknown", "running"]);
    expect(idle([job("JOB-1")], [{ jobId: "x", label: "tts.py segments.json", status: "running" }])[0]?.status).toBe("dispatched_unknown");
  });

  it("does not give a job up while a run that names none of the jobs is live", () => {
    const batch = run("run-batch . --batch-id EP001-keyframes");
    expect(idle([job("JOB-1")], [batch])[0]?.status).toBe("running");
    expect(idle([job("CUT", { kind: "composition" })], [batch])[0]?.status).toBe("dispatched_unknown");
    expect(idle([job("JOB-1")], [{ ...batch, status: "finished" }])[0]?.status).toBe("dispatched_unknown");
  });

  it("warns about the charge when a run ended without finishing, even while the Agent works on", () => {
    for (const status of ["stopped", "interrupted", "failed", "unknown"] as const) {
      const [ended] = reconcileProductionJobs([job("JOB-1")], [], true, [], [run("run . --job-id JOB-1", status)]);
      expect(ended).toMatchObject({ status: "dispatched_unknown", error: expect.stringMatching(/可能已经接单并计费.*不要直接重新生成/u) });
    }
    // Collecting the result afterwards is the newer run.
    expect(idle([job("JOB-1")], [run("run . --job-id JOB-1", "stopped"), run("collect . --job-id JOB-1")])[0]?.status).toBe("running");
    const output: ProductionMediaVersion = { id: "v", targetId: "SHOT-EP001-001", kind: "image", url: "/v", path: `${episode}/制作成果/SHOT-EP001-001-JOB-1.png` };
    expect(idle([job("JOB-1")], [run("run . --job-id JOB-1", "stopped")], [output])[0]?.status).toBe("succeeded");
  });
});

describe("the task board", () => {
  const production = parseEpisodeProduction({
    [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 门外停步\n- 时长：4s\n\n### 冻结关键帧提示词\n> 雨夜"
  }, episode);

  function board(props: Partial<ComponentProps<typeof DramaProductionView>>): HTMLElement {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const nothing = (): void => undefined;
    const resolved = (): Promise<void> => Promise.resolve();
    act(() => {
      root.render(<DramaProductionView
        sessionId="s1" production={production} sessionRunning={false} queue={[]} section="tasks" selectedId={undefined}
        jobs={[]} versions={[]} libraryVersions={[]} selections={{}} manualReferences={{}} sequence={[]} canvas={{}} viewport={undefined}
        onSectionChange={nothing} onSelect={nothing} onNavigate={nothing} onJobsChange={nothing} onSelectionsChange={nothing}
        onManualReferencesChange={nothing} onOpenMedia={nothing} onSequenceChange={nothing} onCanvasChange={nothing} onViewportChange={nothing}
        onDispatchPrompt={resolved} onCancelTurn={resolved} onRemoveQueued={resolved} onRefresh={nothing}
        {...props}
      />);
    });
    return host;
  }
  const button = (host: HTMLElement, label: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  const click = async (host: HTMLElement, label: string): Promise<void> => { await act(async () => { button(host, label)!.click(); await Promise.resolve(); }); };

  it("stops the media run itself, not the turn, and says what that does not undo", async () => {
    const onStopMediaRun = vi.fn(() => Promise.resolve(true));
    const onCancelTurn = vi.fn(() => Promise.resolve());
    const host = board({ jobs: [job("JOB-1")], sessionRunning: true, mediaRuns: [run("run . --job-id JOB-1")], onStopMediaRun, onCancelTurn });
    expect(host.textContent).toContain("生成中");
    expect(button(host, "停止当前生成")).toBeUndefined();
    await click(host, "停止本机任务");
    expect(onStopMediaRun).not.toHaveBeenCalled();
    await click(host, "确认停止（可能已计费）");
    expect(onStopMediaRun).toHaveBeenCalledExactlyOnceWith("oh-story-media-1");
    expect(onCancelTurn).not.toHaveBeenCalled();
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/不能撤回，仍可能完成并计费/u);
  });

  it.each([
    ["already finished", () => Promise.resolve(false), "已经结束，不需要停止"],
    ["could not be stopped", () => Promise.reject(new Error("没有停止成功")), "没有停止成功"]
  ])("says so when the run %s", async (_case, onStopMediaRun, text) => {
    const host = board({ jobs: [job("JOB-1")], mediaRuns: [run("run . --job-id JOB-1")], onStopMediaRun });
    await click(host, "停止本机任务");
    await click(host, "确认停止（可能已计费）");
    expect(host.querySelector('[role="status"]')?.textContent).toContain(text);
  });

  it("offers no stop it cannot keep: a run being stopped, or one that names no job", () => {
    const stopping = board({ jobs: [job("JOB-1")], mediaRuns: [run("run . --job-id JOB-1", "stopping")] });
    expect(button(stopping, "正在停止…")?.disabled).toBe(true);
    const unnamed = board({ jobs: [job("JOB-1")], sessionRunning: true, mediaRuns: [run("run-batch . --batch-id mine")] });
    expect(button(unnamed, "停止当前生成")).toBeUndefined();
    expect(unnamed.textContent).toContain("请到对话区的后台任务里操作");
    expect(button(board({ jobs: [job("JOB-1")], sessionRunning: true }), "停止当前生成")).toBeDefined();
  });

  it("does not order the same picture again while it is being generated, alone or in a batch", async () => {
    const onDispatchPrompt = vi.fn(() => Promise.resolve());
    const batch = job("BATCH", { targetId: "BATCH-KEYFRAMES", prompt: "SHOT-EP001-001\n雨夜" });
    for (const live of [job("JOB-1"), batch]) {
      const host = board({ section: "shots", jobs: [live], mediaRuns: [run(`run . --job-id ${live.id}`)], onDispatchPrompt });
      await click(host, "生成关键帧");
      await vi.waitFor(async () => {
        await act(async () => { await Promise.resolve(); });
        expect(host.querySelector('[role="status"]')?.textContent).toMatch(/正在生成，请等它完成/u);
      });
    }
    expect(onDispatchPrompt).not.toHaveBeenCalled();
    const ended = board({ section: "shots", jobs: [job("JOB-1")], mediaRuns: [run("run . --job-id JOB-1", "finished")], onDispatchPrompt });
    await click(ended, "生成关键帧");
    await act(async () => { await vi.waitFor(() => { expect(onDispatchPrompt).toHaveBeenCalledOnce(); }); });
  });
});
