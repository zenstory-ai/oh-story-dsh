// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importChaptersStarter } from "../src/client/creative-starters.js";
import { zhI18n } from "./support/i18n.js";
import { openPage, pageWorld, type PageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const realFetch = globalThis.fetch;
let page: WorkbenchPage | undefined;
const open = async (over: Partial<PageWorld>): Promise<WorkbenchPage> => {
  page = await openPage(pageWorld(over), (ms) => vi.advanceTimersByTimeAsync(ms));
  // The listing, then the document and the book's length, each a request of its own.
  for (let round = 0; round < 3; round += 1) await page.settle();
  return page;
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
  globalThis.fetch = realFetch;
});

describe("chapters outside 正文", () => {
  it("are named in a novel without 正文, and taken over through a sentence the creator still sends", async () => {
    const send = vi.fn();
    const draft = vi.fn(() => "applied");
    const conversation = { send, input: { requestDraftInitialization: draft, for: () => ({ focus: () => undefined }) } };
    const shown = await open({ files: { "设定/人物.md": "# 人物\n" }, looseChapters: 3, conversation });
    expect(shown.visibleText()).toContain("文件夹里有 3 个章节文件还没收进「正文」，目录里看不到");
    await shown.click(".oh-notice-action", "让 AI 接管");
    await shown.settle();
    expect(draft).toHaveBeenCalledWith(expect.anything(), { prompt: importChaptersStarter(zhI18n, 3), whenDraftExists: "keep" });
    expect(send).not.toHaveBeenCalled();
  });

  it("are not mentioned once the novel has prose, and never open a workbench by themselves", async () => {
    const shown = await open({ files: { "正文/第1章.md": "雨" }, looseChapters: 3 });
    expect(shown.visibleText()).not.toContain("章节文件");
    await shown.close();
    page = undefined;
    const plain = await open({ cwd: "/code/app", looseChapters: 3 });
    expect(plain.surface()).toBeNull();
  });
});

describe("the length of a novel", () => {
  const files = { "正文/第一章.txt": "第一章\n\n    雨下了一夜。\n*她没有伞*", "正文/第二章.md": "# 第二章\n\n天亮了。", "大纲/大纲.md": "# 大纲\n\n雨" };

  it("counts a .txt chapter like any other, shows it as paragraphs, and adds the whole book", async () => {
    const shown = await open({ files, bookWords: { chapters: 2, words: 12_345, unread: 0 } });
    expect(shown.find(".oh-story-workspace-words").textContent).toBe("12 字全书 12,345 字");
    expect(shown.memory().selected).toBe("正文/第一章.txt");
    expect([...document.querySelectorAll(".oh-story-markdown > p")].map((line) => line.textContent)).toEqual(["第一章", "雨下了一夜。", "*她没有伞*"]);
    expect(shown.find(".oh-story-chapter-nav").textContent).toContain("第 1 / 2 章");
    const words = shown.find(".oh-story-workspace-words");
    words.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    await shown.settle(600);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("字数含标点，不含空格、换行和标题行。全书按已保存的 2 章合计");
  });

  it("leaves the book out when the Host cannot count it", async () => {
    const shown = await open({ files });
    expect(shown.find(".oh-story-workspace-words").textContent).toBe("12 字");
  });

  it("says beside the total which chapters are missing from it, and shows no total of nothing", async () => {
    const shown = await open({ files, bookWords: { chapters: 3, words: 1_200, unread: 2 } });
    expect(shown.find(".oh-story-workspace-words").textContent).toBe("12 字全书 1,200 字（2 章未计入）");
    await shown.close();
    page = undefined;
    const none = await open({ files, unreadable: new Set(["正文/第一章.txt", "正文/第二章.md"]), bookWords: { chapters: 2, words: 0, unread: 2 } });
    expect(none.visibleText()).toContain("这个文件暂时打不开");
    expect(document.querySelector(".oh-story-workspace-words")).toBeNull();
  });

  it("explains the count to the keyboard and to a tap as well", async () => {
    const shown = await open({ files });
    const words = shown.find("button.oh-story-workspace-words");
    const bubble = (): string | undefined => document.querySelector('[role="tooltip"]')?.textContent;
    const press = async (target: Element): Promise<void> => {
      target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      if (target instanceof HTMLElement) target.click();
      await shown.settle();
    };
    await press(words);
    expect(bubble()).toBe("字数含标点，不含空格、换行和标题行");
    expect(words.getAttribute("aria-describedby")).toBe(document.querySelector('[role="tooltip"]')?.id);
    await press(words);
    expect(bubble()).toBeUndefined();
    await press(words);
    await press(document.body);
    expect(bubble()).toBeUndefined();
    vi.spyOn(words, "matches").mockReturnValue(true);
    words.focus();
    await shown.settle();
    expect(bubble()).toBe("字数含标点，不含空格、换行和标题行");
  });
});
