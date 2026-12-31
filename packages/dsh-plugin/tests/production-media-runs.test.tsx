// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { MediaRun, MediaRunStatus } from "../src/client/background-work.js";
import { DramaProductionView } from "../src/client/drama-production-view.js";
import { parseEpisodeProduction } from "../src/client/drama-production.js";
import { runsForEpisode } from "../src/client/production-media-runs.js";
import { createPendingJob, reconcileProductionJobs, trackJob, type ProductionJob, type ProductionMediaVersion } from "../src/client/production-runtime.js";

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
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

  it("believes a job's own ended run over an unrelated live one, such as music", () => {
    const music = run("run . --job-id music-theme", "running", "oh-story-media-2");
    const [ended, open] = idle([job("JOB-1"), job("JOB-2")], [run("run . --job-id JOB-1", "failed"), music]);
    expect(ended).toMatchObject({ status: "dispatched_unknown", error: expect.stringContaining("可能已经接单并计费") });
    expect(open?.status).toBe("running");
  });

  it("does not take a run of another episode for one that names no job", () => {
    const other = run("run . --job-id JOB-9");
    const music = run("run . --job-id music-theme");
    const jobs = { [episode]: [job("JOB-1")], "剧集/EP002": [job("JOB-9")] };
    expect(runsForEpisode([other, music], jobs, episode)).toEqual([music]);
    expect(runsForEpisode([other, music], jobs, "剧集/EP002")).toEqual([other, music]);
  });

  it("does not call a live run over because a later attempt to collect it was refused", () => {
    for (const status of ["running", "elsewhere"] as const) {
      expect(idle([job("JOB-1")], [run("run . --job-id JOB-1", status), run("collect . --job-id JOB-1", "failed")])[0]?.status).toBe("running");
    }
  });

  it("never says that a run of the original Session is over, until its results are here", () => {
    const inherited = run("run . --job-id JOB-1", "elsewhere");
    expect(idle([job("JOB-1")], [inherited])[0]).toMatchObject({ status: "running", error: undefined });
    expect(idle([job("JOB-1")], [run("run-batch . --batch-id mine", "elsewhere")])[0]?.status).toBe("running");
    const output: ProductionMediaVersion = { id: "v", targetId: "SHOT-EP001-001", kind: "image", url: "/v", path: `${episode}/制作成果/SHOT-EP001-001-JOB-1.png` };
    expect(idle([job("JOB-1")], [inherited], [output])[0]?.status).toBe("succeeded");
  });

  it("says that a lost run may still be going on", () => {
    expect(idle([job("JOB-1")], [run("run . --job-id JOB-1", "lost")])[0]?.error).toMatch(/可能还在运行。供应商可能已经接单并计费/u);
  });

  it("warns about the charge when a run ended without finishing, even while the Agent works on", () => {
    for (const status of ["stopped", "interrupted", "failed", "lost"] as const) {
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
    [`${episode}/分镜.md`]: ["门外停步", "推门"].map((title, index) => `## SHOT-EP001-00${String(index + 1)} · ${title}\n- 时长：4s\n\n### 冻结关键帧提示词\n> 雨夜`).join("\n\n")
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
    expect(unnamed.textContent).toContain("认不出是不是这一项");
    const inherited = board({ jobs: [job("JOB-1")], mediaRuns: [run("run . --job-id JOB-1", "elsewhere")] });
    expect(button(inherited, "停止本机任务")).toBeUndefined();
    expect(inherited.textContent).toContain("在原来的对话里生成");
    expect(button(board({ jobs: [job("JOB-1")], sessionRunning: true }), "停止当前生成")).toBeDefined();
  });

  const notice = (host: HTMLElement) => host.querySelector('[role="status"]')?.textContent;
  /** Clicks on the shot board: what was ordered, and what the creator was told. */
  async function order(label: string, jobs: readonly ProductionJob[], mediaRuns: readonly MediaRun[], card = 1) {
    const onDispatchPrompt = vi.fn<(prompt: string) => Promise<void>>(() => Promise.resolve());
    const onJobsChange = vi.fn<(jobs: ProductionJob[]) => void>();
    const host = board({ section: "shots", jobs, mediaRuns, onDispatchPrompt, onJobsChange });
    const target = [...host.querySelectorAll("button")].filter((item) => item.textContent === label)[card - 1]!;
    await act(async () => { target.click(); await Promise.resolve(); });
    return { prompt: onDispatchPrompt.mock.calls[0]?.[0], job: onJobsChange.mock.calls.at(-1)?.[0].at(-1), notice: notice(host) };
  }
  const track = (jobs: readonly ProductionJob[], jobId: string, targetId: string, expectedOutputs?: number) => (
    trackJob(jobs, { action: "track_job", episode, jobId, targetId, jobKind: "image", expectedOutputs }));

  it("does not order a picture again while it is being generated, but does once that has ended", async () => {
    const again = await order("生成关键帧", [job("JOB-1")], [run("run . --job-id JOB-1")]);
    expect(again.prompt).toBeUndefined();
    expect(again.notice).toMatch(/正在生成，请等它完成/u);
    expect((await order("生成关键帧", [job("JOB-1")], [run("run . --job-id JOB-1", "finished")])).prompt).toBeDefined();
    expect((await order("生成关键帧", [job("JOB-1")], [run("run . --job-id JOB-1")], 2)).prompt).toContain("SHOT-EP001-002");
  });

  it("still knows what is in a batch after the Agent registered it under a name of its own", async () => {
    const batch = (await order("批量生成关键帧", [], [])).job!;
    for (const name of ["EP001-keyframes", "SHOT-EP001-001"]) {
      const jobs = track([batch], batch.id, name);
      expect(jobs[0]).toMatchObject({ status: "running", targetId: "BATCH-KEYFRAMES", expectedOutputs: 2 });
      for (const [label, card] of [["生成关键帧", 1], ["生成关键帧", 2], ["批量生成关键帧", 1]] as const) {
        const again = await order(label, jobs, [run(`run-batch . --batch-id ${batch.id}`)], card);
        expect(again.prompt).toBeUndefined();
        expect(again.notice).toContain("正在生成，请等它完成");
      }
    }
  });

  it("orders nothing a batch may include after a page reload, when only the Agent's record is left", async () => {
    for (const [name, count] of [["BATCH-KEYFRAMES", 2], ["EP001-keyframes", undefined], ["SHOT-EP001-001", 2], ["SHOT-EP001-001~002", undefined], ["SHOT-EP001-001、SHOT-EP001-002", 2]] as const) {
      const jobs = track([], "B", name, count);
      for (const label of ["生成关键帧", "批量生成关键帧"]) {
        const again = await order(label, jobs, [run("run-batch . --batch-id B")], label === "生成关键帧" ? 2 : 1);
        expect(again.prompt, name).toBeUndefined();
        expect(again.notice).toContain("正在生成");
      }
      expect((await order("生成关键帧", jobs, [run("run-batch . --batch-id B", "finished")])).prompt).toBeDefined();
    }
    // One registered shot leaves the others free.
    expect((await order("生成关键帧", track([], "J", "SHOT-EP001-001"), [run("run . --job-id J")], 2)).prompt).toBeDefined();
  });

  it("leaves a shot that is being generated out of a batch, and says so", async () => {
    const batch = await order("批量生成关键帧", [job("JOB-1")], [run("run . --job-id JOB-1")]);
    expect(batch.prompt).toContain("投产对象（source_entry）：SHOT-EP001-002\n");
    expect(batch.prompt).toContain("targetId 填 BATCH-KEYFRAMES");
    expect(batch.job).toMatchObject({ orderedIds: ["SHOT-EP001-002"], expectedOutputs: 1 });
    expect(batch.notice).toMatch(/已跳过 1 个可能还在生成的镜头.*1 个镜头正在一起准备/u);
    const none = await order("批量生成关键帧", [job("JOB-1"), job("JOB-2", { targetId: "SHOT-EP001-002" })], [run("run . --job-id JOB-1"), run("run . --job-id JOB-2")]);
    expect(none.prompt).toBeUndefined();
    expect(none.notice).toMatch(/都没有重新提交.*正在生成/u);
  });

  it("does not order again what the original Session may still be generating", async () => {
    const inherited = [run("run . --job-id JOB-1", "elsewhere")];
    const again = await order("生成关键帧", [job("JOB-1")], inherited);
    expect(again.prompt).toBeUndefined();
    expect(again.notice).toMatch(/可能还在原来的对话里生成.*避免重复计费/u);
    expect((await order("批量生成关键帧", [job("JOB-1")], inherited)).job?.orderedIds).toEqual(["SHOT-EP001-002"]);
    expect((await order("生成关键帧", [job("JOB-1", { status: "succeeded" })], inherited)).prompt).toBeDefined();
  });
});
