// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { creativeRootDirectory, dramaPath, isCreativeRootPath } from "../src/creative-paths.js";
import { episodeDirectoryForPath, episodeDocumentToReveal, episodeLabels } from "../src/client/drama-production.js";
import { creativeRelativePath, dramaProjectFolders, fileActivityLabel, initialWorkbenchMode, preferredWorkbenchFile, workbenchModeForPath } from "../src/client/file-activity.js";
import { intentEpisode } from "../src/client/production-intents.js";
import { mediaBelongsToEpisode } from "../src/client/production-runtime.js";
import { creativeWorkbenchKey } from "../src/client/workbench-presence.js";
import { openPage, pageWorld, type WorkbenchPage } from "./support/workbench-page.js";
import { zhI18n } from "./support/i18n.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

describe("the paths of a short-drama project in a folder of the workspace", () => {
  it("splits them at the project, one level down and no deeper", () => {
    expect(dramaPath("替嫁夜/剧集/EP001/剧本.md")).toEqual({ project: "替嫁夜", inProject: "剧集/EP001/剧本.md" });
    expect(dramaPath("替嫁夜/short-drama.json")).toEqual({ project: "替嫁夜", inProject: "short-drama.json" });
    expect(dramaPath("剧集/EP001/剧本.md")).toEqual({ project: "", inProject: "剧集/EP001/剧本.md" });
    // A reconstruction inside a project is part of that project.
    expect(dramaPath("替嫁夜/输入/对标/R/还原/剧集/EP001/剧本.md")?.project).toBe("替嫁夜");
    expect(dramaPath("输入/对标/R/还原/剧集/EP001/剧本.md")?.project).toBe("");
    for (const path of ["合集/替嫁夜/剧集/EP001/剧本.md", "替嫁夜/剧集", "替嫁夜/备忘.md", "node_modules/剧集/a.md", ".git/剧集/a.md", "正文/剧集/a.md", "game-adaptations/剧集/a.md", undefined]) {
      expect(dramaPath(path), path).toBeUndefined();
    }
    expect(isCreativeRootPath("替嫁夜/剧集/EP001/剧本.md")).toBe(true);
    expect(creativeRootDirectory("替嫁夜/剧集/EP001/剧本.md")).toBe("替嫁夜/剧集");
    expect(creativeRootDirectory("替嫁夜/short-drama.json")).toBe("替嫁夜");
    expect(creativeRootDirectory("替嫁夜/../剧集/EP001/剧本.md")).toBeUndefined();
  });

  it("opens the 短剧 workbench on its screenplay, after a project that is the workspace itself", () => {
    const nested = [{ path: "替嫁夜/short-drama.json" }, { path: "替嫁夜/交付/甲方版.pdf" }, { path: "替嫁夜/剧集/EP001/剧本.md" }];
    expect(workbenchModeForPath("替嫁夜/short-drama.json")).toBe("drama");
    expect(workbenchModeForPath("替嫁夜/正文/第001章.md")).toBe("story");
    expect(initialWorkbenchMode("story", nested, [], [])).toBe("drama");
    expect(preferredWorkbenchFile(nested, "drama")).toBe("替嫁夜/剧集/EP001/剧本.md");
    expect(preferredWorkbenchFile([...nested, { path: "剧集/EP001/剧本.md" }], "drama")).toBe("剧集/EP001/剧本.md");
    expect(preferredWorkbenchFile([{ path: "交付/甲方版.pdf" }, { path: "short-drama.json" }], "drama")).toBe("short-drama.json");
    expect(creativeRelativePath("/w/替嫁夜/剧集/EP001/分镜.md", "/w")).toBe("替嫁夜/剧集/EP001/分镜.md");
    // A folder name such as 设定集 says nothing by itself: the listing has to know the project.
    expect(creativeRelativePath("/w/替嫁夜/设定集/人物.md", "/w", dramaProjectFolders(nested))).toBe("替嫁夜/设定集/人物.md");
    expect(creativeRelativePath("/w/我的小说/设定集/人物.md", "/w", dramaProjectFolders(nested))).toBeUndefined();
    expect(creativeRelativePath("/w/设定集/人物.md", "/w")).toBe("设定集/人物.md");
    expect(fileActivityLabel(zhI18n, "替嫁夜/short-drama.json")).toBe("短剧项目配置");
    expect(fileActivityLabel(zhI18n, "替嫁夜/剧集/EP001/制作成果/a.png")).toBe("制作素材");
    expect(fileActivityLabel(zhI18n, "替嫁夜/审查/EP001.md")).toBe("审查记录");
  });

  it("keeps the episodes of several projects apart", () => {
    expect(episodeDirectoryForPath("替嫁夜/剧集/EP001/剧本.md")).toBe("替嫁夜/剧集/EP001");
    expect(episodeDirectoryForPath("替嫁夜/项目开发/x.md")).toBeUndefined();
    const files = ["替嫁夜/剧集/EP001/剧本.md", "剧集/EP001/剧本.md"].map((path) => ({ path, kind: "text" }));
    expect(episodeDocumentToReveal(files, "替嫁夜/剧集/EP001", "剧集/EP001/剧本.md")).toBe("替嫁夜/剧集/EP001/剧本.md");
    expect(episodeDocumentToReveal(files, "剧集/EP001", "替嫁夜/剧集/EP001/剧本.md")).toBe("剧集/EP001/剧本.md");
    expect(episodeDocumentToReveal(files, "替嫁夜/剧集/EP001", "替嫁夜/项目开发/x.md")).toBeUndefined();
    expect(mediaBelongsToEpisode("替嫁夜/交付/EP001/a.mp4", "替嫁夜/剧集/EP001")).toBe(true);
    expect(mediaBelongsToEpisode("交付/EP001/a.mp4", "替嫁夜/剧集/EP001")).toBe(false);
    expect(mediaBelongsToEpisode("替嫁夜/交付/EP001/a.mp4", "剧集/EP001")).toBe(false);
    expect(mediaBelongsToEpisode("交付/EP001/a.mp4", "剧集/EP001")).toBe(true);
    expect(episodeLabels(zhI18n, ["替嫁夜/剧集/EP001", "替嫁夜/剧集/EP002"]).map(({ label }) => label)).toEqual(["EP001", "EP002"]);
    expect(episodeLabels(zhI18n, ["剧集/EP001", "替嫁夜/剧集/EP001"]).map(({ label }) => label)).toEqual(["当前文件夹 · EP001", "替嫁夜 · EP001"]);
  });

  it("finds the project the Agent left out, and never guesses between two", () => {
    expect(intentEpisode("剧集/EP001", ["替嫁夜/剧集/EP001"])).toBe("替嫁夜/剧集/EP001");
    expect(intentEpisode("demo/剧集/EP001", ["剧集/EP001"])).toBe("剧集/EP001");
    expect(intentEpisode("剧集/EP001", ["剧集/EP001", "替嫁夜/剧集/EP001"])).toBe("剧集/EP001");
    expect(intentEpisode("替嫁夜/剧集/EP002", ["替嫁夜/剧集/EP001", "剧集/EP002"])).toBe("替嫁夜/剧集/EP002");
    expect(intentEpisode("剧集/EP001", ["甲/剧集/EP001", "乙/剧集/EP001"])).toBe("剧集/EP001");
  });
});

const storyboard = (prompt: string): string => `## SHOT-EP001-001 · 门外停步\n- 时长：4s\n\n### 冻结关键帧提示词\n> ${prompt}`;
const realFetch = globalThis.fetch;
let page: WorkbenchPage | undefined;
let sent: string[];
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.showPopover = () => undefined;
  localStorage.clear();
  localStorage.setItem(creativeWorkbenchKey("/books/demo"), "drama");
  vi.useFakeTimers();
  sent = [];
});
afterEach(async () => {
  await page?.close();
  page = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  globalThis.fetch = realFetch;
});

const show = async (files: Record<string, string>, services?: Record<string, unknown>): Promise<WorkbenchPage> => {
  page = await openPage(pageWorld({ files, sent, services }), (ms) => vi.advanceTimersByTimeAsync(ms));
  await page.settle();
  await page.settle();
  return page;
};

describe("the 短剧 workbench over a project in a folder of the workspace", () => {
  it("shows the episode and orders with paths from the workspace", async () => {
    const view = await show({ "替嫁夜/short-drama.json": "{}", "替嫁夜/剧集/EP001/分镜.md": storyboard("雨夜") });
    await view.click('[role="tab"]', "分镜");
    expect(view.visibleText()).toContain("门外停步");
    await view.click(".oh-story-card-actions button", "生成关键帧");
    await view.settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("放到：替嫁夜/剧集/EP001/制作成果/SHOT-EP001-001");
    // Registered without the project, the job is still the one that was ordered.
    const jobId = /任务 ID：(\S+)/u.exec(sent[0]!)![1]!;
    await view.project({ ohStoryProduction: [{ seq: 1, intent: { action: "track_job", episode: "剧集/EP001", jobId, targetId: "SHOT-EP001-001", jobKind: "image", expectedOutputs: 1 } }] });
    expect(Object.keys(view.memory().productionJobs)).toEqual(["替嫁夜/剧集/EP001"]);
    expect(view.memory().productionJobs["替嫁夜/剧集/EP001"]).toMatchObject([{ id: jobId }]);
  });

  it("offers each project's episode, and keeps its pictures out of the other", async () => {
    const view = await show({
      "剧集/EP001/分镜.md": storyboard("雨夜"), "剧集/EP001/制作成果/SHOT-EP001-001/a.png": "root",
      "替嫁夜/剧集/EP001/分镜.md": storyboard("晴天"), "替嫁夜/剧集/EP001/制作成果/SHOT-EP001-001/b.png": "nested"
    });
    const shown = (): string[] => [...view.surface()!.querySelectorAll<HTMLImageElement>("main img")].map((image) => decodeURIComponent(image.src).replace(/^.*path=([^&]*).*$/u, "$1"));
    await view.click('[role="tab"]', "分镜");
    expect(view.visibleText()).toContain("雨夜");
    expect(new Set(shown())).toEqual(new Set(["剧集/EP001/制作成果/SHOT-EP001-001/a.png"]));
    await view.click('[aria-label="选择短剧剧集"]');
    await view.click('[role="option"]', "替嫁夜 · EP001");
    await view.settle();
    await view.click('[role="tab"]', "分镜");
    expect(view.visibleText()).toContain("晴天");
    expect(new Set(shown())).toEqual(new Set(["替嫁夜/剧集/EP001/制作成果/SHOT-EP001-001/b.png"]));
  });

  it.each(["设定集/人物.md", "审查/第1章.md", "输入/素材.md", "交付/说明.md"])("leaves the open chapter alone while the Agent writes %s into a novel", async (name) => {
    const view = await show({ "我的小说/正文/第001章.md": "# 第一章\n雨。" });
    expect(view.memory()).toMatchObject({ workbench: "story", selected: "我的小说/正文/第001章.md" });
    const write = { path: `/books/demo/我的小说/${name}`, content: "左眉尾旧疤" };
    await view.stream(write);
    await view.settle();
    expect(view.memory()).toMatchObject({ workbench: "story", selected: "我的小说/正文/第001章.md" });
    await view.finish(write, true);
    // As the Host lists it: a novel's folder is no short-drama project.
    delete view.world.files[write.path];
    await view.settle();
    expect(view.memory()).toMatchObject({ workbench: "story", selected: "我的小说/正文/第001章.md" });
  });

  it("follows the Agent into every folder of a project that is listed", async () => {
    const view = await show({ "替嫁夜/short-drama.json": "{}", "替嫁夜/剧集/EP001/剧本.md": "# 一" });
    await view.stream({ path: "/books/demo/替嫁夜/设定集/人物.md", content: "左眉尾旧疤" });
    await view.settle();
    expect(view.memory()).toMatchObject({ workbench: "drama", selected: "替嫁夜/设定集/人物.md" });
  });

  it("opens a delivered PDF in DSH's viewer, and says where it is when DSH has none", async () => {
    const files = { "替嫁夜/剧集/EP001/剧本.md": "# 一", "替嫁夜/交付/甲方 版.pdf": "%PDF" };
    const openResource = vi.fn();
    const view = await show(files, { sidebarRight: { openResource } });
    await view.click('[role="tab"]', "文稿");
    await view.click("summary", "交付");
    await view.settle();
    await view.openFile("替嫁夜/交付/甲方 版.pdf");
    expect(openResource).toHaveBeenCalledExactlyOnceWith(`dsh-resource://file/session/s1//books/demo/${encodeURIComponent("替嫁夜")}/${encodeURIComponent("交付")}/${encodeURIComponent("甲方 版.pdf")}`);
    expect(view.surface()!.querySelector("main video, main textarea")).toBeNull();
    openResource.mockImplementation(() => { throw new Error("no viewer"); });
    await view.click("main button", "打开文件");
    expect(view.visibleText()).toContain("替嫁夜/交付/甲方 版.pdf");
    expect(view.find('main [role="status"]').textContent).toContain("请在文件夹里打开");
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  });
});
