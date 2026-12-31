// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DramaProductionView } from "../src/client/drama-production-view.js";
import { parseEpisodeProduction, type DramaProductionSection } from "../src/client/drama-production.js";
import { useProductionIntents } from "../src/client/production-intents.js";
import type { MediaRun } from "../src/client/background-work.js";
import { createPendingJob, type ProductionJob, type ProductionQueueEntry } from "../src/client/production-runtime.js";

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
const roots: Root[] = [];
/** What the host answers to the status request; `undefined` never answers. */
let preflight: (() => Promise<Response>) | undefined;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() { return undefined; } disconnect() { return undefined; } });
  vi.stubGlobal("fetch", vi.fn(() => preflight?.() ?? new Promise<Response>(() => undefined)));
});
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const episode = "剧集/EP001";
const production = parseEpisodeProduction({
  [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 门外停步\n- 时长：4s\n\n### 冻结关键帧提示词\n> 雨夜",
  [`${episode}/图片提示词.md`]: "## IMG-EP001-DOOR · 旧门\n### 可复制提示词\n> door",
  [`${episode}/视频提示词.md`]: "## MOTION-EP001-001 · 停步\n- 分镜：SHOT-EP001-001\n### 可复制提示词\n> 收手\n\n## MUSIC-EP001-01 · 铺底\n### 可复制提示词\n> low"
}, episode);
const services = (connected: readonly string[], generated = true) => () => Promise.resolve(Response.json({
  writable: true,
  settings: {},
  python: { ok: true, version: "3.12", minimum: "3.10" },
  adapterConfig: { path: "/x.json", generated, ok: true },
  adapters: ["image", "video", "music"].map((modality) => ({ name: modality, label: modality, modality, configured: connected.includes(modality), requiredEnv: [], missing: [], hostOnly: [] }))
}));

function view(initial: { readonly section: DramaProductionSection; readonly jobs?: readonly ProductionJob[]; readonly queue?: readonly ProductionQueueEntry[] }) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const send = vi.fn<(prompt: string) => Promise<void>>(() => Promise.resolve());
  const nothing = (): void => undefined;
  const resolved = (): Promise<void> => Promise.resolve();
  let jobs: readonly ProductionJob[] = initial.jobs ?? [];
  let setRuns: (runs: readonly MediaRun[]) => void = nothing;
  function Host() {
    const [section, setSection] = useState(initial.section);
    const [current, setCurrent] = useState(jobs);
    const [mediaRuns, setMediaRuns] = useState<readonly MediaRun[]>([]);
    jobs = current;
    setRuns = setMediaRuns;
    return <DramaProductionView
      sessionId="s1" production={production} sessionRunning={false} queue={initial.queue ?? []} section={section} selectedId={undefined}
      jobs={current} mediaRuns={mediaRuns} versions={[]} libraryVersions={[]} selections={{}} manualReferences={{}} sequence={[]} canvas={{}} viewport={undefined}
      onSectionChange={setSection} onSelect={nothing} onNavigate={nothing} onJobsChange={setCurrent} onSelectionsChange={nothing}
      onManualReferencesChange={nothing} onOpenMedia={nothing} onSequenceChange={nothing} onCanvasChange={nothing} onViewportChange={nothing}
      onDispatchPrompt={send} onCancelTurn={resolved} onRemoveQueued={resolved} onRefresh={nothing}
    />;
  }
  act(() => { root.render(<Host />); });
  const button = (label: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  const click = async (label: string): Promise<void> => {
    await act(async () => { button(label)!.click(); await new Promise((accept) => setTimeout(accept, 0)); });
  };
  return { host, send, click, button, jobs: () => jobs, runsAre: (runs: readonly MediaRun[]) => { act(() => { setRuns(runs); }); }, unmount: () => { act(() => { roots.splice(roots.indexOf(root), 1)[0]?.unmount(); }); } };
}

describe("checking the generation service before sending", () => {
  it.each([
    ["shots", "生成关键帧", "图片", "SHOT-EP001-001"],
    ["shots", "生成视频", "视频", "MOTION-EP001-001"],
    ["shots", "批量生成关键帧", "图片", "镜头："],
    ["shots", "批量生成视频", "视频", "镜头："],
    ["canvas", "生成关键帧", "图片", "SHOT-EP001-001"],
    ["canvas", "生成视频", "视频", "MOTION-EP001-001"]
  ] as const)("in %s, 「%s」 sends nothing without a service until 仍然继续", async (section, label, service, target) => {
    preflight = services([]);
    const { host, send, click, jobs } = view({ section });
    await click(label);
    const note = host.querySelector<HTMLElement>(".oh-drama-service-note")!;
    expect(note.textContent).toBe(`还没连接${service}生成服务去连接仍然继续`);
    expect(document.activeElement).toBe(note);
    expect(send).not.toHaveBeenCalled();
    expect(jobs()).toEqual([]);
    await click("仍然继续");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toContain(target);
    expect(send.mock.calls[0]?.[0]).toContain("先给我看参数和费用，我确认后再开始。");
    expect(host.querySelector(".oh-drama-service-note")).toBeNull();
    expect(jobs()).toMatchObject([{ status: "preparing" }]);
  });

  it("checks pictures and music on 设定 too", async () => {
    preflight = services(["video"]);
    const { host, send } = view({ section: "assets" });
    for (const [card, service] of [["素材 旧门", "图片"], ["配乐 铺底", "配乐"]] as const) {
      const button = [...host.querySelectorAll<HTMLElement>(`[aria-label="${card}"] button`)].find((item) => item.textContent === "生成素材")!;
      await act(async () => { button.click(); await new Promise((accept) => setTimeout(accept, 0)); });
      expect(host.querySelector(`[aria-label="${card}"] .oh-drama-service-note`)?.textContent).toContain(`还没连接${service}生成服务`);
    }
    // Only the button pressed last explains itself.
    expect(host.querySelectorAll(".oh-drama-service-note")).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();
  });

  it("does not order a picture whose generation starts while the services are read", async () => {
    let answer: (response: Response) => void = () => undefined;
    preflight = () => new Promise((accept) => { answer = accept; });
    const running: ProductionJob = { ...createPendingJob({ id: "JOB-1", targetId: "SHOT-EP001-001", kind: "image", prompt: "雨夜" }), status: "running" };
    const { host, send, click, runsAre } = view({ section: "shots", jobs: [running] });
    await click("生成关键帧");
    runsAre([{ jobId: "oh-story-media-1", label: "production_tool.py run . --job-id JOB-1", status: "running" }]);
    await act(async () => { answer(await services(["image"])()); await new Promise((accept) => setTimeout(accept, 0)); });
    expect(host.querySelector('[role="status"]')?.textContent).toContain("正在生成，请等它完成");
    expect(send).not.toHaveBeenCalled();
  });

  it("opens 制作详情 from 去连接 and sends nothing", async () => {
    preflight = services([]);
    const { host, send, click } = view({ section: "shots" });
    await click("生成关键帧");
    await click("去连接");
    expect(host.querySelector("#oh-story-production-details")).not.toBeNull();
    expect(document.activeElement?.getAttribute("aria-controls")).toBe("oh-story-production-details");
    expect(host.querySelector(".oh-drama-service-note")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["the service is connected", services(["image"])],
    ["the creator brought their own service file", services([], false)],
    ["the status cannot be read", () => Promise.reject(new Error("offline"))],
    ["the host answers with an error", () => Promise.resolve(new Response("", { status: 500 }))]
  ])("sends at once when %s", async (_case, answer) => {
    preflight = answer;
    const { host, send, click } = view({ section: "shots" });
    await click("生成关键帧");
    expect(send).toHaveBeenCalledOnce();
    expect(host.querySelector(".oh-drama-service-note")).toBeNull();
  });

  it("withdraws the request when the creator leaves the episode during the check", async () => {
    let answer: (response: Response) => void = () => undefined;
    const { send, click, unmount } = view({ section: "shots" });
    preflight = () => new Promise((accept) => { answer = accept; });
    await click("生成关键帧");
    unmount();
    answer(await services(["image"])());
    await new Promise((accept) => setTimeout(accept, 10));
    expect(send).not.toHaveBeenCalled();
  });
});

describe("one name for each job state", () => {
  const job: ProductionJob = { ...createPendingJob({ id: "job-1", targetId: "SHOT-EP001-001", kind: "image", prompt: "雨夜" }), status: "preparing" };
  const queue = [{ id: "row", preview: "准备生成\n任务 ID：job-1" }];

  it.each(["tasks", "canvas"] as const)("in %s, says 排队中 while the message waits and 正在准备参数 once it runs", (section) => {
    expect(view({ section, jobs: [job], queue }).host.textContent).toContain("排队中");
    const running = view({ section, jobs: [job] }).host.textContent;
    expect(running).toContain("正在准备参数");
    expect(running).not.toContain("等你确认");
    expect(view({ section, jobs: [{ ...job, status: "awaiting_confirmation" }] }).host.textContent).toContain("等你确认");
  });

  it("moves a job to 等你确认 when the Session log says its parameters were shown", () => {
    const jobsOf: Record<string, readonly ProductionJob[]> = { [episode]: [job, { ...job, id: "job-2" }] };
    const setProductionJobs = vi.fn((change: (current: typeof jobsOf) => typeof jobsOf) => change(jobsOf));
    const actions = { setProductionJobs, setProductionIntentSeq: vi.fn() } as unknown as Parameters<typeof useProductionIntents>[0]["actions"];
    function Probe() {
      useProductionIntents({
        productionIntents: [{ seq: 7, intent: { action: "preparation_ended", jobId: "job-1", outcome: "shown" } }],
        workspace: { cwd: "/w", files: [] } as never,
        workbenchModes: ["drama"],
        initialWorkbenchFor: { current: undefined },
        expandPath: () => undefined,
        useStore: ((select: (state: { productionIntentSeq: number }) => unknown) => select({ productionIntentSeq: 0 })) as never,
        actions
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    roots.push(root);
    act(() => { root.render(<Probe />); });
    expect(setProductionJobs.mock.results[0]?.value).toMatchObject({ [episode]: [{ status: "awaiting_confirmation" }, { status: "preparing" }] });
  });
});
