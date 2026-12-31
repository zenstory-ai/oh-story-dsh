// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyText } from "../src/client/copy-text.js";
import { selectedPassage } from "../src/client/passage.js";
import { plainManuscript } from "../src/client/plain-text.js";
import { summarizeVideoProject } from "../src/video-project.js";
import { openPage, pageWorld, type PageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const first = "正文/第001章.md";
const second = "正文/第002章.md";
const outline = "大纲/大纲.md";
const files = {
  [first]: "# 第一章\n\n雨下了一夜。\n\n###2.\n\n他推开门。\n",
  [second]: "# 第二章\n\n天亮了。\n",
  "正文/第003章.md": "",
  [outline]: "# 大纲\n\n三幕。\n",
  "追踪/_tracking-state.json": "{}"
};

const realFetch = globalThis.fetch;
let page: WorkbenchPage | undefined;
const open = async (over: Partial<PageWorld> = {}): Promise<WorkbenchPage> => {
  const opened = await openPage(pageWorld({ files: { ...files }, ...over }), (ms) => vi.advanceTimersByTimeAsync(ms));
  page = opened;
  await opened.settle();
  return opened;
};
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
  Reflect.deleteProperty(navigator, "clipboard");
  Reflect.deleteProperty(document, "execCommand");
  globalThis.fetch = realFetch;
});
const tabs = () => [...page!.surface()!.querySelectorAll(".oh-story-editor-tabs button")].map((tab) => `${tab.textContent}${tab.getAttribute("aria-selected") === "true" ? "*" : ""}`);

describe("reading and editing a manuscript", () => {
  it("keeps the text box open from chapter to chapter, and opens anything else to read", async () => {
    const { openFile, click } = await open();
    await openFile(first);
    expect(tabs()).toEqual(["预览*", "编辑"]);
    await click(".oh-story-editor-tabs button", "编辑");
    await click(".oh-story-chapter-nav button", "下一章");
    expect(page!.memory().selected).toBe(second);
    expect(tabs()).toEqual(["预览", "编辑*"]);
    await click(".oh-story-tree summary", "大纲");
    await openFile(outline);
    expect(tabs()).toEqual(["预览*", "编辑"]);
    await openFile(first);
    expect(tabs()).toEqual(["预览", "编辑*"]);
    await click(".oh-story-editor-tabs button", "预览");
    await openFile(second);
    expect(tabs()).toEqual(["预览*", "编辑"]);
  });

  it("opens an empty chapter ready to be written, once, and the next one as before", async () => {
    const { openFile, click, write, settle } = await open();
    await openFile(first);
    await openFile("正文/第003章.md");
    await settle();
    expect(tabs()).toEqual(["预览", "编辑*"]);
    await click(".oh-story-editor-tabs button", "预览");
    expect(tabs()).toEqual(["预览*", "编辑"]);
    expect(page!.visibleText()).toContain("这份文稿还是空的");
    await click(".oh-story-editor-tabs button", "编辑");
    await openFile(second);
    expect(tabs()).toEqual(["预览*", "编辑"]);
    // Writing in it is a choice, which the next chapter follows.
    await openFile("正文/第003章.md");
    await settle();
    await write("第三章");
    await openFile(first);
    expect(tabs()).toEqual(["预览", "编辑*"]);
  });

  it("shows an Agent's first draft of an empty chapter as rendered text once it is written", async () => {
    const { openFile, settle, stream, finish } = await open();
    await openFile("正文/第003章.md");
    await settle();
    const write = { path: "/books/demo/正文/第003章.md", content: "# 第三章\n\n雪。\n" };
    await stream(write);
    expect(tabs()).toEqual(["预览", "编辑*"]);
    page!.world.files["正文/第003章.md"] = write.content;
    await finish(write, true);
    expect(tabs()).toEqual(["预览*", "编辑"]);
  });

  it("offers no copy of structured data", async () => {
    const { openFile, click } = await open();
    await click(".oh-story-tree summary", "追踪");
    await openFile("追踪/_tracking-state.json");
    expect(page!.visibleText()).not.toContain("复制全文");
  });
});

describe("a whole manuscript as plain text", () => {
  it("drops the marks and keeps the words, the lines and the breaks between scenes", () => {
    expect(plainManuscript("---\nname: x\n---\n# 第一章 **雨**\r\n\r\n<!-- 伏笔 -->\n###1.\n\n　　他说：*走*。\n第二行[链接](https://a.cn)\n\n---\n\n> 信上写着`七`\n\n- 甲\n  - 乙\n\n3. 丙\n4. 丁\n\n![图](a.png)\n"))
      .toBe("第一章 雨\n\n1.\n\n　　他说：走。\n第二行链接\n\n\n\n信上写着七\n\n甲\n乙\n\n3. 丙\n4. 丁");
  });

  it("keeps the indent of the first paragraph and takes a spaced scene break for one", () => {
    expect(plainManuscript("\n　　他说。\n\n　　她没动。\n\n")).toBe("　　他说。\n\n　　她没动。");
    for (const line of ["* * *", "*  *  *", "- - -", "_ _ _ _", " ***"]) {
      expect(plainManuscript(`（未完待续）\n${line}\n下一节`), line).toBe("（未完待续）\n\n\n\n下一节");
      expect(plainManuscript(`- 甲\n${line}\n下一节`), line).toBe("甲\n\n\n\n下一节");
    }
    expect(plainManuscript("* 甲\n* 乙")).toBe("甲\n乙");
  });

  it("copies what is on screen, unsaved words included, and says so", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { openFile, click, write, find, settle } = await open();
    await openFile(first);
    await click(".oh-story-editor-tabs button", "编辑");
    await write("# 第一章\n\n**雪**下了一夜。\n");
    await click(".oh-document-copy");
    expect(writeText).toHaveBeenCalledExactlyOnceWith("第一章\n\n雪下了一夜。");
    expect(find(".oh-document-copy").textContent).toBe("已复制");
    await settle(2000);
    expect(find(".oh-document-copy").textContent).toBe("复制全文");
  });

  it("still copies where the browser has no clipboard, and admits it when nothing works", async () => {
    let copied: string | undefined;
    const execCommand = vi.fn(() => { copied = (document.activeElement as HTMLTextAreaElement).value; return true; });
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    const button = document.body.appendChild(document.createElement("button"));
    button.focus();
    expect(await copyText("全文")).toBe(true);
    expect(copied).toBe("全文");
    expect(document.activeElement).toBe(button);
    expect(document.querySelector("body > textarea")).toBeNull();
    execCommand.mockReturnValue(false);
    expect(await copyText("全文")).toBe(false);
    button.remove();
  });
});

/** DSH's Composer. */
function composer(initial = "") {
  let state = { draft: initial, phase: "plain", occurrences: [] as { source: string; ref: string }[] };
  const listeners = new Set<() => void>();
  const set = (next: Partial<typeof state>): void => { state = { ...state, ...next }; for (const listener of [...listeners]) listener(); };
  const insertQuote = vi.fn<(text: string, summary?: unknown) => boolean>((text) => { set({ draft: `${state.draft}\n\n${text.split("\n").map((line) => `> ${line}`).join("\n")}` }); return true; });
  const addReferences = vi.fn((added: readonly { source: string; ref: string }[]) => { set({ occurrences: [...state.occurrences, ...added], draft: `${state.draft}${added[0]!.ref}` }); return true; });
  const initialize = vi.fn((_binding: unknown, { prompt, whenDraftExists }: { prompt: string; whenDraftExists: string }): "applied" | "preserved" | "blocked" => {
    if (state.draft !== "" && whenDraftExists === "keep") return "preserved";
    set({ draft: state.draft === "" ? prompt : `${state.draft}\n\n${prompt}` });
    return "applied";
  });
  return {
    set, insertQuote, addReferences, initialize, draft: () => state.draft, listeners,
    conversation: { input: { requestDraftInitialization: initialize, for: () => ({ focus: vi.fn(), insertQuote, addReferences, state: { getSnapshot: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } } }) } }
  };
}
const discuss = async (): Promise<void> => { await page!.click(".oh-document-discuss"); await page!.settle(10); };

describe("讨论 with a passage selected", () => {
  it("quotes it after the file with the section it is from, once however often it is pressed", async () => {
    const chat = composer("帮我看看");
    const { openFile, surface } = await open({ conversation: chat.conversation });
    await openFile(first);
    const paragraph = [...surface()!.querySelectorAll(".oh-story-markdown p")].at(-1)!;
    act(() => { document.getSelection()!.selectAllChildren(paragraph); });
    await discuss();
    await discuss();
    expect(chat.addReferences).toHaveBeenCalledOnce();
    expect(chat.insertQuote).toHaveBeenCalledExactlyOnceWith("选自「2.」：\n他推开门。", { label: "选段", title: "2.", body: "他推开门。" });
    expect(chat.addReferences.mock.invocationCallOrder[0]).toBeLessThan(chat.insertQuote.mock.invocationCallOrder[0]!);
    expect(document.querySelector(".oh-story-context-fallback")).toBeNull();
  });

  it("quotes from the text box too, and only the file when nothing is selected", async () => {
    const chat = composer();
    const { openFile, click, find } = await open({ conversation: chat.conversation });
    await openFile(first);
    await click(".oh-story-editor-tabs button", "编辑");
    const box = find(".oh-story-editor textarea") as HTMLTextAreaElement;
    box.setSelectionRange(3, 3);
    await discuss();
    expect(chat.addReferences).toHaveBeenCalledOnce();
    expect(chat.insertQuote).not.toHaveBeenCalled();
    const at = box.value.indexOf("雨下");
    box.setSelectionRange(at, at + 5);
    await discuss();
    expect(chat.insertQuote).toHaveBeenCalledExactlyOnceWith("选自「第一章」：\n雨下了一夜", expect.anything());
  });

  it("keeps the passage in the card when DSH takes no quote", async () => {
    const chat = composer("写到一半");
    chat.insertQuote.mockReturnValue(false);
    const { openFile, surface, find } = await open({ conversation: chat.conversation });
    await openFile(first);
    act(() => { document.getSelection()!.selectAllChildren(surface()!.querySelector(".oh-story-markdown p")!); });
    await discuss();
    expect(find(".oh-story-context-fallback blockquote").textContent).toBe(`我想讨论「第001章」。文稿：${first}。请先和我讨论思路。\n\n> 选自「第一章」：\n> 雨下了一夜。`);
  });

  it("quotes what a drag took of the document when it ends below it", async () => {
    const chat = composer();
    const { openFile, surface, find } = await open({ conversation: chat.conversation });
    await openFile(first);
    const [, second] = surface()!.querySelectorAll(".oh-story-markdown p");
    act(() => { document.getSelection()!.setBaseAndExtent(second!.querySelector("span")!.firstChild!, 1, find(".oh-story-chapter-nav button", "上一章").lastChild!, 1); });
    await discuss();
    expect(chat.insertQuote).toHaveBeenCalledExactlyOnceWith("选自「2.」：\n推开门。", expect.anything());
  });

  it.each([
    ["narration.json", [{ start: 0, end: 2, narration: "雨下了一夜。" }, { start: 2, end: 5, narration: "他推开门。" }]],
    ["timeline.json", { schema_version: 3, sources: {}, video: [], audio: { narration: [{ id: "n1", at: 0, file: "n1.wav", duration: 2, text: "雨下了一夜。" }, { id: "n2", at: 2, file: "n2.wav", duration: 3, text: "他推开门。" }] } }]
  ])("quotes narration of %s from the segment read or edited last, by its number", async (name, content) => {
    const chat = composer();
    const narration = `video-recaps/rain/work/${name}`;
    const { click, find, settle } = await open({
      conversation: chat.conversation,
      files: { [narration]: JSON.stringify(content) },
      videos: [summarizeVideoProject("video-recaps/rain", [{ path: narration, bytes: 1, version: "1", kind: "text" }], name === "timeline.json" ? { timelines: [{ path: narration, value: content }] } : { narration: content })]
    });
    await settle();
    await click(".oh-video-tabs button", "文稿");
    await settle();
    const ask = async () => { await click(".oh-video-doc-actions button", "讨论"); await settle(10); };
    act(() => { document.getSelection()!.selectAllChildren(document.querySelectorAll(".oh-video-script-document p")[1]!); });
    await ask();
    expect(chat.insertQuote).toHaveBeenLastCalledWith("选自「第 2 段」：\n他推开门。", { label: "选段", title: "第 2 段", body: "他推开门。" });

    await click(".oh-video-doc-actions button", "编辑解说");
    const row = (index: number) => find(`textarea[data-row="${String(index)}"]`) as HTMLTextAreaElement;
    act(() => { row(1).focus(); row(1).setSelectionRange(0, 2); });
    act(() => { row(0).focus(); row(0).setSelectionRange(0, 3); });
    await ask();
    expect(chat.insertQuote).toHaveBeenLastCalledWith("选自「第 1 段」：\n雨下了", expect.anything());
  });

  it("takes no selection from outside the document", async () => {
    const { openFile, surface } = await open();
    await openFile(first);
    act(() => { document.getSelection()!.selectAllChildren(surface()!.querySelector(".oh-story-tree")!); });
    expect(selectedPassage(surface(), first)).toBeUndefined();
  });
});

describe("a topic the Composer had no room for", () => {
  const card = () => document.querySelector(".oh-story-context-fallback");
  const press = (label: string): Promise<void> => page!.click(".oh-story-context-fallback button", label);

  it("says why, and can be put after the draft that is there", async () => {
    const chat = composer("写到一半");
    chat.addReferences.mockReturnValue(false);
    const { openFile } = await open({ conversation: chat.conversation });
    await openFile(first);
    await discuss();
    expect(card()?.textContent).toContain("输入框里已有内容，所以没有自动填入。");
    await press("接在后面");
    expect(chat.draft()).toMatch(/^写到一半\n\n我想讨论「第001章」/u);
    expect(card()).toBeNull();
    chat.initialize.mockReturnValue("blocked");
    await discuss();
    await press("接在后面");
    expect(card()?.textContent).toContain("输入框现在不能填入");
  });

  it("goes away when the message is sent, not when sending fails or the draft is changed", async () => {
    const chat = composer("写到一半");
    chat.addReferences.mockReturnValue(false);
    const { openFile } = await open({ conversation: chat.conversation });
    await openFile(first);
    await discuss();
    const send = (accepted: boolean): void => { act(() => {
      chat.set({ phase: "sending" });
      chat.set({ phase: "plain", ...(accepted ? { draft: "" } : {}) });
    }); };
    send(false);
    act(() => { chat.set({ draft: "" }); chat.set({ draft: "重写" }); });
    expect(card()).not.toBeNull();
    send(true);
    expect(card()).toBeNull();
    expect(chat.listeners.size).toBe(0);
  });
});
