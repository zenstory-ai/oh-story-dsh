// @vitest-environment jsdom
import { act, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNED } from "../src/client/dsh-dom-contract.js";
import type { WorkbenchMode } from "../src/client/file-activity.js";
import { ColumnHandles } from "../src/client/workbench-column-resize.js";
import { columnLayout, WorkbenchColumns, type ColumnRequest } from "../src/client/workbench-columns.js";
import { useWorkbenchLayout, type WorkbenchLayout } from "../src/client/workbench-layout.js";
import { createWorkbenchStore, type WorkbenchActions, type WorkbenchMemory, type WorkbenchStore } from "../src/client/workbench-memory.js";
import { useOfficialFileLinks } from "../src/client/workbench-navigation.js";
import { useWorkbenchPanes, type WorkbenchPanes } from "../src/client/workbench-panes.js";
import { CompactPaneSwitch } from "../src/client/workbench-toolbars.js";
import type { WorkspacePayload } from "../src/client/use-workspace.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));

const roots: Root[] = [];
let observers: (() => void)[] = [];
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  observers = [];
  vi.stubGlobal("ResizeObserver", class {
    private readonly notify: () => void;
    constructor(callback: () => void) { this.notify = callback; observers.push(this.notify); }
    observe() { /* Tests report sizes themselves. */ }
    disconnect() { observers = observers.filter((item) => item !== this.notify); }
  });
});
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount(node: ReactNode): HTMLElement {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  roots.push(root);
  act(() => { root.render(node); });
  return host;
}

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: vi.fn((key: string, value: string) => { values.set(key, value); }) };
}

const story = (over: Partial<ColumnRequest> = {}): ColumnRequest => ({ width: 1153, workbench: "story", treeOpen: true, chatOpen: true, ...over });

describe("workbench columns", () => {
  it("never leaves the tree under 180px, the document under 320px or Chat under 360px", () => {
    for (let width = 400; width <= 2200; width += 1) {
      for (const preferred of [{}, { tree: 900, chat: 900 }, { tree: 1, chat: 1 }]) {
        const { compact, tree, chat } = columnLayout(story({ width }), preferred);
        expect(compact).toBe(width < 720);
        if (compact) { expect([tree, chat]).toEqual([undefined, undefined]); continue; }
        if (tree !== undefined) expect(tree.width).toBeGreaterThanOrEqual(180);
        expect(chat!.width).toBeGreaterThanOrEqual(360);
        expect(width - (tree?.width ?? 0) - chat!.width).toBeGreaterThanOrEqual(320);
        for (const column of [tree, chat]) if (column !== undefined) expect(column.width).toBeLessThanOrEqual(column.max);
      }
    }
  });

  it("turns the tree into a drawer where three columns do not fit", () => {
    expect(columnLayout(story({ width: 859 }), {})).toMatchObject({ drawer: true, compact: false });
    expect(columnLayout(story({ width: 859 }), {}).tree).toBeUndefined();
    expect(columnLayout(story({ width: 860 }), {}).tree?.width).toBe(180);
    expect(columnLayout(story({ width: 737, chatOpen: false }), {})).toMatchObject({ drawer: false, tree: { width: 216 } });
  });

  it("keeps the widths in this browser and drops a damaged record", () => {
    const storage = memoryStorage();
    const columns = new WorkbenchColumns(storage);
    columns.arrange(story());
    columns.resize("tree", 296);
    expect(storage.setItem).not.toHaveBeenCalled();
    columns.save();
    expect(new WorkbenchColumns(storage).arrange(story()).tree?.width).toBe(296);
    for (const damaged of ["{", "null", '{"tree":"wide"}']) {
      expect(new WorkbenchColumns(memoryStorage({ "oh-story.columns": damaged })).arrange(story()).tree?.width).toBe(216);
    }
  });
});

describe("column handles", () => {
  const handles = () => {
    const storage = memoryStorage();
    const columns = new WorkbenchColumns(storage);
    columns.arrange(story());
    const host = mount(<ColumnHandles columns={columns} />);
    const handle = (label: string) => host.querySelector<HTMLElement>(`[role="separator"][aria-label="${label}"]`)!;
    for (const element of host.querySelectorAll<HTMLElement>("[role=separator]")) element.setPointerCapture = vi.fn();
    const now = (label: string) => Number(handle(label).getAttribute("aria-valuenow"));
    const pointer = (label: string, type: string, clientX = 0) => {
      act(() => { handle(label).dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientX }), { pointerId: 1 })); });
    };
    const key = (label: string, name: string) => { act(() => { handle(label).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); };
    return { storage, columns, host, handle, now, pointer, key };
  };

  it("widens the tree by the distance dragged and saves once, on release", () => {
    const { storage, now, pointer } = handles();
    pointer("调整目录宽度", "pointerdown", 500);
    pointer("调整目录宽度", "pointermove", 540);
    pointer("调整目录宽度", "pointermove", 580);
    expect(now("调整目录宽度")).toBe(296);
    expect(storage.setItem).not.toHaveBeenCalled();
    pointer("调整目录宽度", "lostpointercapture");
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    pointer("调整目录宽度", "pointermove", 700);
    expect(now("调整目录宽度")).toBe(296);
  });

  it("does not take a press without movement for a choice", () => {
    const { storage, pointer } = handles();
    pointer("调整对话宽度", "pointerdown", 500);
    pointer("调整对话宽度", "pointermove", 500);
    pointer("调整对话宽度", "lostpointercapture");
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("moves the edge the way the arrow points, and to its limits with Home and End", () => {
    const { now, key, handle } = handles();
    key("调整目录宽度", "ArrowRight");
    expect(now("调整目录宽度")).toBe(232);
    key("调整对话宽度", "ArrowRight");
    expect(now("调整对话宽度")).toBe(445);
    key("调整目录宽度", "Home");
    expect(now("调整目录宽度")).toBe(180);
    key("调整目录宽度", "End");
    expect(now("调整目录宽度")).toBe(Number(handle("调整目录宽度").getAttribute("aria-valuemax")));
    expect(1153 - now("调整目录宽度") - now("调整对话宽度")).toBe(320);
  });

  it("goes back to the default width on a double click", () => {
    const { storage, now, key, handle } = handles();
    key("调整目录宽度", "End");
    act(() => { handle("调整目录宽度").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(now("调整目录宽度")).toBe(216);
    expect(storage.setItem).toHaveBeenLastCalledWith("oh-story.columns", "{}");
  });

  it("offers no handle for a column that is not beside the document", () => {
    const { columns, host } = handles();
    act(() => { columns.arrange(story({ width: 737 })); });
    expect([...host.querySelectorAll("[role=separator]")].map((item) => item.getAttribute("aria-label"))).toEqual(["调整对话宽度"]);
    act(() => { columns.arrange(story({ width: 500 })); });
    expect(host.querySelector("[role=separator]")).toBeNull();
  });
});

/** The layout and pane hooks on a scrollport whose width the test sets. */
function workbench(mode: WorkbenchMode, initial: Partial<WorkbenchMemory> = {}, startWidth = 1153, workbenchModes: readonly WorkbenchMode[] = ["story", "drama", "game", "video"]) {
  const definition = createWorkbenchStore() as unknown as { init: () => WorkbenchMemory; actions: Record<string, (draft: WorkbenchMemory, ...args: unknown[]) => void> };
  let memory: WorkbenchMemory = { ...definition.init(), workbench: mode, ...initial };
  const listeners = new Set<() => void>();
  const actions = Object.fromEntries(Object.entries(definition.actions).map(([name, action]) => [name, (...args: unknown[]) => {
    memory = { ...memory };
    action(memory, ...args);
    for (const listener of [...listeners]) listener();
  }])) as unknown as WorkbenchActions;
  const useStore = ((select: (value: WorkbenchMemory) => unknown) => useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => select(memory)
  )) as unknown as WorkbenchStore;
  const content = document.body.appendChild(document.createElement("div"));
  content.setAttribute("data-conversation-content", "");
  content.innerHTML = '<div></div><i data-width-handle="left"></i><i data-width-handle="right"></i>';
  const scroller = content.firstElementChild as HTMLElement;
  scroller.innerHTML = '<div><button title="打开 剧集/EP001/剧本.md"></button><div class="oh-story-split-surface"><div class="oh-game-mobile-switcher"></div><textarea></textarea></div></div>';
  let width = startWidth;
  Object.defineProperty(scroller, "clientWidth", { get: () => width });
  const target = scroller.firstElementChild as HTMLElement;
  const columns = new WorkbenchColumns(undefined);
  const workspace = { cwd: "/book", files: [{ path: "正文/第001章.md" }, { path: "剧集/EP001/剧本.md" }] } as unknown as WorkspacePayload;
  const seen: { layout?: WorkbenchLayout; panes?: WorkbenchPanes } = {};
  const activities: [] = [];
  const revealPath = vi.fn();
  function Probe({ open }: { readonly open: boolean }) {
    const layout = useWorkbenchLayout({ target, open, workbench: mode, workspace, opening: false, activities, columns, useStore, actions });
    seen.layout = layout;
    seen.panes = useWorkbenchPanes({ workbench: mode, compactLayout: layout.compact, treeDrawer: layout.drawer, useStore, actions });
    const surfaceRef = useRef(target.querySelector<HTMLElement>(".oh-story-split-surface"));
    useOfficialFileLinks({ surfaceRef, enabled: true, workspace, workbenchModes, compactLayout: layout.compact, revealPath, actions });
    return null;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  roots.push(root);
  act(() => { root.render(<Probe open />); });
  return {
    scroller, target, revealPath,
    memory: () => memory,
    panes: () => seen.panes!,
    shown: () => scroller.dataset.ohPanes,
    tree: () => scroller.dataset.ohStoryTree,
    /** A DSH sidebar takes or returns room, or the window does. */
    resize: (next: number, by: "sidebar" | "window" = "sidebar") => {
      act(() => {
        if (by === "window") globalThis.dispatchEvent(new Event("resize"));
        width = next;
        for (const notify of [...observers]) notify();
      });
    },
    close: () => { act(() => { root.render(<Probe open={false} />); }); }
  };
}

const chatOpenIn: Readonly<Record<WorkbenchMode, Partial<WorkbenchMemory>>> = {
  story: { storyChatOpen: true }, drama: { dramaChatOpen: true }, game: { gameChatOpen: true }, video: { videoChatOpen: true }
};

describe("Chat beside a DSH sidebar", () => {
  it.each(["story", "drama", "game", "video"] as const)("shows Chat in %s while a sidebar takes the room, then the work again", (mode) => {
    const page = workbench(mode, chatOpenIn[mode]);
    expect(page.shown()).toBe("both");
    page.resize(505);
    expect(page.shown()).toBe("chat");
    expect(page.panes().chatVisible).toBe(true);
    page.resize(1153);
    expect(page.shown()).toBe("both");
    expect(page.panes().compactPane).toBe("studio");
  });

  it("keeps the work on screen in a narrow window, while the creator types, and where Chat was closed", () => {
    const narrowed = workbench("story");
    narrowed.resize(505, "window");
    expect(narrowed.shown()).toBe("studio");

    const typing = workbench("story");
    typing.target.querySelector("textarea")!.focus();
    typing.resize(505);
    expect(typing.shown()).toBe("studio");

    // Pressing DSH's sidebar button takes the focus out of the text first.
    typing.target.querySelector("textarea")!.blur();
    const editing = workbench("story", { selected: "正文/第001章.md", editorMode: "source" });
    editing.resize(505);
    expect(editing.shown()).toBe("studio");
    const unsaved = workbench("story", { selected: "正文/第001章.md", buffers: { "正文/第001章.md": { content: "雨停了", saved: "雨", version: "1", source: "human" } } });
    unsaved.resize(505);
    expect(unsaved.shown()).toBe("studio");

    // Looking at a record that has no 预览 is not editing it.
    const record = workbench("story", { selected: "追踪/_tracking-state.json", editorMode: "source" });
    record.resize(505);
    expect(record.shown()).toBe("chat");

    // Chat was the pane of an earlier narrow layout.
    const returned = workbench("story", { selected: "正文/第001章.md", editorMode: "source", storyPane: "chat" });
    returned.resize(505, "window");
    expect(returned.shown()).toBe("studio");

    const alone = workbench("drama", { dramaChatOpen: false });
    alone.resize(505);
    expect(alone.shown()).toBe("studio");
    expect(alone.memory().dramaChatOpen).toBe(false);
  });

  it("shows Chat over a document that is off screen, and keeps it under a message being written", () => {
    const playing = workbench("game", { gameChatOpen: true, gameTab: "preview", editorMode: "source" });
    playing.resize(505);
    expect(playing.shown()).toBe("chat");

    const writing = workbench("story", { selected: "正文/第001章.md", editorMode: "source", storyPane: "chat" });
    const seat = writing.scroller.appendChild(document.createElement("div"));
    seat.setAttribute("data-composer-seat", "");
    seat.appendChild(document.createElement("textarea")).focus();
    writing.resize(505, "window");
    expect(writing.shown()).toBe("chat");
  });

  it("opens in a narrow place on the work", () => {
    const page = workbench("story", {}, 505);
    expect(page.shown()).toBe("studio");
    page.close();
    expect(page.scroller.dataset.ohPanes).toBeUndefined();
    expect(page.scroller.style.getPropertyValue("--oh-story-chat-width")).toBe("");
  });

  it("puts away DSH's column width strips while it is open, and gives them back", () => {
    const page = workbench("story");
    const strips = () => [...document.querySelectorAll("[data-width-handle]")].map((strip) => strip.hasAttribute(OWNED.widthHandle));
    expect(strips()).toEqual([true, true]);
    page.close();
    expect(strips()).toEqual([false, false]);
  });

  it("brings the document forward when its link is pressed in a Chat that fills the surface", () => {
    const page = workbench("drama", { dramaChatOpen: true, dramaCompactPane: "chat" }, 505);
    act(() => { page.target.querySelector("button")!.click(); });
    expect(page.revealPath).toHaveBeenCalledWith("剧集/EP001/剧本.md");
    expect(page.shown()).toBe("studio");
    expect(page.memory().dramaChatOpen).toBe(true);
  });

  it("leaves the link of a hidden workbench to DSH", () => {
    const page = workbench("story", {}, undefined, ["story"]);
    const opened = vi.fn();
    const link = page.target.querySelector("button")!;
    link.addEventListener("click", opened);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => { link.dispatchEvent(click); });
    expect(opened).toHaveBeenCalledOnce();
    expect(click.defaultPrevented).toBe(false);
    expect(page.revealPath).not.toHaveBeenCalled();
  });
});

describe("narrow drama", () => {
  it("switches between the work and Chat like the other workbenches", () => {
    const onPane = vi.fn();
    const host = mount(<CompactPaneSwitch workbench="drama" compactPane="studio" studioId="drama" onPane={onPane} />);
    expect(host.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("窄屏短剧工作台");
    expect([...host.querySelectorAll("button")].map((button) => [button.textContent, button.getAttribute("aria-pressed")])).toEqual([["制作", "true"], ["对话", "false"]]);

    host.querySelectorAll("button")[1]!.click();
    expect(onPane).toHaveBeenLastCalledWith("chat");

    const page = workbench("drama", { dramaChatOpen: false }, 505);
    act(() => { page.panes().selectCompactPane("chat"); });
    expect(page.shown()).toBe("chat");
    act(() => { page.panes().selectCompactPane("studio"); });
    expect(page.shown()).toBe("studio");
  });

  it.each([["story", "回到文稿"], ["drama", "回到制作"], ["game", "回到制作"], ["video", "回到制作"]] as const)("offers only the way back beside Chat in %s, and keeps the keyboard on it", (mode, back) => {
    const host = mount(null);
    const root = createRoot(host.appendChild(document.createElement("div")));
    roots.push(root);
    const onPane = vi.fn();
    const show = (pane: "studio" | "chat") => { act(() => { root.render(<CompactPaneSwitch workbench={mode} compactPane={pane} studioId="studio" onPane={onPane} />); }); };
    show("studio");
    const chat = host.querySelectorAll("button")[1]!;
    chat.focus();
    show("chat");
    expect([...host.querySelectorAll("button")].map((button) => button.textContent)).toEqual([back]);
    expect(document.activeElement?.textContent).toBe(back);
    host.querySelector("button")!.click();
    expect(onPane).toHaveBeenLastCalledWith("studio");
  });

  it("closes the tree column without leaving it over the document when it no longer fits", () => {
    const page = workbench("drama", { dramaFilesOpen: true, dramaChatOpen: true });
    expect(page.tree()).toBe("column");
    page.resize(760);
    expect(page.tree()).toBe("closed");
    act(() => { page.panes().toggleTree(); });
    expect(page.tree()).toBe("drawer");
    page.resize(1153);
    expect(page.tree()).toBe("column");
  });
});

describe("the pane switch over the toolbar", () => {
  it("publishes its width, which the toolbar keeps clear of, as it changes with the language", () => {
    const page = workbench("drama", {}, 600);
    const pane = page.scroller.querySelector(".oh-game-mobile-switcher")!;
    const room = (): string => page.scroller.style.getPropertyValue("--oh-pane-switch-width");
    // Beside no layout engine the switch has no width; the stylesheet has a default for that.
    expect(room()).toBe("");
    let width = 154;
    pane.getBoundingClientRect = () => ({ width, height: 32 }) as DOMRect;
    page.resize(600);
    expect(room()).toBe("154px");
    width = 215.4;
    page.resize(600);
    expect(room()).toBe("216px");
    // Side by side there is no switch, and where Chat fills the surface it is a row of its own.
    page.resize(1153);
    expect(room()).toBe("");
    page.resize(600);
    act(() => { page.panes().selectCompactPane("chat"); });
    expect(page.shown()).toBe("chat");
    expect(room()).toBe("");
    page.close();
    expect(room()).toBe("");
  });
});
