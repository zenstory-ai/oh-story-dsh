// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { creativeWorkbenchKey } from "../src/client/workbench-presence.js";
import { openPage, pageWorld, type PageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const OPENING = "正在打开作品…";
const FAILED = "暂时读不到作品，文件还在你的文件夹里";
const chapter = "正文/第001章.md";
const files = { [chapter]: "# 第一章\n\n雨下了一夜。\n" };
const game = { id: "rain", root: "game-adaptations/rain", title: "雨夜书店", previewReady: false };
const video = { id: "recap", root: "video-recaps/recap", title: "雨夜来信", state: "working", stage: "narration", stageLabel: "解说", previews: [], artifacts: [] };
const workbenches = {
  story: { files },
  drama: { files: { "剧集/EP001/剧本.md": "# 第一集" } },
  game: { games: [game] },
  video: { videos: [video] }
} satisfies Record<string, Partial<PageWorld>>;

const realFetch = globalThis.fetch;
let page: WorkbenchPage | undefined;
const open = async (over: Partial<PageWorld>, session?: Record<string, unknown>): Promise<WorkbenchPage> => {
  page = await openPage(pageWorld(over), (ms) => vi.advanceTimersByTimeAsync(ms), session);
  await page.settle();
  return page;
};
const seen = (workbench: string): void => { localStorage.setItem(creativeWorkbenchKey("/books/demo"), workbench); };
const layout = (): DOMStringMap => ({ ...document.querySelector<HTMLElement>("[data-conversation-scroll]")!.dataset });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.showPopover = () => undefined;
  localStorage.clear();
  vi.useFakeTimers();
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

describe("a workspace that is still being read", () => {
  it("opens the directory under the head it has once its files are there", async () => {
    seen("story");
    const shown = await open({ files: { "正文/第1章.md": "雨夜" }, workspace: "hang" });
    const head = (): string | null | undefined => shown.surface()?.querySelector(".oh-story-tree > .oh-tree-bar > span")?.textContent;
    expect(head()).toBe("目录");
    shown.world.workspace = "ok";
    await shown.click('button[aria-label^="刷新"]');
    await vi.waitFor(() => { expect(shown.surface()?.querySelector("button[data-file-path]")).not.toBeNull(); });
    expect(head()).toBe("目录");
  });

  it.each(Object.entries(workbenches))("keeps the %s layout it had last time, with a placeholder", async (workbench, world) => {
    seen(workbench);
    const shown = await open({ ...world, workspace: "hang" });
    expect(shown.surface()?.dataset.workbench).toBe(workbench);
    expect(shown.visibleText()).toContain(OPENING);
    expect(shown.surface()?.querySelectorAll(".oh-workbench-skeleton > i").length).toBeGreaterThan(0);
    const reserved = layout();

    shown.world.workspace = "ok";
    await shown.click('button[aria-label^="刷新"]');
    await shown.settle();
    expect(shown.visibleText()).not.toContain(OPENING);
    expect(layout()).toEqual(reserved);
  });

  it("shows nothing at all where no creative work was ever seen", async () => {
    const coding = await open({ workspace: "hang" });
    expect(coding.surface()).toBeNull();
    coding.world.workspace = "ok";
    await coding.settle(5_000);
    expect(coding.surface()).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("reserves nothing in a subagent's Session, which never gets a workbench", async () => {
    seen("story");
    expect((await open({ files, workspace: "hang" }, { origin: "subagent" })).surface()).toBeNull();
  });

  it("remembers the workbench the creator used, and forgets a workspace whose work is gone", async () => {
    const first = await open({ files, games: [game] });
    expect(localStorage.getItem(creativeWorkbenchKey("/books/demo"))).toBe("story");
    await first.click(".oh-workbench-switcher-trigger");
    await first.click('[role^="menuitem"]', "游戏");
    await first.settle();
    expect(localStorage.getItem(creativeWorkbenchKey("/books/demo"))).toBe("game");
    await first.close();
    page = undefined;

    await open({});
    expect(localStorage.getItem(creativeWorkbenchKey("/books/demo"))).toBe("");
  });

  it("keeps a workbench the creator closed closed", async () => {
    seen("story");
    localStorage.setItem("oh-story.workbench./books/demo", "closed");
    const closed = await open({ files, workspace: "hang" });
    expect(closed.surface()?.dataset.open).toBe("false");
    expect(closed.find(".oh-story-launcher").textContent).toBe("创作工作台");
  });
});

describe("a workspace that cannot be read", () => {
  it.each(Object.entries(workbenches))("says so in the %s workbench instead of offering a new work", async (workbench, world) => {
    seen(workbench);
    const failed = await open({ ...world, workspace: { status: 500 } });
    expect(failed.surface()?.dataset.workbench).toBe(workbench);
    expect(failed.visibleText()).toContain(FAILED);
    expect(failed.visibleText()).not.toMatch(/开始一部新作品|从第一集开始创作|把故事做成可玩的世界|讲给更多人听|HTTP/u);
    await failed.click(".oh-notice-toggle");
    expect(failed.visibleText()).toContain("HTTP 500");

    failed.world.workspace = "ok";
    await failed.click(".oh-notice-action", "重试");
    // The sentence stays put while the retry runs.
    expect(failed.visibleText()).toContain(FAILED);
    expect(failed.find(".oh-notice-action").hasAttribute("disabled")).toBe(true);
    await failed.settle();
    expect(failed.visibleText()).not.toContain(FAILED);
  });

  it("keeps the last listing on screen when only a refresh fails", async () => {
    const shown = await open({ files });
    shown.world.workspace = { status: 500, body: { code: "oh-story/internal", message: "Oh Story 工作区操作失败。" } };
    await shown.click('button[aria-label="刷新项目文件"]');
    await shown.settle();
    expect(shown.find(`button[data-file-path="${chapter}"]`)).toBeTruthy();
    expect(shown.visibleText()).toContain("雨下了一夜");
    expect(shown.visibleText()).toContain("作品没能刷新，先显示上次读到的内容");
    expect(shown.visibleText()).not.toMatch(/HTTP|oh-story\/internal/u);
  });

  it("says it on the closed workbench's button, which asks again", async () => {
    seen("story");
    localStorage.setItem("oh-story.workbench./books/demo", "closed");
    const closed = await open({ files, workspace: { status: 500 } });
    expect(closed.find(".oh-story-launcher").textContent).toBe("作品没读到，点此重试");
    closed.world.workspace = "ok";
    await closed.click(".oh-story-launcher");
    await closed.settle();
    expect(closed.find(".oh-story-launcher").textContent).toBe("创作工作台");
    expect(closed.surface()?.dataset.open).toBe("false");
  });

  it("gives the route's own reason, and no retry, where a Session can have no workbench", async () => {
    seen("story");
    const remote = await open({ workspace: { status: 409, body: { code: "oh-story/session-remote-host", message: "创作工作台暂不支持打开远程项目。" } } });
    expect(remote.find(".oh-story-launcher").textContent).toBe("创作工作台");
    await remote.click(".oh-story-launcher");
    expect(remote.visibleText()).toContain("创作工作台暂不支持打开远程项目。");
    expect(remote.surface()?.querySelector(".oh-notice-action")).toBeNull();
  });

  it("names an unreadable document in plain words", async () => {
    const shown = await open({ files, unreadable: new Set([chapter]) });
    await shown.settle();
    expect(shown.visibleText()).toContain("这个文件暂时打不开");
    expect(shown.visibleText()).not.toContain("HTTP");
    shown.world.unreadable.clear();
    await shown.click(".oh-notice-action", "重新读取");
    await shown.settle();
    expect(shown.visibleText()).toContain("雨下了一夜");
  });
});

describe("Skills that a local copy replaces", () => {
  const shadows = [{ name: "story", provider: "filesystem", source: "user-agents", path: "/agents/skills/story/SKILL.md", target: "/agents/skills/story" }];

  it("is one line above the work, with the paths under 详情, until the creator dismisses it", async () => {
    const shown = await open({ files, games: [game], shadows });
    const notice = shown.find("main .oh-workbench-notices .oh-notice");
    expect(notice.querySelector('[role="status"]')?.textContent).toBe("Skill「story」用的是本地副本，不是为 DSH 改造的版本");
    expect(shown.visibleText()).not.toContain("/agents/skills");
    await shown.click(".oh-notice-toggle");
    expect(shown.visibleText()).toContain("请重命名或删除 /agents/skills/story");
    await shown.click(".oh-notice-action", "知道了");
    expect(shown.visibleText()).not.toContain("本地副本");
    // Dismissed is dismissed in the other workbenches too.
    await shown.click(".oh-workbench-switcher-trigger");
    await shown.click('[role^="menuitem"]', "游戏");
    await shown.settle();
    expect(shown.visibleText()).not.toContain("本地副本");
  });
});

describe("the directory as a drawer", () => {
  it("hands the keyboard to the button that opened it when a document is chosen", async () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
    try {
      const shown = await open({ files: { ...files, "正文/第002章.md": "天亮" } });
      expect(layout().ohStoryTree).toBe("closed");
      await shown.click(".oh-story-files-toggle");
      expect(layout().ohStoryTree).toBe("drawer");
      const row = shown.find('button[data-file-path="正文/第002章.md"]');
      row.focus();
      await shown.openFile("正文/第002章.md");
      expect(shown.memory().selected).toBe("正文/第002章.md");
      expect(layout().ohStoryTree).toBe("closed");
      expect(document.activeElement).toBe(shown.find(".oh-story-files-toggle"));
    } finally {
      width.mockRestore();
    }
  });
});
