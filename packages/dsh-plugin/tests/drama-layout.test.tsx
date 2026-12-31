// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { creativeWorkbenchKey, dramaChatKey } from "../src/client/workbench-presence.js";
import { openPage, pageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const storyboard = "剧集/EP001/分镜.md";
const realFetch = globalThis.fetch;
let page: WorkbenchPage;
/** A load of the page: the browser keeps only its site data. */
async function open(files: Record<string, string> = { [storyboard]: "## SHOT-EP001-001 · 门外停步\n- 时长：4s" }, cwd = "/books/demo"): Promise<void> {
  localStorage.setItem(creativeWorkbenchKey(cwd), "drama");
  page = await openPage(pageWorld({ files, cwd }), (ms) => vi.advanceTimersByTimeAsync(ms));
  await page.settle();
  await page.settle();
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.showPopover = () => undefined;
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(async () => {
  await page.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  globalThis.fetch = realFetch;
});

describe("对话 beside the drama workbench", () => {
  const chatOpen = (): string | null => page.find(".oh-drama-chat-toggle").getAttribute("aria-expanded");

  it("is as the creator left it after a reload, and in its own workspace only", async () => {
    await open();
    expect(chatOpen()).toBe("false");
    await page.click(".oh-drama-chat-toggle");
    await page.close();
    await open();
    expect(chatOpen()).toBe("true");
    await page.close();
    await open(undefined, "/books/other");
    expect(chatOpen()).toBe("false");
    await page.close();
    await open();
    await page.click(".oh-drama-chat-toggle");
    await page.close();
    await open();
    expect(chatOpen()).toBe("false");
  });

  it("is not remembered from a blank Session, which opens it by itself", async () => {
    const files = { "正文/第001章.md": "# 雨夜", [storyboard]: "## SHOT-EP001-001 · 门外停步" };
    page = await openPage(pageWorld({ files }), (ms) => vi.advanceTimersByTimeAsync(ms), { blank: true });
    await page.settle();
    expect(page.memory()).toMatchObject({ workbench: "story", dramaChatOpen: true });
    expect(localStorage.getItem(dramaChatKey("/books/demo"))).toBeNull();
    await page.click(".oh-workbench-switcher-trigger");
    await page.click('[role="menuitemradio"]', "短剧");
    expect(chatOpen()).toBe("true");
    expect(localStorage.getItem(dramaChatKey("/books/demo"))).toBeNull();
    await page.click(".oh-drama-chat-toggle");
    expect(localStorage.getItem(dramaChatKey("/books/demo"))).toBe("closed");
  });

  it("stays closed for the workspace when a blank Session on 小说 comes to 短剧 only after its first message", async () => {
    localStorage.setItem(dramaChatKey("/books/demo"), "closed");
    page = await openPage(pageWorld({ files: { "正文/第001章.md": "# 雨夜", [storyboard]: "## SHOT-EP001-001 · 门外停步" } }), (ms) => vi.advanceTimersByTimeAsync(ms), { blank: true });
    await page.settle();
    expect(page.memory()).toMatchObject({ workbench: "story", dramaChatOpen: true });
    await page.session({ blank: false });
    await page.click(".oh-workbench-switcher-trigger");
    await page.click('[role="menuitemradio"]', "短剧");
    expect(chatOpen()).toBe("true");
    expect(localStorage.getItem(dramaChatKey("/books/demo"))).toBe("closed");
  });
});

describe("the narrow drama switch", () => {
  const panes = (): (string | null)[][] => [...document.querySelectorAll('[aria-label="窄屏短剧工作台"] button')].map((button) => [button.textContent, button.getAttribute("aria-pressed")]);
  const press = (label: string): Promise<void> => page.click('[aria-label="窄屏短剧工作台"] button', label);

  it("holds 制作, 文稿 and 对话, and comes back from 对话 to the section that was open", async () => {
    await open();
    expect(panes()).toEqual([["制作", "true"], ["文稿", "false"], ["对话", "false"]]);
    await page.click('[role="tab"]', "分镜");
    await press("对话");
    expect(panes()).toEqual([["回到制作", null]]);
    await press("回到制作");
    expect(panes()).toEqual([["制作", "true"], ["文稿", "false"], ["对话", "false"]]);
    expect(page.memory().productionSection).toBe("shots");

    await press("文稿");
    await page.settle();
    await press("对话");
    expect(panes()).toEqual([["回到文稿", null]]);
    await press("回到文稿");
    expect(panes()).toEqual([["制作", "false"], ["文稿", "true"], ["对话", "false"]]);
    expect(page.memory().selected).toBe(storyboard);
  });

  it("offers no 文稿 while there is none", async () => {
    await open({ "正文/第001章.md": "# 雨夜" });
    await page.click(".oh-workbench-switcher-trigger");
    await page.click('[role="menuitemradio"]', "短剧");
    expect(panes()).toEqual([["制作", "true"], ["对话", "false"]]);
  });
});
