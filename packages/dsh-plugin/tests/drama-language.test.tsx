// @vitest-environment jsdom
import { act, useState, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DramaProductionView, ProductionStatus, sequenceIssueText } from "../src/client/drama-production-view.js";
import { episodeLabels, parseEpisodeProduction, type DramaProductionSection } from "../src/client/drama-production.js";
import { I18nContext, I18nStore } from "../src/client/i18n.js";
import { createPendingJob, queuedItemForJob, type ProductionJob, type ProductionMediaVersion } from "../src/client/production-runtime.js";
import { enI18n, localeService, renderInLanguage, zhI18n } from "./support/i18n.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => undefined;
});
const roots: Root[] = [];
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() { return undefined; } disconnect() { return undefined; } });
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({ ...preflight, adapterConfig: { path: "/x.json", generated: true, ok: true } }))));
});
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const episode = "剧集/EP001";
// The creator writes English here, so whatever Chinese a view shows is its own.
const documents = {
  [`${episode}/剧本.md`]: "## EP001-SC001 · Outside the door\nRain.\n\nAnna: Go in.\n\nBen: You first.\n\n## EP001-SC002 · Hallway\nDark.",
  [`${episode}/视觉设定.md`]: "## 人物 · Anna\n- ID：VISUAL-CHAR-ANNA\n\n## 场景 · Yard\n- ID：VISUAL-SCENE-YARD\n",
  [`${episode}/分镜.md`]: "## SHOT-EP001-001 · Stop\n- 来源：EP001-SC001\n- 时长：4s\n- 起始画面：door\n- 参考：IMG-EP001-DOOR\n\n### 冻结关键帧提示词\n> rain\n\n## SHOT-EP001-002 · Push\n- 来源：EP001-SC404\n",
  [`${episode}/图片提示词.md`]: "## IMG-EP001-DOOR · Old door\n### 可复制提示词\n> door",
  [`${episode}/视频提示词.md`]: "## MOTION-EP001-001 · Stop\n- 分镜：SHOT-EP001-001\n### 可复制提示词\n> hand\n\n## MUSIC-EP001-01 · Theme\n### 可复制提示词\n> low"
};
const production = parseEpisodeProduction(documents, episode);
const preflight: Extract<ComponentProps<typeof ProductionStatus>["initialPreflight"], object> = {
  writable: true,
  settings: {},
  python: { ok: false, minimum: "3.10" },
  adapterConfig: { path: "/x.json", generated: false, ok: false },
  adapters: (["image", "video", "music"] as const).map((modality) => ({
    name: modality, label: modality, modality, configured: modality === "video", requiredEnv: [], missing: modality === "image" ? ["KEY", "URL"] : [], hostOnly: modality === "video" ? ["KEY"] : []
  }))
};
const versions: readonly ProductionMediaVersion[] = [
  { id: "still", targetId: "SHOT-EP001-001", kind: "image", url: "/media/still", path: `${episode}/制作成果/SHOT-EP001-001/still.png` },
  { id: "take", targetId: "SHOT-EP001-001", kind: "video", url: "/media/take", path: `${episode}/制作成果/SHOT-EP001-001/take.mp4` },
  { id: "door", targetId: "IMG-EP001-DOOR", kind: "image", url: "/media/door", path: `${episode}/制作成果/IMG-EP001-DOOR/door.png` }
];
const job = (id: string, change: Partial<ProductionJob> = {}): ProductionJob =>
  ({ ...createPendingJob({ id, targetId: "SHOT-EP001-001", kind: "image", prompt: "rain" }), ...change });
const everyJob = [
  ...(["preparing", "awaiting_confirmation", "running", "dispatched_unknown", "failed", "canceled", "succeeded"] as const).map((status) => job(`JOB-${status}`, { status })),
  job("JOB-CUT", { targetId: episode, kind: "composition", prompt: "", outputPath: `${episode}/制作成果/成片/成片.mp4`, status: "running" }),
  job("JOB-B", { targetId: "BATCH-KEYFRAMES" })
];

const unread = ["剧本", "视觉设定", "图片提示词", "分镜", "视频提示词"].map((name) => `${episode}/${name}.md`);

type ViewProps = ComponentProps<typeof DramaProductionView>;
const nothing = (): void => undefined;
const resolved = (): Promise<void> => Promise.resolve();
const viewProps = (section: DramaProductionSection, change: Partial<ViewProps> = {}): ViewProps => ({
  sessionId: "s1", production, documents, sessionRunning: false, queue: [], section, selectedId: "SHOT-EP001-001", jobs: [], mediaRuns: [], versions, libraryVersions: versions,
  selections: {}, manualReferences: {}, sequence: [{ shotId: "SHOT-EP001-001", versionId: "take" }, { shotId: "SHOT-EP001-002" }], canvas: {}, viewport: undefined,
  onSectionChange: nothing, onSelect: nothing, onNavigate: nothing, onJobsChange: nothing, onSelectionsChange: nothing, onManualReferencesChange: nothing,
  onOpenMedia: nothing, onSequenceChange: nothing, onCanvasChange: nothing, onViewportChange: nothing, onContinueInChat: nothing, onOpenChat: nothing,
  onDispatchPrompt: resolved, onCancelTurn: resolved, onRemoveQueued: resolved, onStopMediaRun: () => Promise.resolve(true), onRefresh: nothing, ...change
});

/** The Chinese a view shows, apart from the names of files and folders and the ID line of the creator's own document. */
const chineseIn = (html: string): readonly string[] =>
  html.replace(/\p{Script=Han}+(?:\.(?:md|mp4)|\/)|ID：VISUAL/gu, "").match(/[\p{Script=Han}\u3001-\u303f\uff01-\uff60]+/gu) ?? [];

const views: ReadonlyArray<readonly [string, () => ReactNode, string]> = [
  ["概况", () => <DramaProductionView {...viewProps("overview")} />, "Episode progress"],
  ["概况 without media", () => <DramaProductionView {...viewProps("overview", { versions: [], libraryVersions: [] })} />, "No image<"],
  ["概况 of an empty episode", () => <DramaProductionView {...viewProps("overview", { production: parseEpisodeProduction({}, episode), documents: {}, versions: [], sequence: [] })} />, "come together here"],
  ["设定", () => <DramaProductionView {...viewProps("assets")} />, "Project media library"],
  ["分镜", () => <DramaProductionView {...viewProps("shots")} />, "Regenerate keyframe"],
  ["分镜 without media", () => <DramaProductionView {...viewProps("shots", { versions: [] })} />, "Not filled in"],
  ["成片", () => <DramaProductionView {...viewProps("sequence")} />, "1 shot still needs an image"],
  ["成片 with a finished cut", () => <DramaProductionView {...viewProps("sequence", {
    versions: [...versions, { id: "cut", targetId: episode, kind: "video", url: "/media/cut", path: `${episode}/制作成果/成片/成片.mp4` }]
  })} />, "Latest final cut"],
  ["成片 without shots", () => <DramaProductionView {...viewProps("sequence", { sequence: [] })} />, "No shots yet"],
  ["画布", () => <DramaProductionView {...viewProps("canvas")} />, "Characters and locations"],
  ["生成任务", () => <DramaProductionView {...viewProps("tasks", { jobs: everyJob, sessionRunning: true })} />, "Assemble in final cut order"],
  ["生成任务 without jobs", () => <DramaProductionView {...viewProps("tasks")} />, "No generation jobs in this session yet"],
  ["unread documents", () => <DramaProductionView {...viewProps("shots", { documentError: "x", cutListError: "x" })} />, "Some documents could not be read"],
  ...(["overview", "assets", "shots", "sequence", "canvas"] as const).flatMap((section) => [undefined, "x"].map((documentError): readonly [string, () => ReactNode, string] =>
    [`${section} ${documentError === undefined ? "while its documents are read" : "whose documents cannot be read"}`,
      () => <DramaProductionView {...viewProps(section, { production: parseEpisodeProduction({}, episode), documents: {}, versions: [], libraryVersions: [], sequence: [], unreadPaths: unread, documentError })} />,
      documentError === undefined ? "Reading…" : "Cannot be read right now"])),
  ...(["shots", "assets", "canvas"] as const).flatMap((section) => [{}, { [`${episode}/分镜.md`]: "x", [`${episode}/图片提示词.md`]: "x" }].map((texts): readonly [string, () => ReactNode, string] =>
    [`${section} ${Object.keys(texts).length === 0 ? "without its document" : "with an unreadable document"}`,
      () => <DramaProductionView {...viewProps(section, { production: parseEpisodeProduction(texts, episode), documents: texts, versions: [], libraryVersions: [] })} />,
      Object.keys(texts).length === 0 ? `This episode has no ${section === "assets" ? "image prompts" : "storyboard"} yet` : "nothing in it can be shown yet"])),
  ["制作详情 after a failed check", () => <ProductionStatus sessionId="s1" initialOpen diagnostics={[]} onNavigate={nothing} initialPreflight="failed" />, "Check failed"]
];

/** Shows `node` in a language that can change while it is open. */
function mount(node: ReactNode, language: "zh" | "en") {
  const { service, setLocale } = localeService(language);
  const store = new I18nStore();
  store.connect(service);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => { root.render(<I18nContext.Provider value={store}>{node}</I18nContext.Provider>); });
  return { host, speak: (next: "zh" | "en") => { act(() => { setLocale(next); }); } };
}

describe("the short drama views in English", () => {
  it.each(views)("shows %s without Chinese of its own", (_name, node, expected) => {
    const english = renderInLanguage("en", node());
    expect(english).toContain(expected);
    expect(chineseIn(english)).toEqual([]);
    expect(chineseIn(renderInLanguage("zh", node()))).not.toEqual([]);
  });

  it("shows 制作详情 and its media services without Chinese", () => {
    const { host } = mount(<ProductionStatus sessionId="s1" initialOpen diagnostics={production.diagnostics} onNavigate={nothing} initialPreflight={preflight} />, "en");
    for (const text of ["Source EP001-SC404 of SHOT-EP001-002 does not exist in the screenplay.", "image: missing KEY, URL", "video: set on this computer · the Agent's shell cannot see KEY",
      "Not found · the short drama scripts need 3.10+", "Media API config (custom) · name a trusted config file before starting"]) expect(host.textContent).toContain(text);
    expect(host.querySelector("p code")?.parentElement?.textContent).toMatch(/^oh_story_media_run passes the media settings in/u);
    expect(chineseIn(host.innerHTML)).toEqual([]);
  });

  it("speaks of one shot and of several", () => {
    const one = parseEpisodeProduction({ [`${episode}/分镜.md`]: "## SHOT-EP001-001 · Stop\n" }, episode);
    expect(renderInLanguage("en", <DramaProductionView {...viewProps("overview")} />)).toContain("2 shots");
    const html = renderInLanguage("en", <DramaProductionView {...viewProps("overview", { production: one, sequence: [] })} />);
    expect(html).toContain("1 shot<");
    expect(html).not.toContain("1 shots");
  });

  it("names the folder an episode without a project lies in", () => {
    const names = ["剧集/EP001", "x/剧集/EP001"];
    expect(episodeLabels(zhI18n, names).map((item) => item.label)).toContain("当前文件夹 · EP001");
    expect(episodeLabels(enI18n, names).map((item) => item.label)).toContain("Current folder · EP001");
  });

  it("shows a cut list and its sounds", () => {
    const cutList = "## CUT-EP001-001 · Stop\n- 来源：SHOT-EP001-001\n- 入点：0.00\n- 出点：4.00\n- 时长：4.00\n- 配音：voice.wav\n- 音效：door.wav\n";
    const html = renderInLanguage("en", <DramaProductionView {...viewProps("sequence", { documents: { ...documents, [`${episode}/剪辑单.md`]: cutList } })} />);
    for (const text of ["Cut list · 1 cut<", "Voice-over · ", "Sound effect · "]) expect(html).toContain(text);
    expect(chineseIn(html)).toEqual([]);
  });
});

function open(change: Partial<ViewProps>, section: DramaProductionSection = "shots") {
  const send = vi.fn<(prompt: string) => Promise<void>>(() => Promise.resolve());
  let jobs = change.jobs ?? [];
  function Host() {
    const [current, setCurrent] = useState(jobs);
    jobs = current;
    return <DramaProductionView {...viewProps(section, { onDispatchPrompt: send, ...change })} jobs={current} onJobsChange={setCurrent} />;
  }
  const { host, speak } = mount(<Host />, "zh");
  return {
    host, send, speak, jobs: () => jobs,
    status: () => host.querySelector('[role="status"]')?.textContent ?? "",
    click: async (label: string): Promise<void> => {
      const button = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
      if (button === undefined) throw new Error(`No button ${label}`);
      await act(async () => { button.click(); await new Promise((accept) => setTimeout(accept, 0)); });
    }
  };
}

describe("changing the language while a view is open", () => {
  it("translates the note about a missing service and the notice after sending, but not what the Agent reads", async () => {
    const { host, send, jobs, status, speak, click } = open({ versions: [] });
    await click("生成关键帧");
    const note = (): string => host.querySelector(".oh-drama-service-note")!.textContent!;
    expect(note()).toBe("还没连接图片生成服务去连接发给 AI 继续准备");
    speak("en");
    expect(note()).toBe("No image generation service is connectedConnectLet the AI prepare anyway");
    await click("Let the AI prepare anyway");
    expect(status()).toBe('Preparing the parameters for "Stop". No image generation service is connected, so only the parameters will be prepared and nothing will be generated.');
    speak("zh");
    expect(status()).toBe("正在准备「Stop」的参数。还没连接图片生成服务，这次只准备参数，不会生成。");
    const prompt = send.mock.calls[0]![0];
    expect(prompt).toContain("先给我看参数和费用，我确认后再开始。");
    expect(queuedItemForJob(jobs()[0]!.id, [{ id: "q", preview: prompt }])).toMatchObject({ id: "q" });
  });

  it("translates that nothing was sent because a document is still to be read", async () => {
    const { send, status, speak, click } = open({ versions: [], unreadPaths: unread.filter((path) => /(?:图片|视频)提示词/u.test(path)) });
    await click("批量生成关键帧");
    expect(status()).toBe("还没读到「图片提示词」，所以这次没有提交。读到后请再点一次。");
    speak("en");
    expect(status()).toBe('Nothing was sent, because "图片提示词" could not be read yet. Click again once that is done.');
    expect(send).not.toHaveBeenCalled();
  });

  it("asks in the current language before it generates again", async () => {
    const unseen = { jobId: "oh-story-media-1", label: "production_tool.py run . --job-id JOB-1", status: "lost" as const };
    const { host, speak, click } = open({ jobs: [job("JOB-1", { status: "dispatched_unknown" })], mediaRuns: [unseen], versions: [] });
    await click("生成关键帧");
    expect(host.textContent).toContain("「Stop」以前的生成没有结束记录，可能还在运行。现在重新生成，可能会重复扣费。");
    speak("en");
    expect(host.textContent).toContain('An earlier generation of "Stop" has no record of ending and may still be running. Generating it again now may charge you twice.');
    expect(host.textContent).toContain("Generate again anyway");
  });

  it("translates why a job ended, its state and the question for Chat", async () => {
    const onContinueInChat = vi.fn();
    const running = job("JOB-1", { status: "running", expectedOutputs: 2 });
    const found = { id: "found", targetId: "SHOT-EP001-001", kind: "image", url: "/media/found", path: `${episode}/制作成果/SHOT-EP001-001/JOB-1-1.png` } as const;
    const { host, speak, click } = open({ jobs: [running], versions: [found], onContinueInChat }, "tasks");
    expect(host.textContent).toContain("这一轮已结束，找到 1/2 个生成结果。先刷新看看，避免重复扣费。");
    speak("en");
    expect(host.textContent).toContain("This turn has ended with 1 of 2 results found. Refresh first to avoid being charged twice.");
    expect(host.textContent).toContain("Result needs checking");
    await click("View in Chat");
    expect(onContinueInChat.mock.calls[0]?.[1]).toMatch(/^Please check how the generation of "Stop" \(job JOB-1\) stands, or why it failed: This turn has ended/u);
  });
});

describe("texts decided before they are shown", () => {
  it("names a shot that keeps the cut from being assembled in both languages", () => {
    const says = (reason: "noImage" | "gone" | "unreadable", i18n = zhI18n): string => i18n.text(sequenceIssueText({ index: 1, shotId: "SHOT-EP001-002", reason }, production));
    expect([says("noImage"), says("gone"), says("unreadable")]).toEqual(["镜 02 Push：还没有画面", "镜 02 Push：选用的素材已不在，请重新选择", "镜 02 Push：素材文件读不到"]);
    expect(says("gone", enI18n)).toBe("Shot 02 Push: the chosen media is gone, choose again");
  });
});
