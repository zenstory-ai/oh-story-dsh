// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameDocumentEditor } from "../src/client/game-documents.js";
import { GamePreview } from "../src/client/game-preview.js";
import { GameStudio } from "../src/client/game-studio.js";
import type { GameProject } from "../src/client/game-workspace-types.js";
import type { GameWorkspaceTab } from "../src/client/game-workspace-types.js";
import type { WorkspacePayload } from "../src/client/use-workspace.js";
import { injectGamePreviewErrorBridge } from "../src/workspace-route.js";

const game = (version: string, over: Partial<GameProject> = {}): GameProject => ({
  id: "late", root: "game-adaptations/late", title: "末班来电", previewReady: true,
  previewUrl: "/oh-story/game-preview/token/index.html", previewVersion: version, ...over
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", () => new Promise(() => undefined));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const frame = (): HTMLIFrameElement | null => host.querySelector("iframe");
const build = (): string | null => frame() === null ? null : new URL(frame()!.src).searchParams.get("build");
const pass = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms); }); };
const say = (data: object): void => { act(() => { globalThis.dispatchEvent(new MessageEvent("message", { data, source: frame()!.contentWindow })); }); };
const missing = (name: string): void => {
  const address = `http://localhost/oh-story/game-preview/token/${name}`;
  say({ type: "oh-story:game-preview-error", message: `Resource failed to load: ${address}`, filename: address });
};
const clickInto = (): void => { act(() => { frame()!.focus(); globalThis.dispatchEvent(new Event("blur")); vi.advanceTimersByTime(1); }); };

describe("a game that is opened while it is still being made", () => {
  const onDiscuss = vi.fn();
  const show = (project: GameProject, over: { readonly visible?: boolean; readonly building?: boolean; readonly sessionRunning?: boolean } = {}): void => {
    act(() => { root.render(<GamePreview project={project} building={over.building ?? false} sessionRunning={over.sessionRunning ?? false} visible={over.visible ?? true} onDiscuss={onDiscuss} />); });
  };

  it("starts with the newest build when 试玩 is first opened", () => {
    show(game("1"), { visible: false });
    expect(frame()).toBeNull();
    show(game("2"), { visible: false });
    show(game("2"));
    expect(build()).toBe("2");
    expect(host.textContent).not.toContain("新的试玩版本已准备好");
  });

  it("replaces a build nobody played, with its errors, and says 正在更新 for files still to come", () => {
    show(game("1"), { sessionRunning: true });
    missing("styles.css");
    expect(host.textContent).toContain("正在更新");
    expect(host.textContent).not.toContain("游戏出错了");
    show(game("2"), { sessionRunning: true, building: true });
    pass(5_000);
    expect(build()).toBe("1");
    show(game("2"), { sessionRunning: true });
    pass(5_000);
    expect(build()).toBe("2");
    expect(host.textContent).not.toContain("载入新版本");
    show(game("2"));
    expect(host.textContent).not.toContain("styles.css");
  });

  it("names the missing file once nobody is working on it", () => {
    show(game("1"));
    missing("styles.css");
    expect(host.querySelector(".oh-game-runtime-error-copy")?.textContent).toBe("游戏出错了缺少 styles.css");
  });

  it("leaves a game the creator clicked into alone, until they ask for the new one", () => {
    show(game("1"));
    clickInto();
    show(game("2"));
    pass(60_000);
    expect(build()).toBe("1");
    const load = [...host.querySelectorAll("button")].find((button) => button.textContent === "载入新版本");
    act(() => { load!.click(); });
    expect(build()).toBe("2");
  });

  it("takes the scene on screen into 讨论试玩, or leaves the sentence open", () => {
    const discuss = (): void => { act(() => { host.querySelector<HTMLButtonElement>(".oh-game-discuss")!.click(); }); };
    show(game("1"));
    discuss();
    say({ type: "oh-story:game-preview-scene", scene: "抉择 3，\n 共 3 次。" });
    pass(1_000);
    expect(onDiscuss.mock.calls).toEqual([["我刚试玩了《末班来电》，走到这一幕：「抉择 3， 共 3 次」。想一起聊聊手感、节奏和接下来想调整的地方。"]]);
    onDiscuss.mockClear();
    discuss();
    pass(1_000);
    expect(onDiscuss).toHaveBeenCalledTimes(1);
    expect(onDiscuss.mock.calls[0]?.[0]).toMatch(/^我刚试玩了.*我走到：$/u);
  });

  it("answers from inside the game with what it announces, else its heading, and only to its own parent", () => {
    const script = /<script>(.*?)<\/script>/su.exec(injectGamePreviewErrorBridge("<head></head>"))![1]!;
    const posted: unknown[] = [];
    const listeners = new Map<string, (event: unknown) => void>();
    const parent = { postMessage: (data: unknown) => { posted.push(data); } };
    const view = { parent, addEventListener: (name: string, listener: (event: unknown) => void) => { listeners.set(name, listener); } };
    const page = document.implementation.createHTMLDocument();
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    // The bridge runs in the game's own page; this one stands in for it.
    new Function("window", "document", script)(view, page);
    const ask = (source: unknown = parent): void => { listeners.get("message")!({ source, data: { type: "oh-story:game-preview-scene-request" } }); };
    page.body.innerHTML = "<h1>末班来电</h1>";
    ask();
    page.body.innerHTML = '<h1>末班来电</h1><div aria-live="polite">抉择 3，共 3 次。</div>';
    ask();
    ask({});
    expect(posted).toEqual([{ type: "oh-story:game-preview-scene", scene: "末班来电" }, { type: "oh-story:game-preview-scene", scene: "抉择 3，共 3 次。" }]);
    vi.restoreAllMocks();
  });
});

describe("the game studio while the creator reads", () => {
  const editor: GameDocumentEditor = {
    selected: undefined, buffers: {}, mode: "preview", textareaRef: createRef<HTMLTextAreaElement>(), errors: {},
    onSelect: vi.fn(), onEdit: vi.fn(), onSave: vi.fn(), onMode: vi.fn(), onConflict: vi.fn(), onUndoConflict: vi.fn(), onDiscuss: vi.fn(), onDiscard: vi.fn(), onRememberPosition: vi.fn(), onRetry: vi.fn()
  };
  const onGameTab = vi.fn();
  const show = (project: GameProject, tab: GameWorkspaceTab, building = false, sessionRunning = true): void => {
    const workspace: WorkspacePayload = { cwd: "/w", files: [], games: [project], videos: [], metadataErrors: [] };
    act(() => { root.render(<GameStudio workspace={workspace} building={building} sessionRunning={sessionRunning} gameTab={tab} gameProjectId={project.id} hidden={false}
      onGameTab={onGameTab} onGameProject={vi.fn()} paneId="pane" onWorkbench={vi.fn()} workbenchModes={["game"]} onWorkbenchSettings={vi.fn()} onCollapse={vi.fn()}
      onRefresh={vi.fn()} editor={editor} chatOpen onChatOpen={vi.fn()} onContinueInChat={vi.fn()} />); });
  };

  it("says 可以试玩了 when the game becomes playable behind 文稿, until 试玩 is opened", () => {
    const unplayable = game("0", { previewReady: false, previewUrl: undefined });
    show(unplayable, "design", true);
    expect(host.textContent).toContain("正在制作画面与玩法");
    expect(host.textContent).not.toContain("可以试玩了");
    show(game("1"), "design");
    expect(host.textContent).toContain("可以试玩了");
    act(() => { [...host.querySelectorAll("button")].find((button) => button.textContent === "去试玩")!.click(); });
    expect(onGameTab).toHaveBeenLastCalledWith("preview");
    show(game("1"), "preview");
    show(game("1"), "design");
    expect(host.textContent).not.toContain("可以试玩了");
    // The tabs keep their names.
    expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(["试玩", "文稿"]);
  });

  it("waits with 可以试玩了 until the files the page loads are there, and says it once", () => {
    show(game("0", { previewReady: false, previewUrl: undefined }), "design");
    show(game("1", { previewUnfinished: true }), "design", false, false);
    expect(host.textContent).not.toContain("可以试玩了");
    expect(host.textContent).not.toContain("第一版已经做好");
    show(game("2"), "design", false, false);
    expect(host.textContent).toContain("可以试玩了第一版已经做好。");
    show(game("2"), "preview");
    // The page of a later version names a file that is still to come.
    show(game("3", { previewUnfinished: true }), "design");
    show(game("4"), "design");
    expect(host.textContent).not.toContain("可以试玩了");
  });

  it("says the work goes on when a later version still misses a file after 可以试玩了 was shown", () => {
    const shown = () => [host.textContent?.includes("可以试玩了"), host.querySelector(".oh-game-making") !== null];
    show(game("1", { previewUnfinished: true }), "design", true);
    expect(shown()).toEqual([false, true]);
    show(game("2"), "design");
    expect(shown()).toEqual([true, false]);
    show(game("3", { previewUnfinished: true }), "design");
    expect(shown()).toEqual([false, true]);
    show(game("4"), "design");
    expect(shown()).toEqual([true, false]);
  });

  it("keeps the line about the work in place between two writes, until the Session stops", () => {
    show(game("1"), "design");
    expect(host.querySelector(".oh-game-making")).toBeNull();
    show(game("1"), "design", true);
    const line = host.querySelector(".oh-game-making");
    expect(line).not.toBeNull();
    show(game("2"), "design");
    show(game("2"), "design", true);
    expect(host.querySelector(".oh-game-making")).toBe(line);
    show(game("2"), "design", false, false);
    expect(host.querySelector(".oh-game-making")).toBeNull();
  });

  it("says nothing about a game that was playable all along", () => {
    show(game("1"), "design");
    expect(host.textContent).not.toContain("可以试玩了");
  });
});
