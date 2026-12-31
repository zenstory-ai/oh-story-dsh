// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writtenEnd } from "../src/client/use-writing-scroll.js";
import { openPage, pageWorld, type PageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const A = "正文/第001章.md";
const B = "正文/第002章.md";
const files = () => ({ [A]: "# 第一章\n\n- 旧稿\n", [B]: "# 第二章\n\n天亮了。\n" });
const lines = (count: number): string => Array.from({ length: count }, (_, index) => `第${String(index)}行\n`).join("");
const RETURN = "回到正在写的文稿";
const VIEW = 100;
const LINE = 20;

const realFetch = globalThis.fetch;
let page: WorkbenchPage;
const open = async (over: Partial<PageWorld> = {}): Promise<WorkbenchPage> => {
  page = await openPage(pageWorld({ files: files(), ...over }), (ms) => vi.advanceTimersByTimeAsync(ms));
  await page.settle();
  await page.settle();
  return page;
};
const editor = (): HTMLTextAreaElement => page.find(".oh-story-editor textarea") as HTMLTextAreaElement;
const canReturn = (): boolean => page.visibleText().includes(RETURN);
const scrollTo = async (top: number): Promise<void> => {
  editor().scrollTop = top;
  editor().dispatchEvent(new Event("scroll"));
  await page.settle(0);
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  // jsdom lays nothing out: a line is 20px high in a 100px view, and scrolling clamps as in a browser.
  const offsets = new WeakMap<Element, number>();
  const define = (name: string, get: (this: HTMLTextAreaElement) => number, set?: (this: HTMLTextAreaElement, value: number) => void): void => {
    Object.defineProperty(HTMLTextAreaElement.prototype, name, { configurable: true, get, ...(set === undefined ? {} : { set }) });
  };
  define("clientHeight", () => VIEW);
  define("scrollHeight", function () { return Math.max(this.style.height === "0px" ? 0 : VIEW, this.value.split("\n").length * LINE); });
  define("scrollTop", function () { return Math.min(offsets.get(this) ?? 0, this.scrollHeight - VIEW); }, function (value) { offsets.set(this, Math.max(0, Math.min(value, this.scrollHeight - VIEW))); });
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(async () => {
  await page.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const name of ["clientHeight", "scrollHeight", "scrollTop"]) Reflect.deleteProperty(HTMLTextAreaElement.prototype, name);
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  globalThis.fetch = realFetch;
});

describe("following the Agent's writing", () => {
  it("leaves the reader in the document they opened, while the write streams and after it ends", async () => {
    await open();
    await page.stream({ path: A, content: "# 新" });
    expect(page.memory().selected).toBe(A);
    await page.openFile(B);
    await page.stream({ path: A, content: "# 新的第一章" });
    expect(page.memory().selected).toBe(B);
    expect(page.find(`button[data-file-path="${A}"]`).hasAttribute("data-agent-target")).toBe(true);
    expect(canReturn()).toBe(true);
    // A later call of the same Turn is still the same absence.
    await page.finish({ path: A, content: "# 新的第一章" });
    await page.stream({ path: A, content: "# 再改", callId: "w2" });
    await page.finish({ path: A, content: "# 再改", callId: "w2" }, true);
    expect(page.memory().selected).toBe(B);
    expect(canReturn()).toBe(false);

    await page.stream({ path: A, content: "# 下一轮", callId: "w3", turn: 2 });
    expect(page.memory().selected).toBe(A);
  });

  it("leaves the Agent's own records closed, whether they are streamed, settled or all there is", async () => {
    const meta = "拆文库/雨夜/_meta.json";
    await open();
    expect(page.memory().selected).toBe(A);
    for (const [index, path] of [meta, "拆文库/雨夜/_progress.md", "拆文库/雨夜/_analysis_cache/输入-RAW-1-3.md"].entries()) {
      const write = { path, content: "{}", callId: `m${String(index)}` };
      await page.stream(write);
      expect(page.memory().selected, path).toBe(A);
      expect(page.visibleText()).toContain("拆文分析");
      expect(canReturn(), path).toBe(false);
      await page.finish(write);
      expect(page.memory().selected, path).toBe(A);
    }
    await page.stream({ path: "拆文库/雨夜/拆文报告.md", content: "# 报告", callId: "r" });
    expect(page.memory().selected).toBe("拆文库/雨夜/拆文报告.md");
    await page.close();

    await open({ files: { [meta]: "{}", "拆文库/雨夜/_progress.md": "进度" } });
    expect(page.memory().selected).toBeUndefined();
    // The tree still lists them.
    expect(page.find(".oh-story-tree").textContent).toContain("拆文库");
    // Nobody is asked to start a new work in the middle of this one.
    expect(page.visibleText()).toContain("和 AI 聊聊新故事");
    await page.run(true);
    expect(page.visibleText()).not.toContain("开始一部新作品");
    expect(page.visibleText()).toContain("AI 正在工作，写好的文稿会在这里打开。");
    await page.stream({ path: "拆文库/雨夜/拆文报告.md", content: "# 报告", callId: "r2" });
    expect(page.memory().selected).toBe("拆文库/雨夜/拆文报告.md");
    expect(page.visibleText()).not.toContain("AI 正在工作");
  });

  it("stays paused when the reader leaves the Session and comes back", async () => {
    await open();
    await page.stream({ path: A, content: "# 新" });
    await page.openFile(B);
    await page.remount();
    await page.settle();
    await page.stream({ path: A, content: "# 新的第一章" });
    expect(page.memory().selected).toBe(B);
  });

  it("returns to the written document from the writing strip and follows it again", async () => {
    await open();
    await page.stream({ path: A, content: lines(3) });
    expect(canReturn()).toBe(false);
    await page.openFile(B);
    await page.click(".oh-story-writing > button", RETURN);
    expect(page.memory().selected).toBe(A);
    expect(canReturn()).toBe(false);
    await page.stream({ path: "正文/第003章.md", content: "# 三", callId: "w2" });
    expect(page.memory().selected).toBe("正文/第003章.md");
  });

  it("leaves a folder the reader folds closed while more text arrives", async () => {
    const role = "设定/角色/沈栀.md";
    await open({ files: { ...files(), [role]: "沈栀" } });
    await page.stream({ path: role, content: "沈" });
    expect(page.memory().expanded["设定/角色"]).toBe(true);
    await page.openFile(B);
    const folder = page.find(".oh-story-file-folder") as HTMLDetailsElement;
    folder.open = false;
    folder.dispatchEvent(new Event("toggle"));
    await page.settle(0);
    await page.stream({ path: role, content: "沈栀，二十四岁" });
    expect(page.memory().expanded["设定/角色"]).toBe(false);
  });

  it("does not pull the reader back from another workbench", async () => {
    await open({ files: { ...files(), "剧集/EP001/剧本.md": "# 第一集" } });
    await page.stream({ path: A, content: "# 新" });
    await page.click(".oh-workbench-switcher-trigger");
    await page.click('[role^="menuitem"]', "短剧");
    await page.stream({ path: A, content: "# 新的第一章" });
    await page.finish({ path: A, content: "# 新的第一章" });
    expect(page.memory().workbench).toBe("drama");
  });

  it("offers the way back inside the video studio, which has no writing strip of its own", async () => {
    const video = { id: "recap", root: "video-recaps/recap", title: "雨夜来信", state: "working", stage: "narration", stageLabel: "解说", previews: [], artifacts: [] };
    await open({ videos: [video] });
    await page.stream({ path: A, content: "# 新" });
    await page.click(".oh-workbench-switcher-trigger");
    await page.click('[role^="menuitem"]', "视频");
    expect(page.memory().workbench).toBe("video");
    await page.click(".oh-video-studio .oh-story-writing > button", RETURN);
    expect(page.memory()).toMatchObject({ workbench: "story", selected: A });
  });

  it("follows a game's notes, and stays put while the Agent writes its code", async () => {
    const root = "game-adaptations/late";
    const [brief, design, css] = [`${root}/PRODUCT_BRIEF.md`, `${root}/design/GAME_DESIGN.md`, `${root}/build/app/styles.css`] as const;
    await open({ files: { [brief]: "# 立项", [design]: "# 设计", [css]: "a{}" }, games: [{ id: "late", root, title: "末班来电", previewReady: false, previewVersion: "0" }] });
    if (page.memory().workbench !== "game") {
      await page.click(".oh-workbench-switcher-trigger");
      await page.click('[role^="menuitem"]', "游戏");
    }
    await page.click('.oh-game-tabs [role="tab"]', "文稿");
    await page.stream({ path: design, content: "# 新的设计", turn: 2 });
    expect(page.memory().selected).toBe(design);
    await page.stream({ path: css, content: "body{}", callId: "w2", turn: 2 });
    expect(page.memory().selected).toBe(design);
    expect(page.visibleText()).toContain("正在制作画面与玩法");
    await page.finish({ path: css, content: "body{}", callId: "w2", turn: 2 }, true);
    expect(page.memory().selected).toBe(design);
  });

  it("looks at the game's files again when 试玩 is pressed", async () => {
    const root = "game-adaptations/late";
    const games: unknown[] = [{ id: "late", root, title: "末班来电", previewReady: false, previewVersion: "0" }];
    await open({ files: { [`${root}/PRODUCT_BRIEF.md`]: "# 立项" }, games });
    if (page.memory().workbench !== "game") {
      await page.click(".oh-workbench-switcher-trigger");
      await page.click('[role^="menuitem"]', "游戏");
    }
    await page.click('.oh-game-tabs [role="tab"]', "文稿");
    // Finished outside a Turn, so nothing tells the workbench.
    games[0] = { id: "late", root, title: "末班来电", previewReady: true, previewUrl: "/oh-story/game-preview/token/index.html", previewVersion: "1" };
    await page.settle();
    await page.click('.oh-game-tabs [role="tab"]', "试玩");
    await page.settle();
    expect(page.visibleText()).not.toContain("还没有可试玩版本");
    expect(page.find(".oh-game-iframe-stage iframe").getAttribute("src")).toContain("build=1");
  });

  it("follows a write that finished before it was ever shown, unless this Turn is paused", async () => {
    await open();
    await page.openFile(B);
    await page.stream({ path: "notes.txt", content: "x" });
    await page.finish({ path: A, content: "# 快写" });
    expect(page.memory().selected).toBe(A);
    await page.openFile(B);
    await page.finish({ path: A, content: "# 又快写", callId: "w2" });
    expect(page.memory().selected).toBe(B);
  });
});

describe("the streamed text", () => {
  it("keeps its last line in view until the reader scrolls up, and again once they scroll back down", async () => {
    await open();
    await page.stream({ path: A, content: lines(20) });
    expect(editor().scrollTop).toBe(editor().scrollHeight - VIEW);
    await page.stream({ path: A, content: lines(30) });
    expect(editor().scrollTop).toBe(editor().scrollHeight - VIEW);

    await scrollTo(120);
    expect(canReturn()).toBe(true);
    await page.stream({ path: A, content: lines(40) });
    expect(editor().scrollTop).toBe(120);

    await scrollTo(editor().scrollHeight);
    expect(canReturn()).toBe(false);
    await page.stream({ path: A, content: lines(50) });
    expect(editor().scrollTop).toBe(editor().scrollHeight - VIEW);
  });

  it("brings an edit in the middle of a long chapter into view, and stays off its end", async () => {
    await open({ files: { ...files(), [A]: `${lines(50)}旧段落\n${lines(50)}` } });
    await page.openFile(A);
    await page.stream({ path: A, replaces: "旧段落", content: "新段落" });
    // Line 51 of 102 ends 1020px down.
    expect(editor().scrollTop).toBeLessThan(1020);
    expect(editor().scrollTop + VIEW).toBeGreaterThanOrEqual(1020);
  });

  it("finds the end of an edit in the middle of a file", () => {
    expect(writtenEnd("甲乙丙", "甲新文字丙")).toBe(4);
    expect(writtenEnd("甲乙", "甲乙丙")).toBe(3);
    expect(writtenEnd("", "甲乙")).toBe(2);
  });
});

describe("the reading mode around a write", () => {
  const written = { path: A, content: "# 新的第一章\n\n- 雨停了\n" };

  it("comes back when the write ends, with rendered text", async () => {
    await open();
    await page.openFile(A);
    expect(page.tab("预览")).toBe("true");
    await page.stream(written);
    expect(page.tab("编辑")).toBe("true");
    await page.finish(written, true);
    expect(page.tab("预览")).toBe("true");
    const article = page.find(".oh-story-editor .oh-story-markdown");
    expect(article.textContent).toContain("雨停了");
    expect(article.textContent).not.toMatch(/[#-]/u);
  });

  it("gives a document opened by the write its own default", async () => {
    await open();
    await page.openFile(B);
    await page.click(".oh-story-editor-tabs button", "编辑");
    await page.stream(written);
    expect(page.tab("编辑")).toBe("true");
    await page.finish(written, true);
    expect(page.memory()).toMatchObject({ selected: A, editorMode: "preview" });
  });

  it("stays in 源码 for a reader who was there", async () => {
    await open();
    await page.openFile(A);
    await page.click(".oh-story-editor-tabs button", "编辑");
    await page.stream(written);
    await page.finish(written, true);
    expect(page.tab("编辑")).toBe("true");
  });

  it("stays the creator's in a document with unsaved changes, which no Agent text enters", async () => {
    await open();
    await page.openFile(A);
    await page.click(".oh-story-editor-tabs button", "编辑");
    await page.write("# 第一章\n\n我的改动\n");
    await page.click(".oh-story-editor-tabs button", "预览");
    await page.stream(written);
    expect(page.tab("预览")).toBe("true");
    await page.click(".oh-story-editor-tabs button", "编辑");
    await page.write("# 第一章\n\n我的改动，还在写\n");
    await page.finish(written, true);
    expect(document.activeElement).toBe(editor());
    expect(editor().value).toBe("# 第一章\n\n我的改动，还在写\n");
  });

  it("keeps the text box of a creator who starts typing before any Agent text has arrived", async () => {
    await open();
    await page.openFile(A);
    await page.stream({ path: A, replaces: "没有这一段", content: "新" });
    expect(page.tab("编辑")).toBe("true");
    await page.write("# 我来写\n");
    // Saved before the write ends, it is a draft no longer.
    await page.click(".oh-story-save");
    await page.settle();
    expect(page.memory().buffers[A]).toMatchObject({ content: "# 我来写\n", source: "disk" });
    await page.finish({ path: A, content: "# 我来写\n新\n" }, true);
    expect(document.activeElement).toBe(editor());
    expect(editor().value).toBe("# 我来写\n新\n");
  });

  it("keeps the mode the reader picks during the write", async () => {
    await open();
    await page.openFile(A);
    await page.stream(written);
    await page.click(".oh-story-editor-tabs button", "预览");
    await page.click(".oh-story-editor-tabs button", "编辑");
    await page.finish(written, true);
    expect(page.tab("编辑")).toBe("true");
  });
});
