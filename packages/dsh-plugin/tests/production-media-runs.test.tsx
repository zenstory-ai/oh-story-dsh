// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaRun, MediaRunStatus } from "../src/client/background-work.js";
import { DramaProductionView } from "../src/client/drama-production-view.js";
import { parseEpisodeProduction } from "../src/client/drama-production.js";
import { runsForEpisode } from "../src/client/production-media-runs.js";
import { cancelJob, createPendingJob, endPreparation, queuedItemForJob, reconcileProductionJobs, trackJob, type ProductionJob, type ProductionMediaVersion } from "../src/client/production-runtime.js";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no popovers.
  HTMLElement.prototype.showPopover = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
});
const roots: Root[] = [];
beforeEach(() => {
  // Every generation service is connected.
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({
    writable: true, settings: {}, python: { ok: true, version: "3.12", minimum: "3.10" }, adapterConfig: { path: "/x.json", generated: true, ok: true },
    adapters: [{ name: "image", label: "image", modality: "image", configured: true, requiredEnv: [], missing: [], hostOnly: [] }]
  }))));
});
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const episode = "剧集/EP001";
const job = (id: string, extra: Partial<ProductionJob> = {}): ProductionJob => (
  { ...createPendingJob({ id, targetId: "SHOT-EP001-001", kind: "image", prompt: "p" }), status: "running", progress: 10, ...extra });
const run = (args: string, status: MediaRunStatus = "running", jobId = "oh-story-media-1"): MediaRun => ({ jobId, label: `production_tool.py ${args}`, status, ...status === "elsewhere" && { elsewhere: true } });
const output = (jobId: string, target = "SHOT-EP001-001"): ProductionMediaVersion => ({ id: `${jobId}-${target}`, targetId: target, kind: "image", url: "/v", path: `${episode}/制作成果/${target}-${jobId}.png` });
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

  it("does not call a run over because a later attempt to collect it was refused", () => {
    const after = (status: MediaRunStatus) => idle([job("JOB-1")], [run("run . --job-id JOB-1", status), run("collect . --job-id JOB-1", "failed")])[0];
    expect(after("running")?.status).toBe("running");
    expect(after("elsewhere")?.error).toMatch(/这次生成没有正常完成。原来的对话里可能还在生成它/u);
    expect(after("lost")?.error).toMatch(/这次生成没有正常完成。有一次生成没有结束记录，它可能还在运行/u);
  });

  it("says plainly that a run may go on where this Session cannot see it, until its results are here", () => {
    for (const [status, text] of [["elsewhere", /^原来的对话里可能还在生成它，这里看不到是否完成。供应商可能已经接单并计费/u], ["lost", /^有一次生成没有结束记录，它可能还在运行。供应商可能已经接单并计费/u]] as const) {
      const unseen = run("run . --job-id JOB-1", status);
      expect(idle([job("JOB-1")], [unseen])[0]).toMatchObject({ status: "dispatched_unknown", error: expect.stringMatching(text) });
      expect(idle([job("JOB-1")], [unseen], [output("JOB-1")])[0]).toMatchObject({ status: "succeeded", error: undefined });
    }
  });

  it("never takes an unnamed run of the original Session for a job registered after the fork", () => {
    const inherited = run("run . --job-id music-theme", "elsewhere");
    expect(idle([job("JOB-1")], [inherited])[0]?.error).toContain("这一轮已结束，还没找到生成结果");
    expect(idle([job("JOB-1", { inherited: true })], [inherited])[0]?.error).toContain("原来的对话里可能还在生成它");
    // What the fork's own batch did is told either way.
    const own = run("run-batch . --batch-id mine", "failed", "oh-story-media-2");
    expect(idle([job("JOB-1")], [inherited, own])[0]?.error).toMatch(/^这次生成没有正常完成。供应商/u);
    expect(idle([job("JOB-1", { inherited: true })], [inherited, own])[0]?.error).toMatch(/^这次生成没有正常完成。原来的对话里可能还在生成它/u);
  });

  it("gives an unnamed run from before the fork only to jobs from before it, also when it is known to be lost or failed", () => {
    for (const status of ["lost", "failed"] as const) {
      const old: MediaRun = { ...run("run . --job-id music-theme", status), elsewhere: true };
      expect(idle([job("JOB-1")], [old])[0]?.error).toContain("这一轮已结束，还没找到生成结果");
      expect(idle([job("JOB-1", { inherited: true })], [old])[0]?.error).toContain("供应商可能已经接单并计费，请先在对话里检查");
    }
  });

  it("does not call an inherited job over when the copied log knows no run of it", () => {
    const first = run("run . --job-id B-SHOT-001", "finished");
    const batch = job("B", { targetId: "BATCH-KEYFRAMES", expectedOutputs: 3, inherited: true });
    for (const runs of [[], [{ ...first, elsewhere: true as const }]]) {
      expect(idle([batch], runs, [output("B")])[0]).toMatchObject({ status: "dispatched_unknown", error: expect.stringMatching(/^原来的对话里可能还在生成它/u) });
    }
    // One that names the job tells how it went.
    expect(idle([job("JOB-1", { inherited: true })], [{ ...run("run . --job-id JOB-1", "finished"), elsewhere: true }])[0]?.error).toContain("这一轮已结束，还没找到生成结果");
  });

  it("keeps the warning about a run out of sight during a turn, also when some results are here", () => {
    const lost = run("run-batch . --batch-id mine", "lost");
    const [warned] = idle([job("B", { targetId: "BATCH-KEYFRAMES", expectedOutputs: 3 })], [lost], [output("B")]);
    expect(reconcileProductionJobs([warned!], [], true, [output("B")], [lost])[0]).toMatchObject({ status: "dispatched_unknown", completedOutputs: 1, error: expect.stringContaining("可能还在运行") });
  });

  it("does not call a batch of unknown size complete at its first result while more may come", () => {
    const [batch] = trackJob([], { action: "track_job", episode, jobId: "B", targetId: "EP001-keyframes", jobKind: "image" }, undefined);
    for (const args of ["run-batch . --batch-id B", "run-batch . --batch-id mine"]) {
      expect(idle([batch!], [run(args)], [output("B")])[0]).toMatchObject({ status: "running", completedOutputs: 1, progress: 99 });
      expect(idle([batch!], [run(args, "lost")], [output("B")])[0]).toMatchObject({ status: "dispatched_unknown", error: expect.stringContaining("可能还在运行") });
      expect(idle([batch!], [run(args, "finished")], [output("B")])[0]?.status).toBe("succeeded");
    }
    // Its shots may be run one by one: each finish looks like the end until the next run starts.
    const first = run("run . --job-id B-SHOT-001", "finished");
    const [between] = idle([batch!], [first], [output("B")]);
    expect(between?.status).toBe("succeeded");
    const second = run("run . --job-id B-SHOT-002", "running", "oh-story-media-2");
    expect(idle([between!], [first, second], [output("B")])[0]).toMatchObject({ status: "running", completedOutputs: 1 });
    // Named targets are a count, and so is a later registration.
    const listed = trackJob([], { action: "track_job", episode, jobId: "B", targetId: "SHOT-EP001-001、SHOT-EP001-002", jobKind: "image" }, undefined);
    expect(listed[0]).toMatchObject({ expectedOutputs: 2, uncounted: undefined });
    expect(trackJob([batch!], { action: "track_job", episode, jobId: "B", targetId: "EP001-keyframes", jobKind: "image", expectedOutputs: 3 }, undefined)[0]).toMatchObject({ expectedOutputs: 3, uncounted: undefined });
  });

  it("tells how the newest run that names no job ended, once the turn is over", () => {
    for (const [status, text] of [["lost", "可能还在运行"], ["failed", "没有正常完成"], ["stopped", "已在本机停止"], ["interrupted", "被打断了"]] as const) {
      const runs = [run("run . --job-id music-theme", "finished"), run("run-batch . --batch-id mine", status, "oh-story-media-2")];
      expect(idle([job("JOB-1")], runs)[0]).toMatchObject({ status: "dispatched_unknown", error: expect.stringMatching(new RegExp(`${text}.*可能已经接单并计费`, "u")) });
      // The Agent has just registered the job and is about to run it.
      expect(reconcileProductionJobs([job("JOB-1")], [], true, [], runs)[0]?.status).toBe("running");
    }
  });

  it("takes a job up again when a run that names no job starts after the earlier one ended", () => {
    const first = run("run . --job-id B-SHOT-001");
    const [ended] = idle([job("B")], [{ ...first, status: "finished" }]);
    expect(ended?.status).toBe("dispatched_unknown");
    expect(idle([ended!], [{ ...first, status: "finished" }, run("run . --job-id B-SHOT-002", "running", "oh-story-media-2")])[0]).toMatchObject({ status: "running", error: undefined });
  });

  it("warns about the charge when a run ended without finishing, even while the Agent works on", () => {
    for (const status of ["stopped", "interrupted", "failed", "lost"] as const) {
      const [ended] = reconcileProductionJobs([job("JOB-1")], [], true, [], [run("run . --job-id JOB-1", status)]);
      expect(ended).toMatchObject({ status: "dispatched_unknown", error: expect.stringMatching(/可能已经接单并计费.*不要直接重新生成/u) });
    }
    // Collecting the result afterwards is the newer run.
    expect(idle([job("JOB-1")], [run("run . --job-id JOB-1", "stopped"), run("collect . --job-id JOB-1")])[0]?.status).toBe("running");
    expect(idle([job("JOB-1")], [run("run . --job-id JOB-1", "stopped")], [output("JOB-1")])[0]?.status).toBe("succeeded");
  });

  it("takes a job up again when a run names it although its preparation was cut short", () => {
    for (const outcome of ["stopped", "failed"] as const) {
      const [cut] = endPreparation([job("JOB-1", { status: "preparing", progress: 0 })], { action: "preparation_ended", jobId: "JOB-1", outcome });
      expect(idle([cut!], [run("run . --job-id JOB-2")])[0]).toBe(cut);
      for (const args of ["run . --job-id JOB-1", "run-batch . --batch-id JOB-1"]) {
        expect(idle([cut!], [run(args)])[0]).toMatchObject({ status: "running", progress: 10, error: undefined });
        // The workbench may see the run only after it is over.
        expect(idle([cut!], [run(args, "lost")])[0]).toMatchObject({ status: "dispatched_unknown", error: expect.stringContaining("可能还在运行") });
        expect(idle([cut!], [run(args, "finished")])[0]).toMatchObject({ status: "dispatched_unknown", error: "这一轮已结束，还没找到生成结果。先刷新看看，避免重复扣费。" });
        expect(idle([cut!], [run(args, "finished")], [output("JOB-1")])[0]).toMatchObject({ status: "succeeded", completedOutputs: 1, error: undefined });
      }
    }
    // A cut is assembled without a media run.
    const composition = job("CUT", { kind: "composition", status: "canceled" });
    expect(idle([composition], [run("run . --job-id CUT")])[0]).toBe(composition);
  });

  it("settles a job at once when a message that repeats its 任务 ID waits in the queue and some results are here", () => {
    const queue = [{ id: "row", preview: "任务 ID：JOB-1 继续" }];
    const again = (list: readonly ProductionJob[], runs: readonly MediaRun[]) => reconcileProductionJobs(list, queue, true, [output("JOB-1")], runs);
    for (const status of ["preparing", "awaiting_confirmation", "pending", "running", "dispatched_unknown", "failed", "canceled"] as const) {
      for (const runs of [[], [run("run . --job-id JOB-1", "finished")], [run("run . --job-id JOB-1", "stopped")]]) {
        const once = again([job("JOB-1", { status, expectedOutputs: 2 })], runs);
        expect(again(once, runs), `${status}, ${String(runs[0]?.status)}`).toEqual(once);
        if (status === "running") expect(once[0]).toMatchObject({ status: "pending", progress: 50, completedOutputs: 1 });
      }
    }
  });

  it("calls a stopped job canceled only when no run of it may have been charged", () => {
    const mine = "run-batch . --batch-id mine";
    const stopped = (runs: readonly MediaRun[], extra: Partial<ProductionJob> = {}) => cancelJob([job("JOB-1", extra), job("JOB-2")], "JOB-1", runs);
    expect(stopped([]).map(({ status }) => status)).toEqual(["canceled", "running"]);
    expect(stopped([run(mine, "finished")])[0]).toMatchObject({ status: "canceled", progress: 0 });
    expect(stopped([run(mine, "lost")])[0]).toMatchObject({ status: "dispatched_unknown", error: expect.stringContaining("可能还在运行") });
    expect(stopped([], { inherited: true })[0]).toMatchObject({ status: "dispatched_unknown", error: expect.stringContaining("原来的对话里可能还在生成它") });
    // Only one that has begun can have a run which names no job.
    expect(stopped([run(mine, "lost")], { status: "preparing" })[0]?.status).toBe("canceled");
  });
});

describe("the task board", () => {
  const production = parseEpisodeProduction({
    [`${episode}/分镜.md`]: ["门外停步", "推门"].map((title, index) => `## SHOT-EP001-00${String(index + 1)} · ${title}\n- 时长：4s\n\n### 冻结关键帧提示词\n> 雨夜`).join("\n\n")
  }, episode);

  function board(props: Partial<ComponentProps<typeof DramaProductionView>>): HTMLElement {
    return mount(props).host;
  }
  function mount(first: Partial<ComponentProps<typeof DramaProductionView>>) {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const nothing = (): void => undefined;
    const resolved = (): Promise<void> => Promise.resolve();
    const render = (props: Partial<ComponentProps<typeof DramaProductionView>>): void => { act(() => {
      root.render(<DramaProductionView
        sessionId="s1" production={production} sessionRunning={false} queue={[]} section="tasks" selectedId={undefined}
        jobs={[]} versions={[]} libraryVersions={[]} selections={{}} manualReferences={{}} sequence={[]} canvas={{}} viewport={undefined}
        onSectionChange={nothing} onSelect={nothing} onNavigate={nothing} onJobsChange={nothing} onSelectionsChange={nothing}
        onManualReferencesChange={nothing} onOpenMedia={nothing} onSequenceChange={nothing} onCanvasChange={nothing} onViewportChange={nothing}
        onDispatchPrompt={resolved} onCancelTurn={resolved} onRemoveQueued={resolved} onRefresh={nothing}
        {...props}
      />);
    }); };
    render(first);
    return { host, render };
  }
  const button = (host: HTMLElement, label: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  /** Long enough for the service check that comes before an order. */
  const settled = (): Promise<void> => new Promise((accept) => { setTimeout(accept, 0); });
  const click = async (host: HTMLElement, label: string): Promise<void> => { await act(async () => { button(host, label)!.click(); await settled(); }); };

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
    const inherited = board({ jobs: idle([job("JOB-1")], [run("run . --job-id JOB-1", "elsewhere")]), mediaRuns: [run("run . --job-id JOB-1", "elsewhere")] });
    expect(button(inherited, "停止本机任务")).toBeUndefined();
    expect(inherited.textContent).toMatch(/结果待核对.*原来的对话里可能还在生成它/u);
    expect(button(board({ jobs: [job("JOB-1")], sessionRunning: true }), "停止当前生成")).toBeDefined();
  });

  const notice = (host: HTMLElement) => host.querySelector('[role="status"]')?.textContent;
  const question = (host: HTMLElement) => host.querySelector('[role="alertdialog"] > span')?.textContent;
  /** Clicks on the shot board: what was ordered, and what the creator was told or asked. */
  async function order(label: string, jobs: readonly ProductionJob[], mediaRuns: readonly MediaRun[], card = 1, versions: readonly ProductionMediaVersion[] = []) {
    const onDispatchPrompt = vi.fn<(prompt: string) => Promise<void>>(() => Promise.resolve());
    const onJobsChange = vi.fn<(jobs: ProductionJob[]) => void>();
    const host = board({ section: "shots", jobs, mediaRuns, versions, onDispatchPrompt, onJobsChange });
    const target = [...host.querySelectorAll("button")].filter((item) => item.textContent === label)[card - 1]!;
    await act(async () => { target.click(); await settled(); });
    const result = () => ({ prompt: onDispatchPrompt.mock.calls[0]?.[0], job: onJobsChange.mock.calls.at(-1)?.[0].at(-1), notice: notice(host), question: question(host) });
    return { ...result(), answer: async (choice: string) => { await click(host, choice); return result(); } };
  }
  const track = (jobs: readonly ProductionJob[], jobId: string, targetId: string, expectedOutputs?: number, inherited?: true) => (
    trackJob(jobs, { action: "track_job", episode, jobId, targetId, jobKind: "image", expectedOutputs }, inherited));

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
    expect(batch.prompt!.split("\n镜头：\n")[1]).toBe("SHOT-EP001-002 · 镜头 02「推门」");
    expect(batch.job).toMatchObject({ orderedIds: ["SHOT-EP001-002"], expectedOutputs: 1 });
    expect(batch.notice).toMatch(/已跳过 1 个可能还在生成的镜头，避免重复扣费。正在准备这一批的参数，共 1 个/u);
    const none = await order("批量生成关键帧", [job("JOB-1"), job("JOB-2", { targetId: "SHOT-EP001-002" })], [run("run . --job-id JOB-1"), run("run . --job-id JOB-2")]);
    expect(none.prompt).toBeUndefined();
    expect(none.notice).toMatch(/都没有重新提交.*正在生成/u);
  });

  it("does not order what a run without a job name may be generating, also when the job had been given up", async () => {
    const live = [run("run . --job-id mine-SHOT-002")];
    for (const status of ["running", "dispatched_unknown"] as const) {
      const again = await order("生成关键帧", [job("B", { status, orderedIds: ["SHOT-EP001-001", "SHOT-EP001-002"], expectedOutputs: 2 })], live, 2);
      expect(again.prompt).toBeUndefined();
      expect(again.question).toBeUndefined();
      expect(again.notice).toMatch(/认不出里面有没有「推门」。请等它结束/u);
    }
  });

  it.each([
    ["elsewhere", "可能还在原来的对话里生成，这里看不到是否完成", "在原来的对话里开始"],
    ["lost", "以前的生成没有结束记录，可能还在运行", "没有结束记录"]
  ] as const)("asks before it orders what a run that is %s may still be generating, and sends the Agent after that one first", async (status, reason, origin) => {
    const runs = [run("run . --job-id JOB-1", status)];
    const jobs = idle([job("JOB-1")], runs);
    const asked = await order("生成关键帧", jobs, runs);
    expect(asked.prompt).toBeUndefined();
    expect(asked.question).toBe(`「门外停步」${reason}。现在重新生成，可能会重复扣费。`);
    expect(document.activeElement?.textContent).toBe("取消");
    expect(await asked.answer("取消")).toMatchObject({ prompt: undefined, question: undefined });

    const ordered = await (await order("生成关键帧", jobs, runs)).answer("仍要重新生成");
    expect(ordered).toMatchObject({ question: undefined, job: { targetId: "SHOT-EP001-001", orderedIds: ["SHOT-EP001-001"], status: "preparing" } });
    expect(ordered.prompt).toMatch(new RegExp(`先核对以前的任务。[^]*- JOB-1（${origin}，命令：production_tool.py run \\. --job-id JOB-1）[^]*audit[^]*collect --job-id[^]*准备生成：第 1 集`, "u"));
    // Naming the earlier job must not make the workbench take it for the queued one.
    expect(queuedItemForJob("JOB-1", [{ id: "q", preview: ordered.prompt! }])).toBeUndefined();
    expect(queuedItemForJob(ordered.job!.id, [{ id: "q", preview: ordered.prompt! }])).toBeDefined();
    // The other shot is not concerned.
    const other = await order("生成关键帧", jobs, runs, 2);
    expect(other.question).toBeUndefined();
    expect(other.prompt).not.toContain("以前的任务");
  });

  it("asks once for a batch, counts the shots concerned, and spares those with a result of the earlier job", async () => {
    const runs = [run("run-batch . --batch-id B", "elsewhere")];
    const jobs = idle(track([], "B", "BATCH-KEYFRAMES", 2, true), runs);
    expect((await order("批量生成关键帧", jobs, runs)).question).toMatch(/^这一批里有 2 个镜头可能还在原来的对话里生成/u);
    const versions = [output("B")];
    expect((await order("重新生成关键帧", jobs, runs, 1, versions)).prompt).toBeDefined();
    const asked = await order("批量生成关键帧", jobs, runs, 1, versions);
    expect(asked.prompt).toBeUndefined();
    expect(asked.question).toMatch(/^这一批里有 1 个镜头/u);
    const ordered = await asked.answer("仍要重新生成");
    expect(ordered.job?.orderedIds).toEqual(["SHOT-EP001-001", "SHOT-EP001-002"]);
    expect(ordered.prompt?.match(/- B（在原来的对话里开始/gu)).toHaveLength(1);
  });

  it("asks nothing about an unnamed run of the original Session for a job registered after the fork", async () => {
    const runs = [run("run . --job-id music-theme", "elsewhere")];
    const click = (inherited?: true) => order("生成关键帧", idle(track([], "J", "SHOT-EP001-001", 1, inherited), runs), runs);
    expect((await click()).prompt).toBeDefined();
    expect((await click(true)).question).toBeDefined();
  });

  it("still guards the rest of a batch of unknown size once its first result is here", async () => {
    const first = [output("B")];
    const jobs = (runs: readonly MediaRun[]) => idle(track([], "B", "EP001-keyframes"), runs, first);
    const live = [run("run-batch . --batch-id mine")];
    expect(await order("生成关键帧", jobs(live), live, 2)).toMatchObject({ prompt: undefined, notice: expect.stringContaining("认不出里面有没有「推门」") });
    const lost = [run("run-batch . --batch-id mine", "lost")];
    expect((await order("生成关键帧", jobs(lost), lost, 2)).question).toBeDefined();
  });

  it("sends the Agent after an inherited job without a command when none is known", async () => {
    const jobs = idle(track([], "J", "SHOT-EP001-001", 1, true), []);
    const ordered = await (await order("生成关键帧", jobs, [])).answer("仍要重新生成");
    expect(ordered.prompt).toContain("- J（在原来的对话里开始）\n");
  });

  it.each([["lost", undefined], ["elsewhere", true]] as const)("still asks after 停止当前生成, on a page opened during a turn, for a batch whose run is %s", async (status, inherited) => {
    const runs = [run("run-batch . --batch-id mine", status)];
    let jobs: readonly ProductionJob[] = reconcileProductionJobs(track([], "B", "BATCH-KEYFRAMES", 2, inherited), [], true, [output("B")], runs);
    const host = board({ jobs, mediaRuns: runs, versions: [output("B")], sessionRunning: true, onJobsChange: (next) => { jobs = next; } });
    expect(host.textContent).toContain("生成中");
    await click(host, "停止当前生成");
    jobs = idle(jobs, runs, [output("B")]);
    expect(jobs[0]).toMatchObject({ status: "dispatched_unknown", completedOutputs: 1, error: expect.stringContaining("可能还在") });
    const asked = await order("生成关键帧", jobs, runs, 1, [output("B")]);
    expect(asked.prompt).toBeUndefined();
    expect(asked.question).toMatch(/^「推门」.*可能会重复扣费/u);
  });

  it("offers to stop a run whose job had been called off before it started", () => {
    const runs = [run("run . --job-id JOB-1")];
    const host = board({ jobs: idle([job("JOB-1", { status: "canceled" })], runs), mediaRuns: runs });
    expect(button(host, "停止本机任务")).toBeDefined();
  });

  it("asks nothing once the job has delivered everything", async () => {
    for (const status of ["elsewhere", "lost"] as const) {
      expect((await order("生成关键帧", [job("JOB-1", { status: "succeeded" })], [run("run . --job-id JOB-1", status)])).prompt).toBeDefined();
    }
  });

  it("orders nothing on an old question once the run shows up as running, or the episode has changed", async () => {
    const onDispatchPrompt = vi.fn(() => Promise.resolve());
    const props = { section: "shots", jobs: [job("JOB-1", { status: "dispatched_unknown" })], onDispatchPrompt } as const;
    const { host, render } = mount({ ...props, mediaRuns: [run("run . --job-id JOB-1", "lost")] });
    await click(host, "生成关键帧");
    render({ ...props, production: { ...production, episodeDirectory: "剧集/EP002" }, mediaRuns: [] });
    expect(question(host)).toBeUndefined();
    render({ ...props, mediaRuns: [run("run . --job-id JOB-1")] });
    await click(host, "仍要重新生成");
    expect(onDispatchPrompt).not.toHaveBeenCalled();
    expect(notice(host)).toContain("正在生成，请等它完成");
  });
});
