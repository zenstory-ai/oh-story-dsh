// @vitest-environment jsdom
import { act, useState, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DramaEpisodePane } from "../src/client/drama-episode-pane.js";
import { DramaProductionView } from "../src/client/drama-production-view.js";
import { parseEpisodeProduction, type DramaProductionSection } from "../src/client/drama-production.js";
import { useProductionIntents } from "../src/client/production-intents.js";
import type { MediaRun } from "../src/client/background-work.js";
import type { ProductionIntentEntry } from "../src/production-intent.js";
import { createPendingJob, type ProductionJob, type ProductionQueueEntry } from "../src/client/production-runtime.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => undefined;
});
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

function view(initial: { readonly section: DramaProductionSection; readonly jobs?: readonly ProductionJob[]; readonly queue?: readonly ProductionQueueEntry[]; readonly unsaved?: Readonly<Record<string, string>>; readonly props?: Partial<ComponentProps<typeof DramaProductionView>> }) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const send = vi.fn<(prompt: string) => Promise<void>>(() => Promise.resolve());
  const nothing = (): void => undefined;
  const resolved = (): Promise<void> => Promise.resolve();
  let jobs: readonly ProductionJob[] = initial.jobs ?? [];
  let setRuns: (runs: readonly MediaRun[]) => void = nothing;
  let setDrafts: (unsaved: Readonly<Record<string, string>>) => void = nothing;
  let setJobs: (change: (jobs: readonly ProductionJob[]) => readonly ProductionJob[]) => void = nothing;
  function Host() {
    const [section, setSection] = useState(initial.section);
    const [current, setCurrent] = useState(jobs);
    const [mediaRuns, setMediaRuns] = useState<readonly MediaRun[]>([]);
    const [unsaved, setUnsaved] = useState(initial.unsaved);
    jobs = current;
    setRuns = setMediaRuns;
    setDrafts = setUnsaved;
    setJobs = setCurrent;
    return <DramaProductionView
      sessionId="s1" production={production} sessionRunning={false} queue={initial.queue ?? []} section={section} selectedId={undefined}
      jobs={current} mediaRuns={mediaRuns} versions={[]} libraryVersions={[]} selections={{}} manualReferences={{}} sequence={[]} canvas={{}} viewport={undefined}
      onSectionChange={setSection} onSelect={nothing} onNavigate={nothing} onJobsChange={setCurrent} onSelectionsChange={nothing}
      onManualReferencesChange={nothing} onOpenMedia={nothing} onSequenceChange={nothing} onCanvasChange={nothing} onViewportChange={nothing}
      unsaved={unsaved} onDispatchPrompt={send} onCancelTurn={resolved} onRemoveQueued={resolved} onRefresh={nothing}
      {...initial.props}
    />;
  }
  act(() => { root.render(<Host />); });
  const button = (label: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  const click = async (label: string): Promise<void> => {
    await act(async () => { button(label)!.click(); await new Promise((accept) => setTimeout(accept, 0)); });
  };
  return { host, send, click, button, jobs: () => jobs, runsAre: (runs: readonly MediaRun[]) => { act(() => { setRuns(runs); }); },
    draftsAre: (unsaved: Readonly<Record<string, string>>) => { act(() => { setDrafts(unsaved); }); },
    jobsAre: (change: (jobs: readonly ProductionJob[]) => readonly ProductionJob[]) => { act(() => { setJobs(change); }); }, unmount: () => { act(() => { roots.splice(roots.indexOf(root), 1)[0]?.unmount(); }); } };
}

describe("checking the generation service before sending", () => {
  it.each([
    ["shots", "生成关键帧", "图片", "SHOT-EP001-001"],
    ["shots", "生成视频", "视频", "MOTION-EP001-001"],
    ["shots", "批量生成关键帧", "图片", "镜头："],
    ["shots", "批量生成视频", "视频", "镜头："],
    ["canvas", "生成关键帧", "图片", "SHOT-EP001-001"],
    ["canvas", "生成视频", "视频", "MOTION-EP001-001"]
  ] as const)("in %s, 「%s」 sends nothing without a service until 发给 AI 继续准备", async (section, label, service, target) => {
    preflight = services([]);
    const { host, send, click, jobs } = view({ section });
    await click(label);
    const note = host.querySelector<HTMLElement>(".oh-drama-service-note")!;
    expect(note.textContent).toBe(`还没连接${service}生成服务去连接发给 AI 继续准备`);
    expect(document.activeElement).toBe(note);
    expect(send).not.toHaveBeenCalled();
    expect(jobs()).toEqual([]);
    await click("发给 AI 继续准备");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toContain(target);
    expect(send.mock.calls[0]?.[0]).toContain("先给我看参数和费用，我确认后再开始。");
    // The Agent cannot see it, and would ask for a confirmation that leads nowhere.
    expect(send.mock.calls[0]?.[0]).toContain(`${service}生成服务还没连接：先说明这一点，连好之前不要请我确认生成。`);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(`还没连接${service}生成服务，这次只准备参数，不会生成。`);
    expect(host.querySelector(".oh-drama-service-note")).toBeNull();
    expect(jobs()).toMatchObject([{ status: "preparing" }]);
  });

  it("does not tell the Agent that a service is missing once it was connected meanwhile", async () => {
    preflight = services([]);
    const { host, send, click } = view({ section: "shots" });
    await click("生成关键帧");
    preflight = services(["image"]);
    await click("发给 AI 继续准备");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).not.toContain("还没连接");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("确认后才会开始生成");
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

  it.each([["shots", undefined], ["canvas", undefined], ["shots", "概况"]] as const)("in %s, Escape puts the note away and gives the focus back, also from another tab", async (section, elsewhere) => {
    preflight = services([]);
    const reached = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
    window.addEventListener("keydown", reached);
    const { host, send, button, click } = view({ section, props: { selectedId: "SHOT-EP001-001" } });
    const pressed = button("生成关键帧")!;
    pressed.focus();
    await click("生成关键帧");
    if (elsewhere !== undefined) {
      button(elsewhere)!.focus();
      await click(elsewhere);
    }
    // On its way to the top of another section it leaves the keyboard on the tabs.
    expect(host.querySelector(".oh-drama-service-note")).not.toBeNull();
    expect(document.activeElement).toBe(elsewhere === undefined ? host.querySelector(".oh-drama-service-note") : button(elsewhere));
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    window.removeEventListener("keydown", reached);
    // DSH stops the running reply on two Escapes that nobody took.
    expect(reached).toHaveReturnedWith(true);
    expect(host.querySelector(".oh-drama-service-note")).toBeNull();
    expect(document.activeElement).toBe(elsewhere === undefined ? pressed : button(elsewhere));
    expect(send).not.toHaveBeenCalled();
  });

  it.each([["the service", undefined], ["the documents to save", { [`${episode}/分镜.md`]: "x" }]] as const)("lets the arrow keys walk the tabs while it asks about %s", async (_case, unsaved) => {
    preflight = services([]);
    const { host, button, click } = view({ section: "shots", ...unsaved === undefined ? {} : { unsaved } });
    await click("生成关键帧");
    const waits = (): boolean => host.querySelector(".oh-drama-service-note, [role=alertdialog]") !== null;
    expect(host.querySelector(".oh-drama-service-note, [role=alertdialog]")!.contains(document.activeElement)).toBe(true);
    button("分镜")!.focus();
    for (const [key, label] of [["ArrowRight", "成片"], ["ArrowRight", "画布"], ["ArrowLeft", "成片"], ["ArrowLeft", "分镜"], ["ArrowLeft", "设定"]] as const) {
      act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
      expect(document.activeElement).toBe(button(label));
      expect(button(label)!.getAttribute("aria-selected")).toBe("true");
      expect(waits()).toBe(true);
    }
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

describe("the two questions before an order", () => {
  const earlier: ProductionJob = { ...createPendingJob({ id: "JOB-1", targetId: "SHOT-EP001-001", kind: "image", prompt: "雨夜" }), status: "dispatched_unknown" };
  const lost = (id: string): MediaRun => ({ jobId: `oh-story-media-${id}`, label: `production_tool.py run . --job-id ${id}`, status: "lost" });
  const repeatQuestion = (host: HTMLElement) => host.querySelector('[role="alertdialog"] > span')?.textContent;
  const serviceQuestion = (host: HTMLElement) => host.querySelector(".oh-drama-service-note > span")?.textContent;

  it.each([["shots", "生成关键帧"], ["shots", "批量生成关键帧"], ["canvas", "生成关键帧"]] as const)("in %s, 「%s」 asks both, one after the other, and sends only after two answers", async (section, label) => {
    preflight = services([]);
    const { host, send, click, runsAre } = view({ section, jobs: [earlier] });
    runsAre([lost("JOB-1")]);
    await click(label);
    expect(repeatQuestion(host)).toContain("现在重新生成，可能会重复扣费");
    expect(serviceQuestion(host)).toBeUndefined();
    await click("仍要重新生成");
    expect(repeatQuestion(host)).toBeUndefined();
    expect(serviceQuestion(host)).toBe("还没连接图片生成服务");
    expect(send).not.toHaveBeenCalled();
    await click("发给 AI 继续准备");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toMatch(/先核对以前的任务。[^]*- JOB-1（没有结束记录[^]*准备生成：第 1 集/u);
    expect(repeatQuestion(host)).toBeUndefined();
    expect(serviceQuestion(host)).toBeUndefined();
  });

  it("does not take 发给 AI 继续准备 for an answer about a run lost sight of meanwhile, nor ask about the service again", async () => {
    preflight = services([]);
    const { host, send, click, runsAre } = view({ section: "shots", jobs: [earlier] });
    await click("生成关键帧");
    runsAre([lost("JOB-1")]);
    await click("发给 AI 继续准备");
    expect(send).not.toHaveBeenCalled();
    expect(repeatQuestion(host)).toBeDefined();
    await click("仍要重新生成");
    expect(serviceQuestion(host)).toBeUndefined();
    expect(send).toHaveBeenCalledOnce();
  });

  it.each(["生成关键帧", "批量生成关键帧"])("for 「%s」, asks again when another earlier job turns up while the services are read", async (label) => {
    let answer: (response: Response) => void = () => undefined;
    const { host, send, click, runsAre } = view({ section: "shots", jobs: [earlier, { ...earlier, id: "JOB-2" }] });
    preflight = () => new Promise((accept) => { answer = accept; });
    const connected = async () => { await act(async () => { answer(await services(["image"])()); await new Promise((accept) => setTimeout(accept, 0)); }); };
    runsAre([lost("JOB-1")]);
    await click(label);
    await click("仍要重新生成");
    runsAre([lost("JOB-1"), lost("JOB-2")]);
    await connected();
    expect(send).not.toHaveBeenCalled();
    expect(repeatQuestion(host)).toBeDefined();
    await click("仍要重新生成");
    await connected();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toMatch(/- JOB-1（[^]*- JOB-2（/u);
  });

  it("lets a run that is live by now refuse a batch both questions of which were answered", async () => {
    preflight = services([]);
    const { host, send, click, runsAre } = view({ section: "shots", jobs: [earlier] });
    runsAre([lost("JOB-1")]);
    await click("批量生成关键帧");
    await click("仍要重新生成");
    runsAre([{ ...lost("JOB-1"), status: "running" }]);
    await click("发给 AI 继续准备");
    expect(send).not.toHaveBeenCalled();
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/这一批都没有重新提交.*正在生成，请等它完成；要重新生成，先到「生成任务」里停止它/u);
  });

  it("drops an open question, and what was answered before it, when something else is ordered", async () => {
    preflight = services(["image"]);
    const { host, send, click, runsAre } = view({ section: "shots", jobs: [earlier] });
    runsAre([lost("JOB-1")]);
    await click("生成关键帧");
    expect(repeatQuestion(host)).toBeDefined();
    await click("生成视频");
    expect(repeatQuestion(host)).toBeUndefined();
    expect(serviceQuestion(host)).toBe("还没连接视频生成服务");
    await click("生成关键帧");
    expect(serviceQuestion(host)).toBeUndefined();
    expect(repeatQuestion(host)).toBeDefined();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("an order read from a document with unsaved changes", () => {
  const board = parseEpisodeProduction({
    [`${episode}/分镜.md`]: ["门外停步", "推门"].map((title, index) => `## SHOT-EP001-00${String(index + 1)} · ${title}\n- 时长：4s\n\n### 冻结关键帧提示词\n> 雨夜`).join("\n\n"),
    [`${episode}/视觉设定.md`]: "## 人物 · 江辰\n- ID：VISUAL-CHAR-JIANGCHEN\n- 外观特征：旧疤",
    [`${episode}/图片提示词.md`]: "## IMG-EP001-DOOR · 旧门\n### 可复制提示词\n> door",
    [`${episode}/视频提示词.md`]: "## MOTION-EP001-001 · 停步\n- 分镜：SHOT-EP001-001\n### 可复制提示词\n> 收手\n\n## MUSIC-EP001-01 · 铺底\n### 可复制提示词\n> low"
  }, episode);
  const versions = board.shots.map(({ id }) => ({ id: `v-${id}`, targetId: id, kind: "video" as const, url: "/v", path: `${episode}/制作成果/${id}/${id}.mp4` }));
  const sequence = versions.map((version) => ({ shotId: version.targetId, versionId: version.id }));
  const path = (name: string): string => `${episode}/${name}.md`;
  const question = (host: HTMLElement) => host.querySelector('[role="alertdialog"] > span')?.textContent;
  /** A save that works; the drafts are still there afterwards, as the buffers follow a moment later. */
  const saves = () => vi.fn((saved: string) => Promise.resolve<string | undefined>(`draft of ${saved}`));
  const drafts = (...names: readonly string[]) => Object.fromEntries(names.map((name) => [path(name), `draft of ${path(name)}`]));

  it.each([
    ["shots", "生成关键帧", ["分镜"], "对象：SHOT-EP001-001"],
    ["shots", "生成关键帧", ["图片提示词"], "对象：SHOT-EP001-001"],
    ["shots", "生成视频", ["视频提示词"], "对象：MOTION-EP001-001"],
    ["shots", "生成视频", ["视觉设定", "分镜"], "对象：MOTION-EP001-001"],
    ["shots", "批量生成关键帧", ["分镜"], "2 个镜头的关键帧"],
    ["shots", "批量生成视频", ["视频提示词"], "1 个视频"],
    ["canvas", "生成关键帧", ["分镜"], "对象：SHOT-EP001-001"],
    ["canvas", "生成视频", ["视频提示词"], "对象：MOTION-EP001-001"],
    ["canvas", "生成素材", ["图片提示词"], "对象：IMG-EP001-DOOR"],
    ["canvas", "去写图片提示词", ["视觉设定"], "对象：VISUAL-CHAR-JIANGCHEN"],
    ["assets", "生成素材", ["视觉设定"], "对象：IMG-EP001-DOOR"],
    ["assets", "去写图片提示词", ["图片提示词"], "对象：VISUAL-CHAR-JIANGCHEN"],
    ["assets", "配乐", ["视频提示词"], "对象：MUSIC-EP001-01"],
    ["sequence", "合成成片", ["剧本", "剪辑单"], "/short-drama-edit"]
  ] as const)("in %s, 「%s」 sends nothing until %s is saved", async (section, label, names, sent) => {
    preflight = services(["image", "video", "music"]);
    const onSaveDocument = saves();
    const { host, send, button, click, jobs } = view({ section, unsaved: drafts(...names), props: { production: board, onSaveDocument, ...section === "sequence" && { versions, sequence } } });
    const press = async () => {
      if (label !== "配乐") { await click(label); return; }
      const music = [...host.querySelectorAll<HTMLElement>('[aria-label="配乐 铺底"] button')].find((item) => item.textContent === "生成素材")!;
      await act(async () => { music.click(); await new Promise((accept) => setTimeout(accept, 0)); });
    };
    await press();
    expect(question(host)).toBe(`${names.map((name) => `「${name}」`).join("、")}还有没保存的改动，AI 只会用保存过的内容。要先保存再继续吗？`);
    expect(document.activeElement).toBe(button("取消"));
    expect(button("保存并继续")!.className).not.toContain("danger");
    await click("取消");
    expect(question(host)).toBeUndefined();
    expect(onSaveDocument).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(jobs()).toEqual([]);

    await press();
    await click("保存并继续");
    expect(onSaveDocument.mock.calls).toEqual(names.map((name) => [path(name)]));
    expect(question(host)).toBeUndefined();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toContain(sent);
  });

  it("asks nothing about a document the order is not read from", async () => {
    preflight = services(["image", "video", "music"]);
    const { host, send } = view({ section: "assets", unsaved: drafts("分镜", "剧本", "视觉设定", "图片提示词", "剪辑单"), props: { production: board } });
    const music = [...host.querySelectorAll<HTMLElement>('[aria-label="配乐 铺底"] button')].find((item) => item.textContent === "生成素材")!;
    await act(async () => { music.click(); await new Promise((accept) => setTimeout(accept, 0)); });
    expect(question(host)).toBeUndefined();
    expect(send).toHaveBeenCalledOnce();
  });

  it("sends nothing when one of the documents cannot be saved, and says so", async () => {
    preflight = services(["video"]);
    const onSaveDocument = vi.fn((saved: string) => Promise.resolve(saved === path("分镜") ? undefined : `draft of ${saved}`));
    const { host, send, button, click, jobs } = view({ section: "shots", unsaved: drafts("视觉设定", "分镜", "视频提示词"), props: { production: board, onSaveDocument } });
    await click("生成视频");
    await click("保存并继续");
    expect(onSaveDocument).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
    expect(jobs()).toEqual([]);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("「分镜」没保存成功，所以这次没有提交。你的改动还在，请到「文稿」里处理后再试。");
    expect(button("生成视频")?.disabled).toBe(false);
  });

  it("asks this, the repeated charge and the missing service each on its own", async () => {
    preflight = services([]);
    const earlier: ProductionJob = { ...createPendingJob({ id: "JOB-1", targetId: "SHOT-EP001-001", kind: "image", prompt: "雨夜" }), status: "dispatched_unknown" };
    const { host, send, click, runsAre } = view({ section: "shots", jobs: [earlier], unsaved: drafts("分镜"), props: { onSaveDocument: saves() } });
    runsAre([{ jobId: "oh-story-media-1", label: "production_tool.py run . --job-id JOB-1", status: "lost" }]);
    await click("生成关键帧");
    expect(question(host)).toContain("可能会重复扣费");
    await click("仍要重新生成");
    expect(question(host)).toContain("还有没保存的改动");
    await click("保存并继续");
    expect(question(host)).toBeUndefined();
    expect(host.querySelector(".oh-drama-service-note > span")?.textContent).toBe("还没连接图片生成服务");
    expect(send).not.toHaveBeenCalled();
    await click("发给 AI 继续准备");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toContain("- JOB-1（没有结束记录");
  });

  it("asks again about text changed after it was saved, also while the services are read", async () => {
    const answer = heldServices(["image"]);
    const { host, send, click, draftsAre } = view({ section: "shots", unsaved: drafts("分镜"), props: { onSaveDocument: saves() } });
    await click("生成关键帧");
    await click("保存并继续");
    draftsAre({ [path("分镜")]: "changed once more" });
    await answer();
    expect(send).not.toHaveBeenCalled();
    expect(question(host)).toContain("「分镜」还有没保存的改动");
    draftsAre({});
    await click("生成关键帧");
    await answer();
    expect(question(host)).toBeUndefined();
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([["shots", "生成关键帧"], ["sequence", "合成成片"]] as const)("in %s, 「%s」 sends nothing when the creator leaves the episode during the save", async (section, label) => {
    preflight = services(["image"]);
    let done: (text: string) => void = () => undefined;
    const { send, click, unmount } = view({ section, unsaved: drafts("分镜"), props: { production: board, versions, sequence, onSaveDocument: () => new Promise((accept) => { done = accept; }) } });
    await click(label);
    await click("保存并继续");
    unmount();
    done(`draft of ${path("分镜")}`);
    await new Promise((accept) => setTimeout(accept, 10));
    expect(send).not.toHaveBeenCalled();
  });
});

/** Holds every status request until `answer`. */
function heldServices(connected: readonly string[]) {
  const waiting: Array<(response: Response) => void> = [];
  preflight = () => new Promise((accept) => { waiting.push(accept); });
  return async (): Promise<void> => {
    await act(async () => {
      for (const accept of waiting.splice(0)) accept(await services(connected)());
      await new Promise((accept) => setTimeout(accept, 0));
    });
  };
}

describe("an order whose button is on another tab by now", () => {
  const earlier: ProductionJob = { ...createPendingJob({ id: "JOB-1", targetId: "SHOT-EP001-001", kind: "image", prompt: "雨夜" }), status: "dispatched_unknown" };
  const lost: MediaRun = { jobId: "oh-story-media-1", label: "production_tool.py run . --job-id JOB-1", status: "lost" };
  const note = (host: HTMLElement) => host.querySelector(".oh-drama-service-note > span")?.textContent;

  it.each([
    ["shots", "生成关键帧", "生成任务", "「门外停步」"],
    ["shots", "批量生成关键帧", "画布", "这一批镜头"],
    ["canvas", "生成关键帧", "分镜", "「门外停步」"]
  ] as const)("in %s, 「%s」 confirmed on 「%s」 still asks about the missing service, and is sent after that", async (section, label, elsewhere, subject) => {
    preflight = services([]);
    const { host, send, click, runsAre } = view({ section, jobs: [earlier] });
    runsAre([lost]);
    await click(label);
    await click(elsewhere);
    await click("仍要重新生成");
    expect(send).not.toHaveBeenCalled();
    expect(note(host)).toBe(`${subject}还没发出：还没连接图片生成服务`);
    expect(host.querySelectorAll(".oh-drama-service-note")).toHaveLength(1);
    await click("发给 AI 继续准备");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toMatch(/- JOB-1（没有结束记录/u);
    expect(note(host)).toBeUndefined();
  });

  it.each([
    ["the missing service", [], "还没连接图片生成服务"],
    ["a repeated charge", [lost], "可能会重复扣费"]
  ] as const)("scrolls the question about %s into view after the selected card", async (_case, runs, text) => {
    preflight = services([]);
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) { scrolled.push(this); });
    const { click, runsAre } = view({ section: "canvas", jobs: [earlier], props: { selectedId: "SHOT-EP001-001" } });
    runsAre(runs);
    await click("生成关键帧");
    scrolled.length = 0;
    await click("分镜");
    expect(scrolled.map((element) => element.className).at(0)).toContain("oh-story-shot-card");
    expect(scrolled.at(-1)?.textContent).toContain(text);
  });

  it("says that nothing was sent when the tab changed while the services were read, and stands beside the button again there", async () => {
    const answer = heldServices([]);
    const { host, send, click, button } = view({ section: "assets" });
    const music = [...host.querySelectorAll<HTMLElement>('[aria-label="配乐 铺底"] button')].find((item) => item.textContent === "生成素材")!;
    act(() => { music.click(); });
    await click("概况");
    await answer();
    expect(note(host)).toBe("配乐「铺底」还没发出：还没连接配乐生成服务");
    await click("设定");
    expect(host.querySelector('[aria-label="配乐 铺底"] .oh-drama-service-note > span')?.textContent).toBe("还没连接配乐生成服务");
    expect(button("取消")).toBeUndefined();
    await click("概况");
    await click("取消");
    expect(note(host)).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("pressing twice", () => {
  const two = parseEpisodeProduction({
    [`${episode}/分镜.md`]: ["门外停步", "推门"].map((title, index) => `## SHOT-EP001-00${String(index + 1)} · ${title}\n- 时长：4s\n\n### 冻结关键帧提示词\n> 雨夜`).join("\n\n"),
    [`${episode}/视觉设定.md`]: "## 人物 · 江辰\n- ID：VISUAL-CHAR-JIANGCHEN\n- 外观特征：旧疤",
    [`${episode}/图片提示词.md`]: "## IMG-EP001-DOOR · 旧门\n### 可复制提示词\n> door",
    [`${episode}/视频提示词.md`]: "## MOTION-EP001-001 · 停步\n- 分镜：SHOT-EP001-001\n### 可复制提示词\n> 收手\n\n## MUSIC-EP001-01 · 铺底\n### 可复制提示词\n> low"
  }, episode);
  const versions = two.shots.map(({ id }) => ({ id: `v-${id}`, targetId: id, kind: "video" as const, url: "/v", path: `${episode}/制作成果/${id}/${id}.mp4` }));
  const sequence = versions.map((version) => ({ shotId: version.targetId, versionId: version.id }));
  const shots = (send: { readonly mock: { readonly calls: readonly (readonly string[])[] } }) => send.mock.calls.map(([prompt]) => (prompt!.split("\n镜头：\n")[1] ?? prompt!).match(/SHOT-EP001-\d+/gu)?.filter((id, index, all) => all.indexOf(id) === index));
  const lost = (id: string): MediaRun => ({ jobId: `oh-story-media-${id}`, label: `production_tool.py run . --job-id ${id}`, status: "lost" });
  const settle = () => act(() => new Promise<void>((accept) => { setTimeout(accept, 0); }));

  it.each([
    ["canvas", "生成关键帧", "正在提交…"], ["canvas", "生成视频", "正在提交…"], ["canvas", "生成素材", "正在提交…"], ["canvas", "去写图片提示词", "正在提交…"],
    ["shots", "生成关键帧", "正在提交…"], ["shots", "批量生成关键帧", "正在提交…"], ["shots", "批量生成视频", "正在提交…"],
    ["assets", "生成素材", "正在提交…"], ["sequence", "合成成片", "合成成片"]
  ] as const)("in %s, 「%s」 sends one message and is locked meanwhile", async (section, label, locked) => {
    for (const quick of [true, false]) {
      const answer = quick ? undefined : heldServices(["image", "video", "music"]);
      if (quick) preflight = services(["image", "video", "music"]);
      let sent = (): void => undefined;
      const onDispatchPrompt = vi.fn<(prompt: string) => Promise<void>>(() => new Promise((accept) => { sent = accept; }));
      const { host, button } = view({ section, props: { production: two, onDispatchPrompt, onSectionChange: () => undefined, ...section === "sequence" && { versions, sequence } } });
      const pressed = button(label)!;
      // Both clicks come before the button is drawn again.
      act(() => { pressed.click(); pressed.click(); });
      expect(pressed.disabled).toBe(true);
      expect(pressed.textContent).toBe(locked);
      await answer?.();
      await settle();
      act(() => { sent(); });
      await settle();
      // The message is out, but the second click of a double click may still come.
      act(() => { pressed.click(); });
      await answer?.();
      await settle();
      expect(onDispatchPrompt).toHaveBeenCalledOnce();
      expect(host.contains(pressed)).toBe(true);
    }
  });

  it("frees the button once a moment has passed", async () => {
    preflight = services(["image"]);
    const { click, button, send } = view({ section: "canvas" });
    await click("生成关键帧");
    expect(send).toHaveBeenCalledOnce();
    expect(button("生成关键帧")).toBeUndefined();
    await act(() => new Promise<void>((accept) => { setTimeout(accept, 1_100); }));
    expect(button("生成关键帧")?.disabled).toBe(false);
  });

  it("orders a shot once when its own button and the batch are pressed together, in either order", async () => {
    for (const first of ["生成关键帧", "批量生成关键帧"]) {
      const answer = heldServices(["image"]);
      const { host, send, button } = view({ section: "shots", props: { production: two } });
      const [own, batch] = [button("生成关键帧")!, button("批量生成关键帧")!];
      act(() => { (first === "生成关键帧" ? own : batch).click(); (first === "生成关键帧" ? batch : own).click(); });
      expect(own.disabled && batch.disabled).toBe(true);
      await answer();
      expect(shots(send)).toEqual(first === "生成关键帧" ? [["SHOT-EP001-001"], ["SHOT-EP001-002"]] : [["SHOT-EP001-001", "SHOT-EP001-002"]]);
      if (first === "生成关键帧") expect(host.querySelector('[role="status"]')?.textContent).toMatch(/^已跳过 1 个刚点过或可能还在生成的镜头，避免重复扣费/u);
    }
  });

  it.each([
    ["preparing", [["SHOT-EP001-001"], ["SHOT-EP001-002"]]],
    ["succeeded", [["SHOT-EP001-001"], ["SHOT-EP001-002"]]],
    ["dispatched_unknown", [["SHOT-EP001-001"], ["SHOT-EP001-002"]]],
    ["canceled", [["SHOT-EP001-001"], ["SHOT-EP001-001", "SHOT-EP001-002"]]],
    ["failed", [["SHOT-EP001-001"], ["SHOT-EP001-001", "SHOT-EP001-002"]]]
  ] as const)("leaves a shot out of a batch also when it was sent while the creator was being asked about the batch, unless that order was called off (%s)", async (status, sent) => {
    const answer = heldServices(["image"]);
    const earlier: ProductionJob = { ...createPendingJob({ id: "JOB-2", targetId: "SHOT-EP001-002", kind: "image", prompt: "雨夜" }), status: "dispatched_unknown" };
    const { send, click, runsAre, jobsAre } = view({ section: "shots", jobs: [earlier], props: { production: two } });
    runsAre([lost("JOB-2")]);
    await click("生成关键帧");
    await click("批量生成关键帧");
    await answer();
    await act(() => new Promise<void>((accept) => { setTimeout(accept, 1_100); }));
    jobsAre((jobs) => jobs.map((job) => job.targetId === "SHOT-EP001-001" ? { ...job, status } : job));
    await click("仍要重新生成");
    await answer();
    expect(shots(send)).toEqual(sent);
  });

  it("takes a shot back into the batch when its own order did not go out", async () => {
    const answer = heldServices([]);
    // An order that was over before says nothing about this one.
    const before: ProductionJob = { ...createPendingJob({ id: "JOB-0", targetId: "SHOT-EP001-001", orderedIds: ["SHOT-EP001-001"], kind: "image", prompt: "雨夜" }), status: "succeeded" };
    const { host, send, click } = view({ section: "shots", jobs: [before], props: { production: two } });
    await click("生成关键帧");
    await click("批量生成关键帧");
    await answer();
    expect(host.querySelectorAll(".oh-drama-service-note")).toHaveLength(1);
    await click("发给 AI 继续准备");
    await answer();
    expect(shots(send)).toEqual([["SHOT-EP001-001", "SHOT-EP001-002"]]);
  });

  it("says so when every shot of a batch is being ordered already", async () => {
    const answer = heldServices(["image"]);
    const { host, send, click } = view({ section: "shots" });
    await click("生成关键帧");
    await click("批量生成关键帧");
    expect(host.querySelector('[role="status"]')?.textContent).toBe("这一批都没有重新提交。这些镜头刚点过生成。");
    await answer();
    expect(send).toHaveBeenCalledOnce();
  });
});

describe("one episode's jobs and the runs of another", () => {
  it("does not take the run of another episode's job for an unnamed one here", () => {
    const running: ProductionJob = { ...createPendingJob({ id: "JOB-1", targetId: "SHOT-EP001-001", kind: "image", prompt: "雨夜" }), status: "dispatched_unknown", error: "x" };
    const memory = { productionSection: "tasks", productionSelectedIds: {}, productionJobs: { [episode]: [running], "剧集/EP002": [{ ...running, id: "JOB-2" }] }, productionSelections: {}, productionReferences: {}, productionSequence: {}, productionCanvas: {}, productionViewport: {} };
    const setProductionJobs = vi.fn();
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    roots.push(root);
    const nothing = () => undefined;
    const show = (label: string) => { act(() => {
      root.render(<DramaEpisodePane
        sessionId="s1" production={production} buffers={{}} sessionRunning={false} queue={[]} mediaRuns={[{ jobId: "m", label, status: "running" }]}
        episode={{ dramaEpisodes: [episode], episodeDirectory: episode, productionAvailable: true, episodeReadPaths: [], episodeDocuments: {}, episodeProduction: production, pendingDocuments: [], episodeLoadFailure: undefined, cutListError: undefined, productionLibrary: [], productionVersions: [] }}
        useStore={((select: (state: typeof memory) => unknown) => select(memory)) as never} actions={{ setProductionJobs, setProductionSection: nothing, setProductionSequence: nothing } as never}
        onStopMediaRun={() => Promise.resolve(true)} onNavigate={nothing} onOpenMedia={nothing} onContinueInChat={nothing} onDispatchPrompt={() => Promise.resolve()} onCancelTurn={() => Promise.resolve()} onRemoveQueued={() => Promise.resolve()} onRefresh={nothing}
      />);
    }); };
    show("production_tool.py run . --job-id JOB-2");
    const after = () => setProductionJobs.mock.calls.map(([change]) => (change as (jobs: typeof memory.productionJobs) => typeof memory.productionJobs)(memory.productionJobs)[episode]?.[0]?.status);
    expect(after()).not.toContain("running");
    show("production_tool.py run . --job-id mine");
    expect(after()).toContain("running");
  });
});

describe("one name for each job state", () => {
  const job: ProductionJob = { ...createPendingJob({ id: "job-1", targetId: "SHOT-EP001-001", kind: "image", prompt: "雨夜" }), status: "preparing" };
  const queue = [{ id: "row", preview: "准备生成\n任务 ID：job-1" }];

  it.each(["tasks", "canvas"] as const)("in %s, says 排队中 while the message waits and 正在准备参数 once it runs", (section) => {
    expect(view({ section, jobs: [job], queue }).host.textContent).toContain("排队中");
    const running = view({ section, jobs: [job] }).host.textContent;
    expect(running).toContain("正在准备参数");
    expect(running).not.toContain("等你回复");
    expect(view({ section, jobs: [{ ...job, status: "awaiting_confirmation" }] }).host.textContent).toContain("等你回复");
  });

  /** What the drama jobs become when the workbench applies these intents. */
  function applied(jobsOf: Readonly<Record<string, readonly ProductionJob[]>>, productionIntents: readonly ProductionIntentEntry[]) {
    let current = jobsOf;
    const actions = {
      setProductionJobs: (change: (jobs: typeof jobsOf) => typeof jobsOf) => { current = change(current); },
      setProductionIntentSeq: vi.fn()
    } as unknown as Parameters<typeof useProductionIntents>[0]["actions"];
    const none = { current: undefined };
    const workspace = { cwd: "/w", files: [] } as never;
    const modes = ["drama"] as const;
    const useStore = ((select: (state: { productionIntentSeq: number }) => unknown) => select({ productionIntentSeq: 0 })) as never;
    function Probe() {
      useProductionIntents({ productionIntents, followedSeq: -1, workspace, workbenchModes: modes, initialWorkbenchFor: none, expandPath: () => undefined, useStore, actions });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    roots.push(root);
    act(() => { root.render(<Probe />); });
    return current;
  }

  it("moves a job to 等你回复 when the Session log says that the turn preparing it is over", () => {
    expect(applied({ [episode]: [job, { ...job, id: "job-2" }] }, [{ seq: 7, intent: { action: "preparation_ended", jobId: "job-1", outcome: "shown" } }]))
      .toMatchObject({ [episode]: [{ status: "awaiting_confirmation" }, { status: "preparing" }] });
  });

  it("keeps what is in a batch when the Agent registers it, and marks a job from before a fork", () => {
    const batch = { ...job, targetId: "BATCH-KEYFRAMES", orderedIds: ["SHOT-EP001-001"] };
    const track = (jobId: string) => ({ action: "track_job", episode, jobId, targetId: "EP001-keyframes", jobKind: "image" } as const);
    expect(applied({ [episode]: [batch] }, [{ seq: 7, intent: track("job-1") }, { seq: 8, intent: track("job-0"), inherited: true }])).toMatchObject({
      [episode]: [{ id: "job-1", status: "running", targetId: "BATCH-KEYFRAMES" }, { id: "job-0", status: "running", inherited: true, uncounted: true }]
    });
  });
});

describe("where an order asks and answers", () => {
  const drafts: Readonly<Record<string, string>> = { [`${episode}/分镜.md`]: "改过", [`${episode}/视觉设定.md`]: "改过", [`${episode}/图片提示词.md`]: "改过", [`${episode}/视频提示词.md`]: "改过" };
  const shotCards = (host: HTMLElement) => [...host.querySelectorAll(".oh-story-shot-card")];
  const both = parseEpisodeProduction({
    [`${episode}/分镜.md`]: ["001", "002"].map((id) => `## SHOT-EP001-${id} · 镜头\n- 时长：4s\n\n### 冻结关键帧提示词\n> 雨夜`).join("\n\n"),
    [`${episode}/视频提示词.md`]: "## GROUP-EP001-01 · 一组\n- 分镜：SHOT-EP001-001、SHOT-EP001-002\n### 可复制提示词\n> 走"
  }, episode);

  it.each([
    ["shots", "生成关键帧", ".oh-story-shot-card"],
    ["shots", "批量生成关键帧", ".oh-story-production-actions"],
    ["assets", "生成素材", ".oh-story-asset-card"],
    // Its cards are moved and clipped, so its questions stand above it.
    ["canvas", "生成关键帧", ".oh-story-production"]
  ] as const)("in %s, asks to save beside 「%s」 and shows the next note there too", async (section, label, place) => {
    preflight = services([]);
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    const { host, click } = view({ section, unsaved: drafts, props: { onSaveDocument: (path) => Promise.resolve(drafts[path]) } });
    await click(label);
    const asked = host.querySelector('[role="alertdialog"]')!;
    expect(host.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
    expect(asked.parentElement?.matches(place)).toBe(true);
    expect(scrolled.mock.contexts.at(-1)).toBe(asked);
    await click("保存并继续");
    const note = host.querySelector(".oh-drama-service-note")!;
    if (section === "canvas") expect(note.closest(".oh-story-canvas-node")).not.toBeNull();
    else {
      expect(note.parentElement?.matches(place)).toBe(true);
      expect(scrolled.mock.contexts.at(-1)).toBe(note);
    }
    scrolled.mockRestore();
  });

  it("asks once, on the pressed card, when several shots share the video", async () => {
    preflight = services([]);
    const { host, send } = view({ section: "shots", unsaved: drafts, props: { production: both, onSaveDocument: (path) => Promise.resolve(drafts[path]) } });
    const press = async (label: string): Promise<void> => {
      const found = [...shotCards(host)[1]!.querySelectorAll("button")].find((item) => item.textContent === label)!;
      await act(async () => { found.click(); await new Promise((accept) => setTimeout(accept, 0)); });
    };
    await press("生成视频");
    expect(shotCards(host).map((card) => card.querySelectorAll('[role="alertdialog"]').length)).toEqual([0, 1]);
    await press("保存并继续");
    expect(shotCards(host).map((card) => card.querySelectorAll(".oh-drama-service-note").length)).toEqual([0, 1]);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("a job that waits for the creator's reply", () => {
  const waits: ProductionJob = { ...createPendingJob({ id: "JOB-1", targetId: "SHOT-EP001-001", orderedIds: ["SHOT-EP001-001"], kind: "image", prompt: "雨夜" }), status: "awaiting_confirmation" };

  const notice = (host: HTMLElement): string => host.querySelector('[role="status"]')?.textContent ?? "";

  it("can be taken back on its card, without a promise about what the Agent does next", async () => {
    const onOpenChat = vi.fn();
    const onCancelTurn = vi.fn(() => Promise.resolve());
    const { host, button, click, jobs, send } = view({ section: "tasks", jobs: [waits], props: { onOpenChat, onCancelTurn } });
    await click("去对话回复");
    expect(onOpenChat).toHaveBeenCalledOnce();
    button("取消")!.focus();
    await click("取消");
    expect(jobs()).toMatchObject([{ id: "JOB-1", status: "canceled" }]);
    expect(host.querySelector(".oh-story-tasks-badge")).toBeNull();
    expect(button("去对话回复")).toBeUndefined();
    expect(notice(host)).toContain("已撤下「门外停步」。不要再回复确认，否则 AI 仍会开始生成。");
    expect(notice(host)).not.toContain("扣费");
    expect(onCancelTurn).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    // Tab goes on from the card, not from the top of the page.
    expect(document.activeElement).toBe(host.querySelector('[data-job-id="JOB-1"]'));
  });

  it("stops the reply while there is one, which may act on a confirmation already", async () => {
    const onCancelTurn = vi.fn(() => Promise.resolve());
    const { host, button, click, jobs } = view({ section: "tasks", jobs: [waits], props: { sessionRunning: true, onCancelTurn } });
    expect(button("取消")).toBeUndefined();
    expect(button("停止当前生成")).toBeUndefined();
    await click("停止回复并取消");
    expect(onCancelTurn).toHaveBeenCalledOnce();
    expect(jobs()).toMatchObject([{ id: "JOB-1", status: "canceled" }]);
    expect(notice(host)).toContain("并请求停止当前回复。停止前已经开始的生成可能仍会计费");
  });

  it("keeps waiting when the reply could not be stopped", async () => {
    const { host, click, jobs } = view({ section: "tasks", jobs: [waits], props: { sessionRunning: true, onCancelTurn: () => Promise.reject(new Error("连接断开")) } });
    await click("停止回复并取消");
    expect(jobs()).toMatchObject([{ id: "JOB-1", status: "awaiting_confirmation" }]);
    expect(notice(host)).toContain("连接断开");
  });

  it("does not call a job canceled that was started before the reply stopped", async () => {
    let stopped: () => void = () => undefined;
    const { click, jobs, jobsAre } = view({ section: "tasks", jobs: [waits], props: { sessionRunning: true, onCancelTurn: () => new Promise((resolve) => { stopped = resolve; }) } });
    await click("停止回复并取消");
    jobsAre((current) => current.map((job) => ({ ...job, status: "running" })));
    await act(async () => { stopped(); await Promise.resolve(); });
    expect(jobs()).toMatchObject([{ id: "JOB-1", status: "running" }]);
  });

  it("points at a confirmation that may still be in the queue", async () => {
    const { host, click } = view({ section: "tasks", jobs: [waits], queue: [{ id: "Q-1", preview: "确认，开始吧" }] });
    await click("取消");
    expect(notice(host)).toContain("对话里还有排队的消息，如果其中有对它的确认，请先移除。");
  });

  it("comes back when a run names it after all, so that its shot is not ordered twice", async () => {
    preflight = services(["image"]);
    const { click, jobs, runsAre, send } = view({ section: "tasks", jobs: [waits] });
    await click("取消");
    runsAre([{ jobId: "oh-story-media-1", label: "production_tool.py run . --job-id JOB-1", status: "running" }]);
    expect(jobs()).toMatchObject([{ id: "JOB-1", status: "running" }]);
    await click("分镜");
    await click("生成关键帧");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("finding the text behind a card", () => {
  const documents = {
    [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 雨夜停步\n- 时长：4s\n- 声音：雨声\n\n### 冻结关键帧提示词\n> 雨夜停步\n\n## SHOT-EP001-002 · 回头\n- 时长：4s",
    [`${episode}/图片提示词.md`]: "## IMG-EP001-DOOR · 旧门\n### 可复制提示词\n> 旧门",
    [`${episode}/视频提示词.md`]: "## GROUP-EP001-01 · 门外\n- 镜头：SHOT-EP001-001\n### 可复制提示词\n> 收手"
  };

  it.each([
    ["shots", "改关键帧提示词", "分镜.md", "> 雨夜停步"],
    ["shots", "改视频提示词", "视频提示词.md", "> 收手"],
    ["assets", "改图片提示词", "图片提示词.md", "> 旧门"]
  ] as const)("in %s, %s opens the document at the prompt", (section, label, file, line) => {
    const onNavigate = vi.fn();
    const { host } = view({ section, props: { production: parseEpisodeProduction(documents, episode), documents, onNavigate } });
    act(() => { host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click(); });
    const path = `${episode}/${file}` as keyof typeof documents;
    expect(onNavigate).toHaveBeenCalledOnce();
    expect(onNavigate.mock.calls[0]?.[0]).toMatchObject({ path, offset: documents[path]!.indexOf(line) + 2 });
  });

  it("offers no edit where there is no prompt or the Agent is writing it, and shows a shot's sound", () => {
    const shots = parseEpisodeProduction(documents, episode);
    const { host } = view({ section: "shots", props: { production: shots, documents, updatingPaths: [`${episode}/分镜.md`] } });
    const cards = [...host.querySelectorAll(".oh-story-shot-card")];
    expect(host.querySelectorAll('[aria-label="改关键帧提示词"]')).toHaveLength(0);
    expect(host.querySelectorAll('[aria-label="改视频提示词"]')).toHaveLength(1);
    expect([...cards[0]!.querySelectorAll("dt")].map((item) => item.textContent)).toEqual(["起", "终", "声"]);
    expect([...cards[1]!.querySelectorAll("dt")].map((item) => item.textContent)).toEqual(["起", "终"]);
  });

  it("opens the picture prompts from 概况 until every picture has one", () => {
    const missing = { ...documents, [`${episode}/视觉设定.md`]: "## 人物 · 江辰\n- 识别锚点：左眉尾旧疤" };
    const opened = (texts: Readonly<Record<string, string>>): unknown => {
      const onNavigate = vi.fn();
      const { host, unmount } = view({ section: "overview", props: { production: parseEpisodeProduction(texts, episode), documents: texts, onNavigate } });
      act(() => { host.querySelector<HTMLElement>('button[data-stage="prompts"], [data-stage="prompts"] button')!.click(); });
      unmount();
      return onNavigate.mock.calls[0]?.[0].path;
    };
    expect(opened(missing)).toBe(`${episode}/图片提示词.md`);
    expect(opened(documents)).toBe(`${episode}/视频提示词.md`);
  });

  it("goes from 概况 to 设定, where the picture prompts are started, while they have no document", () => {
    const written = Object.fromEntries(Object.entries({ ...documents, [`${episode}/视觉设定.md`]: "## 人物 · 江辰\n- 识别锚点：左眉尾旧疤" }).filter(([path]) => !path.endsWith("/图片提示词.md")));
    const onNavigate = vi.fn();
    const { host, button } = view({ section: "overview", props: { production: parseEpisodeProduction(written, episode), documents: written, onNavigate } });
    act(() => { host.querySelector<HTMLElement>('[data-stage="prompts"]')!.click(); });
    expect(onNavigate).not.toHaveBeenCalled();
    expect(button("去写图片提示词")).toBeDefined();
  });
});

describe("成片 before there are shots", () => {
  it("says so and leads to 分镜, without a button that cannot be pressed", async () => {
    const empty = parseEpisodeProduction({ [`${episode}/剧本.md`]: "## EP001-SC001 内 · 房间 · 夜\n她抬起头。" }, episode);
    const { host, click } = view({ section: "sequence", props: { production: empty } });
    expect(host.querySelector(".oh-story-create-empty h2")?.textContent).toBe("还没有镜头");
    expect([...host.querySelectorAll("button")].some((button) => button.textContent === "合成成片")).toBe(false);
    await click("去分镜");
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("分镜");
  });
});
