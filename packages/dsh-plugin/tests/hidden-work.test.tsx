// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openPage, pageWorld, type PageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const chapter = "正文/第001章.md";
const files = { [chapter]: "# 第一章\n\n雨下了一夜。\n", "剧集/EP001/剧本.md": "# 第一集" };

const realFetch = globalThis.fetch;
let page: WorkbenchPage;
const open = async (over: Partial<PageWorld> = {}): Promise<void> => {
  page = await openPage(pageWorld({ files: { ...files }, ...over }), (ms) => vi.advanceTimersByTimeAsync(ms));
  await page.settle();
  await page.settle();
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
  await page.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  globalThis.fetch = realFetch;
});

describe("DSH's 添加到对话 on a file while Chat is hidden", () => {
  /** DSH's Composer, and its file menu once opened on a row. */
  function dsh() {
    const listeners = new Set<() => void>();
    let occurrences: readonly object[] = [{ source: "reference", ref: "@/books/demo/大纲.md" }];
    const focus = vi.fn();
    const state = { getSnapshot: () => ({ occurrences }), subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    const bindings = { getTriggerProps: (target: () => unknown) => ({ tabIndex: 0, onContextMenu: () => { target(); } }) };
    return {
      focus,
      world: { conversation: { input: { requestDraftInitialization: vi.fn(), for: () => ({ focus, state }) } }, useContextMenu: () => bindings },
      openMenu: () => act(async () => { page.find(`button[data-file-path="${chapter}"]`).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }),
      add: () => act(async () => {
        occurrences = [...occurrences, { source: "reference", ref: `@/books/demo/${chapter}` }];
        for (const listener of [...listeners]) listener();
        await vi.advanceTimersByTimeAsync(0);
      })
    };
  }

  it("brings Chat on screen with the file, and the keyboard into the Composer", async () => {
    const { world, focus, openMenu, add } = dsh();
    await open(world);
    await page.openFile(chapter);
    await page.click(".oh-story-chat-toggle");
    expect(page.memory().storyChatOpen).toBe(false);
    await openMenu();
    expect(page.memory().storyChatOpen).toBe(false);
    await add();
    expect(page.memory()).toMatchObject({ storyChatOpen: true, storyPane: "chat", treeDrawerOpen: false });
    expect(focus).toHaveBeenCalledOnce();
  });

  it("stops waiting for the file once the workbench is closed", async () => {
    const { world, focus, openMenu, add } = dsh();
    await open(world);
    await page.click(".oh-story-chat-toggle");
    await openMenu();
    await page.click('button[aria-label="收起创作工作台"]');
    await add();
    expect(page.memory().storyChatOpen).toBe(false);
    expect(focus).not.toHaveBeenCalled();
  });

  it("leaves a hidden Chat alone when a file arrives without the menu", async () => {
    const { world, focus, add } = dsh();
    await open(world);
    await page.click(".oh-story-chat-toggle");
    await add();
    expect(page.memory().storyChatOpen).toBe(false);
    expect(focus).not.toHaveBeenCalled();
  });
});

describe("a Session DSH moves to another directory", () => {
  it("lists the new directory at once, also while nothing runs", async () => {
    await open();
    await page.project({ workingDirectory: "/books/demo" });
    page.world.files["正文/第002章.md"] = "# 第二章";
    expect(document.querySelector('button[data-file-path="正文/第002章.md"]')).toBeNull();
    await page.project({ workingDirectory: "/worktrees/demo" });
    expect(document.querySelector('button[data-file-path="正文/第002章.md"]')).not.toBeNull();
  });
});

describe("the save key with unsaved text", () => {
  const save = async (): Promise<boolean> => {
    const event = new KeyboardEvent("keydown", { key: "s", code: "KeyS", metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { document.body.dispatchEvent(event); await vi.advanceTimersByTimeAsync(50); });
    return event.defaultPrevented;
  };

  it("never opens the browser's save dialog, also while the text is in another document", async () => {
    await open();
    await page.openFile(chapter);
    expect(await save()).toBe(false);
    await page.click(".oh-story-editor-tabs button", "源码");
    await page.write("# 第一章\n\n改过了\n");
    await page.click(".oh-workbench-switcher-trigger");
    await page.click('[role^="menuitem"]', "短剧");
    expect(await save()).toBe(true);
    expect(page.memory().buffers[chapter]).toMatchObject({ content: "# 第一章\n\n改过了\n", source: "human" });
  });
});
