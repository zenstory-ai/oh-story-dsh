// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ClientRuntimeContext, createClientRuntime, type ClientRuntime, type DshNotifications } from "../src/client/client-runtime.js";
import {
  COMPOSER_SEAT,
  CONVERSATION_CONTENT,
  CONVERSATION_SCROLL,
  findSessionSlot,
  isMainConversation,
  moduleStylesheet,
  widthHandlesOf
} from "../src/client/dsh-dom-contract.js";
import { CREATIVE_STARTERS, IMPORT_STARTER, importChaptersStarter } from "../src/client/creative-starters.js";
import { CHINESE } from "../src/client/i18n.js";
import { DramaProductionView, SequenceBoard } from "../src/client/drama-production-view.js";
import { parseEpisodeProduction } from "../src/client/drama-production.js";
import { HeroWelcomeFrame } from "../src/client/hero-welcome-frame.js";
import type { GameDocumentEditor } from "../src/client/game-documents.js";
import { parseSkillShadowReport, SkillShadowNotice } from "../src/client/skill-shadow-banner.js";
import { timelineNarrationRange } from "../src/client/timeline-lines.js";
import { VideoDocuments, type VideoEditTarget } from "../src/client/video-documents.js";
import { VideoStudio, type VideoProject } from "../src/client/video-studio.js";
import { ArrowLeftIcon, ArrowRightIcon, BookSparkIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, ClapperIcon, CloseIcon, ExitFullscreenIcon, FullscreenIcon, MinusIcon, PanelRightIcon, PlayIcon, PlusIcon, RefreshIcon, SearchIcon, SettingsIcon, SidebarIcon } from "../src/client/workbench-icons.js";
import { WorkbenchModeTabs } from "../src/client/workbench-mode-tabs.js";
import { WorkbenchSelect } from "../src/client/workbench-select.js";
import { projectVideoNarrative } from "../src/video-narrative.js";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom implements no CSS namespace; the browser's CSS.escape is all the helpers use.
  if (typeof globalThis.CSS === "undefined") {
    (globalThis as { CSS?: unknown }).CSS = { escape: (value: string) => value.replace(/["\\]/gu, "\\$&") };
  }
});

const roots: Root[] = [];
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A Conversation body the way DSH renders it, with the hero frame mounted inside. */
function conversation(sessionId: string, runtime: ClientRuntime): HTMLElement {
  const content = document.createElement("div");
  content.setAttribute(CONVERSATION_CONTENT.slice(1, -1), "");
  content.setAttribute("data-conversation-session", sessionId);
  document.body.append(content);
  const root = createRoot(content);
  roots.push(root);
  act(() => {
    root.render(<ClientRuntimeContext.Provider value={runtime}><HeroWelcomeFrame hero><p>chat</p></HeroWelcomeFrame></ClientRuntimeContext.Provider>);
  });
  return content;
}

describe("DSH's column width strips", () => {
  it("finds those of the scrollport's own Conversation, which mount outside the scrollport", () => {
    const body = `<div data-conversation-content><div><div data-conversation-scroll></div></div><div><i data-width-handle="left"></i><i data-width-handle="right"></i></div></div>`;
    document.body.innerHTML = body + body;
    const [first, second] = document.querySelectorAll(CONVERSATION_SCROLL);
    expect(widthHandlesOf(first!).map((handle) => handle.getAttribute("data-width-handle"))).toEqual(["left", "right"]);
    expect(widthHandlesOf(second!)).not.toContain(widthHandlesOf(first!)[0]);
    expect(widthHandlesOf(document.createElement("div"))).toEqual([]);
  });
});

describe("apply-scoped client runtime", () => {
  it("suppresses the welcome guide only in the Session that asked for it", () => {
    const runtime = createClientRuntime();
    runtime.welcome.connectHost({ get: () => true, subscribe: () => () => undefined });
    // Session A has creative work (its workbench suppresses the guide); Session B is a blank home.
    runtime.heroWelcome.set("session-a", { suppress: true });
    runtime.heroWelcome.set("session-b", { suppress: false });
    const a = conversation("session-a", runtime);
    const b = conversation("session-b", runtime);
    expect(a.querySelector(".oh-story-welcome")).toBeNull();
    expect(b.querySelector(".oh-story-welcome")).not.toBeNull();
    // A Session that later suppresses hides only its own guide.
    act(() => { runtime.heroWelcome.set("session-b", { suppress: true }); });
    expect(b.querySelector(".oh-story-welcome")).toBeNull();
    act(() => { runtime.heroWelcome.set("session-a", { suppress: false }); });
    expect(a.querySelector(".oh-story-welcome")).not.toBeNull();
  });

  it("gives every plugin instance its own state", () => {
    const first = createClientRuntime();
    const second = createClientRuntime();
    first.heroWelcome.set("s", { suppress: true });
    expect(second.heroWelcome.get("s").suppress).toBe(false);
    expect(first.welcome).not.toBe(second.welcome);
    expect(first.workbenchModes).not.toBe(second.workbenchModes);
  });

  it("refuses to render outside its runtime", () => {
    expect(() => renderToStaticMarkup(<HeroWelcomeFrame hero />)).toThrow(/outside its plugin runtime/u);
  });
});

describe("DSH DOM ledger helpers", () => {
  function body(html: string): void { document.body.innerHTML = html; }

  it("finds the main Conversation by its documented variant", () => {
    body(`
      <div data-conversation-content data-conversation-variant="embedded" data-conversation-session="s1"><div data-conversation-scroll><div data-slot="conversation.session" id="embedded"></div></div></div>
      <div data-conversation-content data-conversation-variant="main" data-conversation-session="s1"><div data-conversation-scroll><div data-slot="conversation.session" id="main"></div></div></div>`);
    const contents = [...document.querySelectorAll(CONVERSATION_CONTENT)];
    expect(contents.map(isMainConversation)).toEqual([false, true]);
    expect(findSessionSlot(document, "s1")?.id).toBe("main");
    expect(findSessionSlot(document, "other")).toBeUndefined();
    expect(document.querySelector(CONVERSATION_SCROLL)).not.toBeNull();
  });

  it("focuses workbench tabs through a plugin-owned marker, not their label text", () => {
    const html = renderToStaticMarkup(<WorkbenchModeTabs className="x" current="story" onSelect={() => undefined} />);
    expect(html).toContain("data-oh-story-mode-tabs");
  });

  it("draws 16px chrome icons in DSH's two stroke weights, never as raw Unicode glyphs", () => {
    const strokes: readonly (readonly [string, readonly React.ReactElement[]])[] = [
      ["1.3", [<RefreshIcon key="refresh" />, <SettingsIcon key="settings" />, <SidebarIcon key="sidebar" />, <PanelRightIcon key="panel-right" />, <ArrowLeftIcon key="arrow-left" />, <ArrowRightIcon key="arrow-right" />, <PlusIcon key="plus" />, <MinusIcon key="minus" />, <PlayIcon key="play" />, <SearchIcon key="search" />, <FullscreenIcon key="fullscreen" />, <ExitFullscreenIcon key="exit-fullscreen" />]],
      ["1", [<CloseIcon key="close" />, <ChevronDownIcon key="chevron-down" size={16} />, <ChevronUpIcon key="chevron-up" size={16} />, <ChevronRightIcon key="chevron-right" size={16} />, <CheckIcon key="check" size={16} />]]
    ];
    for (const [stroke, icons] of strokes) {
      for (const icon of icons) {
        const html = renderToStaticMarkup(icon);
        expect(html).toContain(`<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="oh-icon"`);
      }
    }
    for (const emblem of [<BookSparkIcon key="book-spark" />, <ClapperIcon key="clapper" />]) {
      expect(renderToStaticMarkup(emblem)).toMatch(/^<svg[^>]*stroke="currentColor"[^>]*aria-hidden="true"/u);
    }
    const panelRightHtml = renderToStaticMarkup(<PanelRightIcon />);
    expect(panelRightHtml).toContain('d="M9.75 2.75v10.5"');
    const bookSparkHtml = renderToStaticMarkup(<BookSparkIcon />);
    expect(bookSparkHtml).toContain('width="24"');
    expect(bookSparkHtml).toContain('height="24"');
  });

  it("enforces symmetrical 目录/对话 panel toggles and minimal single-CTA Novel & Game empty states", () => {
    const client = resolve(dirname(fileURLToPath(import.meta.url)), "../src/client");
    const indexSource = ["creative-workbench.tsx", "game-preview.tsx", "game-studio.tsx", "toolbar-buttons.tsx", "workbench-states.tsx", "workbench-toolbars.tsx", "locales/shell.ts", "locales/game.ts"].map((file) => readFileSync(resolve(client, file), "utf8")).join("\n");
    expect(indexSource).toContain('<PanelRightIcon size={15} /><span>{t("shared.chat")}</span>');
    expect(indexSource).toContain('<SidebarIcon size={15} /><span>{t("shell.tree")}</span>');
    expect(indexSource).not.toContain(">Chat</button>");
    expect(indexSource).not.toContain(">文稿目录</button>");
    expect(indexSource).not.toContain("当前工作区还没有小说文件");
    expect(indexSource).toContain('className="oh-story-create-empty"');
    expect(indexSource).toContain('className="oh-story-create-icon"');
    expect(indexSource).toContain('className="oh-story-create-primary"');
    expect(indexSource).not.toContain("oh-story-create-starters");
    expect(indexSource).toContain('className="oh-game-create-icon"');
    expect(indexSource).not.toContain(">◫<");
    expect(indexSource).toContain('const headerHidden = dramaCanvasActive || selected === undefined || pending;');
  });

  it("renders WorkbenchSelect as an accessible popover combobox with groups, trailing action, keyboard nav, and Escape dismissal", () => {
    const onChange = vi.fn();
    const onCreate = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    act(() => {
      root.render(<WorkbenchSelect
        ariaLabel="游戏项目"
        value="g1"
        options={[{ value: "", label: "新建游戏想法" }]}
        groups={[{ label: "我的项目", options: [{ value: "g1", label: "雨夜书店" }, { value: "g2", label: "深海信号" }] }]}
        trailingAction={{ value: "__create__", label: "+ 新建项目", onSelect: onCreate }}
        onChange={onChange}
      />);
    });

    const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(trigger).not.toBeNull();
    expect(trigger.getAttribute("aria-label")).toBe("游戏项目");
    expect(trigger.getAttribute("aria-haspopup")).toBe("listbox");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("data-value")).toBe("g1");
    expect(trigger.querySelector(".oh-select-label")?.textContent).toBe("雨夜书店");

    act(() => { trigger.click(); });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const listbox = host.querySelector<HTMLElement>('[role="listbox"]');
    expect(listbox).not.toBeNull();
    const options = [...listbox!.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options.map((item) => item.getAttribute("data-value"))).toEqual(["", "g1", "g2", "__create__"]);
    expect(options[1]?.getAttribute("aria-selected")).toBe("true");
    expect(options[1]?.querySelector(".oh-select-check svg")).not.toBeNull();
    expect(document.activeElement).toBe(options[1]);

    act(() => {
      options[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.activeElement).toBe(options[2]);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    act(() => { trigger.click(); });
    act(() => { host.querySelector<HTMLButtonElement>('[role="option"][data-value="g2"]')!.click(); });
    expect(onChange).toHaveBeenCalledWith("g2");
    expect(host.querySelector('[role="listbox"]')).toBeNull();

    act(() => { trigger.click(); });
    act(() => { host.querySelector<HTMLButtonElement>('[role="option"][data-action="true"]')!.click(); });
    expect(onCreate).toHaveBeenCalledTimes(1);

    const emptyMarkup = renderToStaticMarkup(<WorkbenchSelect ariaLabel="选择短剧剧集" value="" placeholder="还没有剧集" disabled options={[]} onChange={vi.fn()} />);
    expect(emptyMarkup).toContain('disabled=""');
    expect(emptyMarkup).toContain("还没有剧集");
  });
});

describe("workbench stylesheet delivery", () => {
  it("locates the renderer-installed registration meta stylesheet", () => {
    const style = document.createElement("style");
    style.setAttribute("data-plugin", "@oh-story/dsh");
    style.setAttribute("data-path", "workbench.css");
    document.head.append(style);
    expect(moduleStylesheet(document, "@oh-story/dsh", "workbench.css")).toBe(style);
  });
});

describe("shadowed-Skill notice", () => {
  const report = {
    shadows: [
      { name: "story", provider: "filesystem", source: "project-agents", path: "/book/.agents/skills/story/SKILL.md", target: "/book/.agents/skills/story" },
      { name: "drama", provider: "filesystem", source: "user-agents" }
    ],
    complete: false
  };

  it("reads the G3 route body and ignores malformed rows", () => {
    expect(parseSkillShadowReport({ ...report, shadows: [...report.shadows, { name: 3 }] })).toEqual(report);
    expect(parseSkillShadowReport({ shadows: "x", complete: true })).toBeUndefined();
    expect(parseSkillShadowReport(null)).toBeUndefined();
  });

  it("names the winning copy and what to rename, and flags partial discovery", () => {
    const html = renderToStaticMarkup(<SkillShadowNotice advice={{ ...report, dismiss: vi.fn() }} />);
    expect(html).toContain("<code>story</code> 将加载 <code>/book/.agents/skills/story/SKILL.md</code> 处的副本");
    expect(html).toContain("请重命名或删除 <code>/book/.agents/skills/story</code>");
    expect(html).toContain("<code>user-agents</code>");
    expect(html).toContain("结果可能不全");
    expect(html).toContain("Skill「story」等 2 个用的是本地副本，不是为 DSH 改造的版本");
  });
});

describe("audit regression behaviors in DOM", () => {
  it("auto-collapses HeroWelcomeFrame when a starter card is clicked or '/' is typed in the composer, and expands on demand", () => {
    const runtime = createClientRuntime();
    runtime.welcome.connectHost({ get: () => true, subscribe: () => () => undefined });
    const focusChat = vi.fn(() => true);
    runtime.heroWelcome.set("session-welcome", { suppress: false, focusChat });
    const content = document.createElement("div");
    content.setAttribute(CONVERSATION_CONTENT.slice(1, -1), "");
    content.setAttribute("data-conversation-session", "session-welcome");
    document.body.append(content);
    const root = createRoot(content);
    roots.push(root);
    act(() => {
      root.render(
        <ClientRuntimeContext.Provider value={runtime}>
          <HeroWelcomeFrame hero>
            <div {...{ [COMPOSER_SEAT.slice(1, -1)]: "" }}>
              <textarea aria-label="composer" />
            </div>
          </HeroWelcomeFrame>
        </ClientRuntimeContext.Provider>
      );
    });

    const starter = content.querySelector<HTMLButtonElement>(".oh-story-welcome-starter[data-mode='story']");
    expect(starter).not.toBeNull();
    act(() => { starter!.click(); });
    expect(focusChat).toHaveBeenCalledWith(CHINESE.t(CREATIVE_STARTERS.story));
    const compactWelcome = content.querySelector<HTMLElement>(".oh-story-welcome");
    expect(compactWelcome?.getAttribute("data-compact")).toBe("true");
    expect(compactWelcome?.textContent).toContain("已填入输入框");
    const expandButton = content.querySelector<HTMLButtonElement>(".oh-story-welcome-expand");
    expect(expandButton).not.toBeNull();
    act(() => { expandButton!.click(); });
    expect(content.querySelector(".oh-story-welcome")?.getAttribute("data-compact")).toBeNull();

    const composer = content.querySelector<HTMLTextAreaElement>("textarea[aria-label='composer']")!;
    composer.value = "/";
    act(() => { composer.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(content.querySelector(".oh-story-welcome")?.getAttribute("data-compact")).toBe("true");
  });

  it("says on the welcome card how many chapters lie in the folder, and fills the Composer to have them taken over", () => {
    const runtime = createClientRuntime();
    runtime.welcome.connectHost({ get: () => true, subscribe: () => () => undefined });
    const focusChat = vi.fn(() => false);
    runtime.heroWelcome.set("s", { suppress: false, focusChat, looseChapters: 3 });
    const content = conversation("s", runtime);
    const row = (): HTMLElement => content.querySelector<HTMLElement>(".oh-story-welcome-import")!;
    expect(row().textContent).toContain("这个文件夹里有 3 个章节文件");
    act(() => { row().querySelector("button")!.click(); });
    expect(focusChat).toHaveBeenCalledWith(importChaptersStarter(CHINESE, 3));
    expect(row().textContent).toContain("输入框已有内容，清空后再点一次");
    act(() => { runtime.heroWelcome.set("s", { suppress: false, focusChat, looseChapters: 0 }); });
    act(() => { row().querySelector("button")!.click(); });
    expect(focusChat).toHaveBeenLastCalledWith(CHINESE.t(IMPORT_STARTER));
  });

  /** The Composer's side of the welcome frame: `empty` is the creator deleting what is in it, `replace` writing over it. */
  function draftWatch() {
    const listeners = new Map<(draft: string) => void, string | undefined>();
    const tell = (draft: string, all: boolean): void => { act(() => { for (const [listener, filled] of [...listeners]) if (all || filled !== undefined) listener(draft); }); };
    return {
      onDraftCleared: (cleared: (draft: string) => void, filled?: string) => { listeners.set(cleared, filled); return () => { listeners.delete(cleared); }; },
      empty: () => { tell("", true); },
      replace: (draft: string) => { tell(draft, false); }
    };
  }

  it("keeps saying that the Composer is not empty until something is done about it", () => {
    vi.useFakeTimers();
    try {
      const runtime = createClientRuntime();
      runtime.welcome.connectHost({ get: () => true, subscribe: () => () => undefined });
      const { onDraftCleared, empty, replace } = draftWatch();
      for (const id of ["s", "t"]) runtime.heroWelcome.set(id, { suppress: false, focusChat: () => false, onDraftCleared, looseChapters: 3 });
      const content = conversation("s", runtime);
      const hint = (): string | null | undefined => content.querySelector("[data-feedback]")?.textContent;
      const press = (selector: string) => { act(() => { content.querySelector<HTMLButtonElement>(selector)!.click(); }); };
      press(".oh-story-welcome-import button");
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(hint()).toBe("输入框已有内容，清空后再点一次");
      press(".oh-story-welcome-starter");
      expect(content.querySelectorAll("[data-feedback]")).toHaveLength(1);
      expect(content.querySelector(".oh-story-welcome-import [data-feedback]")).toBeNull();
      // Another text is still a text in the way.
      replace("帮我想一个书名");
      expect(hint()).toBe("输入框已有内容，清空后再点一次");
      empty();
      expect(hint()).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });

  it("does not carry that hint into another Session", async () => {
    const runtime = createClientRuntime();
    runtime.welcome.connectHost({ get: () => true, subscribe: () => () => undefined });
    for (const id of ["s", "t"]) runtime.heroWelcome.set(id, { suppress: false, focusChat: () => false, looseChapters: 3 });
    const content = conversation("s", runtime);
    act(() => { content.querySelector<HTMLButtonElement>(".oh-story-welcome-import button")!.click(); });
    expect(content.querySelector("[data-feedback]")).not.toBeNull();
    await act(async () => { content.setAttribute("data-conversation-session", "t"); });
    expect(content.querySelector("[data-feedback]")).toBeNull();
  });

  it("unfolds the card when the filled-in request is deleted or written over, with the offer in reach", () => {
    const runtime = createClientRuntime();
    runtime.welcome.connectHost({ get: () => true, subscribe: () => () => undefined });
    const { onDraftCleared, empty, replace } = draftWatch();
    runtime.heroWelcome.set("s", { suppress: false, focusChat: () => true, onDraftCleared, looseChapters: 3 });
    const content = conversation("s", runtime);
    const takeOver = (): void => { act(() => { content.querySelector<HTMLButtonElement>(".oh-story-welcome-import button")!.click(); }); };
    const cost = "往往要十分钟以上，会用掉不少模型额度";
    for (const leave of [empty, () => { replace("帮我想一个书名"); }]) {
      expect(content.querySelector(".oh-story-welcome-import")?.textContent).toContain(cost);
      takeOver();
      expect(content.querySelector('[data-compact="true"]')?.textContent).toContain(cost);
      expect(content.textContent).toContain("已填入输入框，看过没问题再发送");
      expect(content.querySelector(".oh-story-welcome-import")).toBeNull();
      leave();
      expect(content.textContent).not.toContain("已填入输入框");
      expect(content.querySelector(".oh-story-welcome-import button")?.textContent).toBe("让 AI 接管");
    }
    // A command keeps the card folded, as it does without a request.
    takeOver();
    replace("/");
    expect(content.textContent).not.toContain("已填入输入框");
    expect(content.querySelector('.oh-story-welcome[data-compact="true"]')).not.toBeNull();
  });

  describe("closing the welcome guide", () => {
    /** A settings form whose writes DSH delivers back, as in the browser. */
    function writableWelcome(runtime: ClientRuntime) {
      const writes: boolean[] = [];
      let accepts = true;
      let value = true;
      let changed = (): void => undefined;
      runtime.welcome.connectHost({ get: () => value, subscribe: (listener) => { changed = listener; return () => undefined; } });
      runtime.welcome.connectForm({
        getSnapshot: () => ({ status: "ready", value: {}, base: {}, user: {}, revision: 1, writable: true }),
        subscribe: () => () => undefined,
        set: (_field: string, next: unknown) => {
          if (!accepts) return Promise.resolve(false);
          value = next === true;
          writes.push(value);
          changed();
          return Promise.resolve(true);
        }
      });
      runtime.heroWelcome.set("s", { suppress: false, focusChat: undefined });
      return { writes, refuse: () => { accepts = false; }, accept: () => { accepts = true; } };
    }
    const close = (content: HTMLElement) => act(async () => { content.querySelector<HTMLButtonElement>('button[aria-label="不再显示欢迎引导"]')!.click(); });

    it("offers 撤销 in DSH's notification, and leaves the setting on after it", async () => {
      const runtime = createClientRuntime();
      const setting = writableWelcome(runtime);
      const notify = vi.fn<DshNotifications["notify"]>();
      runtime.notifications.connect({ notify });
      const content = conversation("s", runtime);
      await close(content);
      expect(setting.writes).toEqual([false]);
      expect(content.querySelector(".oh-story-welcome")).toBeNull();
      expect(content.textContent).toBe("chat");
      const [text, success, action] = notify.mock.calls[0]!;
      expect(text).toBe("已关闭欢迎引导，可在「插件 → Oh Story 创作工作台」重新打开。");
      expect(success).toBe(true);
      expect(action.label).toBe("撤销");
      await act(() => action.run());
      expect(setting.writes).toEqual([false, true]);
      expect(content.querySelector(".oh-story-welcome")).not.toBeNull();

      // DSH shows the action's own failure text when it rejects.
      await close(content);
      setting.refuse();
      await act(async () => { await expect(notify.mock.calls[1]![2].run()).rejects.toThrow(); });
    });

    it("says it in the card's place without that service, and keeps the line until 撤销 works", async () => {
      const runtime = createClientRuntime();
      const setting = writableWelcome(runtime);
      runtime.notifications.connect({ notify: () => undefined })();
      const content = conversation("s", runtime);
      await close(content);
      const line = () => content.querySelector(".oh-story-welcome-closed");
      expect(line()?.textContent).toContain("已关闭欢迎引导");
      const undo = () => act(async () => { [...line()!.querySelectorAll("button")].find((button) => button.textContent === "撤销")!.click(); });
      setting.refuse();
      await undo();
      expect(line()?.textContent).toContain("未能保存欢迎引导设置");
      setting.accept();
      await undo();
      expect(line()).toBeNull();
      expect(content.querySelector(".oh-story-welcome")).not.toBeNull();
      expect(setting.writes).toEqual([false, true]);
    });

    it("leaves the offer for loose chapters, and nothing of it in a folder without them", async () => {
      const runtime = createClientRuntime();
      writableWelcome(runtime);
      runtime.notifications.connect({ notify: () => undefined });
      runtime.heroWelcome.set("s", { suppress: false, focusChat: undefined, looseChapters: 3 });
      const content = conversation("s", runtime);
      expect(content.querySelector(".oh-story-welcome-offer")).toBeNull();
      await close(content);
      expect(content.querySelector(".oh-story-welcome")).toBeNull();
      expect(content.querySelector(".oh-story-welcome-offer")?.textContent).toBe("这个文件夹里有 3 个章节文件，还没收进工作台让 AI 接管");
      act(() => { runtime.heroWelcome.set("s", { suppress: false, looseChapters: 0 }); });
      expect(content.textContent).toBe("chat");
    });

    it("waits for DSH's setting before it decides between the card and the line", () => {
      const runtime = createClientRuntime();
      runtime.heroWelcome.set("s", { suppress: false, looseChapters: 3 });
      expect(conversation("s", runtime).textContent).toBe("chat");
    });

    it("says nothing when DSH refused to close it", async () => {
      const runtime = createClientRuntime();
      writableWelcome(runtime).refuse();
      const content = conversation("s", runtime);
      await close(content);
      expect(content.querySelector(".oh-story-welcome")?.textContent).toContain("未能保存欢迎引导设置");
      expect(content.querySelector(".oh-story-welcome-closed")).toBeNull();
    });
  });

  it("syncs VideoStudio narration sidebar in place when narrationVersion updates without remounting <video>", () => {
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const editor: GameDocumentEditor = {
      selected: undefined,
      buffers: {},
      mode: "preview",
      textareaRef: createRef<HTMLTextAreaElement>(),
      errors: {},
      onSelect: vi.fn(),
      onEdit: vi.fn(),
      onSave: vi.fn(),
      onMode: vi.fn(),
      onConflict: vi.fn(),
      onUndoConflict: vi.fn(),
      onDiscuss: vi.fn(),
      onDiscard: vi.fn(),
      onRememberPosition: vi.fn(),
      onRetry: vi.fn()
    };
    const makeProject = (narrationVersion: string, segments: readonly { start: number; end: number; narration: string }[], videoVersion = "v1"): VideoProject => ({
      id: "recap",
      root: "video-recaps/recap",
      title: "雨夜来信",
      state: "ready",
      stage: "complete",
      stageLabel: "成片已就绪",
      previews: [{ role: "final", label: "成片", path: "video-recaps/recap/outputs/final.mp4", version: videoVersion, bytes: 1024, mimeType: "video/mp4" }],
      artifacts: [{ path: "video-recaps/recap/work/narration.json", version: narrationVersion, label: "解说稿", kind: "script" }],
      narrationPath: "video-recaps/recap/work/narration.json",
      narrationVersion,
      narrative: projectVideoNarrative({ editMode: "full", narration: [...segments] })
    });

    const renderProject = (project: VideoProject, buffers = editor.buffers) => {
      act(() => {
        root.render(<VideoStudio
          sessionId="s1"
          projects={[project]}
          files={[]}
          running={false}
          projectId={project.id}
          tab="preview"
          hidden={false}
          paneId="pane"
          onProject={vi.fn()}
          onTab={vi.fn()}
          onWorkbench={vi.fn()}
          onCollapse={vi.fn()}
          chatOpen={false}
          onChatOpen={vi.fn()}
          onContinueInChat={vi.fn()}
          editor={{ ...editor, buffers }}
          canvasByProject={{}}
          onCanvasChange={vi.fn()}
        />);
      });
    };

    renderProject(makeProject("nv1", [{ start: 0, end: 2, narration: "第一段解说" }]));
    const videoBefore = host.querySelector("video");
    expect(videoBefore).not.toBeNull();
    expect(host.querySelector(".oh-video-script-panel h3")?.textContent).toContain("1 段");

    renderProject(makeProject("nv2", [
      { start: 0, end: 2, narration: "第一段解说" },
      { start: 2, end: 4, narration: "第二段新增解说" }
    ]));
    const videoAfter = host.querySelector("video");
    expect(videoAfter).toBe(videoBefore);
    expect(host.querySelector(".oh-video-script-panel h3")?.textContent).toContain("2 段");
    expect(host.querySelector(".oh-video-script-panel")?.textContent).toContain("第二段新增解说");

    // When the video asset itself also updates, keep the loaded script aligned until the user accepts the new version.
    renderProject(makeProject("nv3", [
      { start: 0, end: 2, narration: "第一段解说" },
      { start: 2, end: 4, narration: "第二段改写过了" },
      { start: 4, end: 6, narration: "第三段新版解说" }
    ], "v2"), { "video-recaps/recap/work/narration.json": {
      version: "nv3", content: '[{"start":0,"end":2,"narration":"新版第一句"}]', saved: "", source: "human"
    } });
    expect(host.querySelector(".oh-video-script-panel")?.textContent).not.toContain("新版第一句");
    expect(host.querySelector(".oh-video-script-panel h3")?.textContent).toContain("2 段");
    const edits = [...host.querySelectorAll<HTMLButtonElement>(".oh-video-script-panel button")].filter((button) => button.textContent === "改稿");
    act(() => { edits[1]!.click(); });
    expect(editor.onSelect).not.toHaveBeenCalled();
    expect(host.querySelector(".oh-video-notice")?.textContent).toContain("解说稿已更新");
    // A line the new script still has opens there, without loading the new film first.
    act(() => { edits[0]!.click(); });
    expect(editor.onSelect).toHaveBeenCalledWith("video-recaps/recap/work/narration.json");
    const reloadButton = host.querySelector<HTMLButtonElement>(".oh-video-version-notice button");
    expect(reloadButton?.textContent).toBe("载入新版本");
    act(() => { reloadButton!.click(); });
    expect(host.querySelector(".oh-video-script-panel h3")?.textContent).toContain("3 段");
  });

  it("puts the cursor in the narration row 改稿 was pressed on, once", () => {
    const path = "video-recaps/recap/work/narration.json";
    const content = JSON.stringify(Array.from({ length: 201 }, (_, i) => ({ start: i * 2, end: i * 2 + 2, narration: i === 200 ? "" : "解说" })));
    const editor: GameDocumentEditor = {
      selected: path, buffers: { [path]: { content, saved: content, version: "1", source: "disk" } }, mode: "source", textareaRef: createRef<HTMLTextAreaElement>(), errors: {},
      onSelect: vi.fn(), onEdit: vi.fn(), onSave: vi.fn(), onMode: vi.fn(), onConflict: vi.fn(), onUndoConflict: vi.fn(), onDiscuss: vi.fn(), onDiscard: vi.fn(), onRememberPosition: vi.fn(), onRetry: vi.fn()
    };
    const project: VideoProject = {
      id: "recap", root: "video-recaps/recap", title: "雨夜来信", state: "working", stage: "narration", stageLabel: "解说", previews: [],
      artifacts: [{ path, version: "1", label: "解说稿", kind: "script" }]
    };
    const scrollIntoView = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scrollIntoView;
    const segment = { kind: "narration" as const, id: "narration-201", index: 200, output: { start: 400, end: 402 }, sourceRanges: [], sourceMapping: "identity" as const };
    const editRow: { current: VideoEditTarget | undefined } = { current: { path, version: "1", segment } };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    act(() => { root.render(<VideoDocuments project={project} editor={editor} editRow={editRow} onChat={vi.fn()} />); });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("第 201 段解说");
    expect(document.activeElement?.getAttribute("placeholder")).toBe("这一段没有解说");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(editRow.current).toBeUndefined();

    // An oversized document stays editable in full, with 改稿 selecting its raw text value.
    const oversized = JSON.stringify(Array.from({ length: 1001 }, (_, i) => ({
      start: i * 2, end: i * 2 + 2, narration: i === 200 ? "第 201 段" : "解说"
    })));
    editRow.current = { path, version: "2", segment };
    // Project metadata can arrive before a refresh finishes loading the new text.
    const refreshed = { ...project, artifacts: project.artifacts.map((file) => ({ ...file, version: "2" })) };
    for (const source of ["disk", "human"] as const) {
      const previous = { ...editor, buffers: { [path]: { ...editor.buffers[path]!, source } } };
      act(() => { root.render(<VideoDocuments project={refreshed} editor={previous} editRow={editRow} onChat={vi.fn()} />); });
      expect(editRow.current?.version).toBe("2");
      expect(host.textContent).not.toContain("已经变了");
    }
    const rawEditor = { ...editor, buffers: { [path]: { content: oversized, saved: oversized, version: "2", source: "disk" as const } } };
    act(() => { root.render(<VideoDocuments project={refreshed} editor={rawEditor} editRow={editRow} onChat={vi.fn()} />); });
    const raw = document.activeElement as HTMLTextAreaElement;
    expect(raw.dataset.document).toBe(path);
    expect(raw.value).toBe(oversized);
    expect(raw.value.slice(raw.selectionStart, raw.selectionEnd)).toBe("第 201 段");

    // Projects with only timeline.json edit the raw file: the chosen sentence is selected there.
    const timelinePath = "video-recaps/recap/work/timeline.json";
    const timeline = JSON.stringify({ audio: { narration: [{ at: 0, text: "同一句" }, { at: 2, text: "同一句" }, { at: 4, text: "最后一句" }] } }, null, 2).replaceAll("\n", "\r\n");
    const target = { path: timelinePath, version: "1", segment: { ...segment, index: 1, id: "narration-2", output: { start: 2, end: 4 } } };
    editRow.current = target;
    const timelineEditor = { ...editor, selected: timelinePath, buffers: { [timelinePath]: { content: timeline, saved: timeline, version: "1", source: "disk" as const } } };
    act(() => { root.render(<VideoDocuments project={{ ...project, artifacts: [{ path: timelinePath, version: "1", label: "时间线", kind: "plan" }] }} editor={timelineEditor} editRow={editRow} onChat={vi.fn()} />); });
    const source = document.activeElement as HTMLTextAreaElement;
    expect(source.dataset.document).toBe(timelinePath);
    expect(source.value.slice(source.selectionStart, source.selectionEnd)).toBe("同一句");
    expect(source.selectionStart).toBe(source.value.lastIndexOf("同一句"));
    expect(editRow.current).toBeUndefined();

    const showDraft = (content: string, version = "1") => {
      const draft = { ...timelineEditor, buffers: { [timelinePath]: { content, saved: timeline, version, source: "human" as const } } };
      act(() => { root.render(<VideoDocuments project={{ ...project, artifacts: [{ path: timelinePath, version, label: "时间线", kind: "plan" }] }} editor={draft} editRow={editRow} onChat={vi.fn()} />); });
    };
    editRow.current = target;
    showDraft(JSON.stringify({ audio: { narration: [{ at: 2, text: "同一句" }, { at: 0, text: "另一段" }] } }));
    expect(host.textContent).toContain("这一段在稿子里已经变了");
    expect(source.selectionStart).toBe(source.selectionEnd);
    editRow.current = target;
    showDraft(timeline, "2");
    expect(source.selectionStart).toBe(source.value.lastIndexOf("同一句"));

    const captions = { schema_version: 3, subtitles: [
      { start: 0, end: 1, style: "dialogue", text: "原声" }, null, { start: 1, end: 2, text: "字幕解说" }
    ] };
    const subtitle = projectVideoNarrative({ timeline: captions }).segments[0]!;
    editRow.current = { path: timelinePath, version: "3", segment: subtitle };
    showDraft(JSON.stringify(captions), "3");
    expect(source.value.slice(source.selectionStart, source.selectionEnd)).toBe("字幕解说");
  });

  it("finds a narration sentence in timeline.json written with \\u escapes", () => {
    const content = '{"audio":{"narration":[{"text":"\\u6700\\u540e"},{"text":""}]}}';
    const range = timelineNarrationRange(content, 0);
    expect(content.slice(...range!)).toBe("\\u6700\\u540e");
    const empty = content.lastIndexOf('""') + 1;
    expect(timelineNarrationRange(content, 1)).toEqual([empty, empty]);
    expect(timelineNarrationRange('{"audio":{"narration":[{"text":"\\ud83d\\ude00"}]}}', 0)).toBeDefined();
    const spoken = '{"audio":{"narration":[{"text":"同","spoken_text":"同"},{"text":"同","spoken_text":"同"}]}}';
    expect(timelineNarrationRange(spoken, 1)?.[0]).toBe(spoken.indexOf("同", spoken.indexOf("},{")));
    expect(timelineNarrationRange("{", 0)).toBeUndefined();
  });

  it("selects the chosen narration value in its own row even if metadata shares the same text", () => {
    const repeated = '{"audio":{"narration":[{"file":"text","text":"text"}]}}';
    expect(timelineNarrationRange(repeated, 0)?.[0]).toBe(repeated.lastIndexOf('"text"') + 1);

    const content = '{"meta":{"narration":[{"text":"text"}]},"audio":{"narration":[null,{"file":"text","attributes":{"text":"text"},"text":"t\\u0065xt"},{"text":"  ","spoken_text":"a\\/b"}]}}';
    expect(timelineNarrationRange(content, 0)).toBeUndefined();
    const range = timelineNarrationRange(content, 1);
    expect(range?.[0]).toBe(content.indexOf("t\\u0065xt"));
    expect(range === undefined ? undefined : content.slice(...range)).toBe("t\\u0065xt");
    const fallback = timelineNarrationRange(content, 2);
    expect(fallback === undefined ? undefined : content.slice(...fallback)).toBe("a\\/b");
  });

  it("shows QC timestamp markers only on the output they describe", () => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const finalPath = "video-recaps/recap/outputs/final.mp4";
    const project: VideoProject = {
      id: "recap", root: "video-recaps/recap", title: "雨夜来信", state: "ready", stage: "complete", stageLabel: "成片已就绪",
      previews: [
        { role: "final", label: "成片", path: finalPath, version: "1", bytes: 1024, mimeType: "video/mp4" },
        { role: "edited", label: "粗剪", path: "video-recaps/recap/work/preview.mp4", version: "1", bytes: 1024, mimeType: "video/mp4" }
      ],
      artifacts: [],
      qualityCheck: {
        media: finalPath, version: "q1", ok: true, status: "warn", summary: "需复核", checks: [],
        reviewHints: [{ check: "visual", code: "black", label: "黑屏", message: "检测到黑屏", severity: "warn", timestamp: 2 }]
      }
    };
    const editor: GameDocumentEditor = {
      selected: undefined, buffers: {}, mode: "preview", textareaRef: createRef<HTMLTextAreaElement>(), errors: {},
      onSelect: vi.fn(), onEdit: vi.fn(), onSave: vi.fn(), onMode: vi.fn(), onConflict: vi.fn(), onUndoConflict: vi.fn(), onDiscuss: vi.fn(), onDiscard: vi.fn(), onRememberPosition: vi.fn(), onRetry: vi.fn()
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const onContinueInChat = vi.fn();
    const render = (current: VideoProject) => act(() => { root.render(<VideoStudio sessionId="s1" projects={[current]} files={[]} running={false}
      projectId={project.id} tab="preview" hidden={false} paneId="pane" chatOpen={false}
      onProject={vi.fn()} onTab={vi.fn()} onWorkbench={vi.fn()} onCollapse={vi.fn()} onChatOpen={vi.fn()}
      onContinueInChat={onContinueInChat} editor={editor} canvasByProject={{}} onCanvasChange={vi.fn()} />); });
    render(project);
    const metadata = () => {
      const player = host.querySelector("video")!;
      Object.defineProperty(player, "duration", { value: 10, configurable: true });
      act(() => { player.dispatchEvent(new Event("loadedmetadata")); });
    };
    metadata();
    expect(host.querySelector(".oh-video-qc-rail")).not.toBeNull();
    const updated = { ...project, previews: project.previews.map((asset) => ({ ...asset, version: "2" })) };
    render(updated);
    expect(host.querySelector(".oh-video-qc-rail")).toBeNull();
    act(() => { host.querySelector<HTMLButtonElement>(".oh-video-version-notice button")!.click(); });
    metadata();
    expect(host.querySelector(".oh-video-qc-rail")).toBeNull();
    act(() => { host.querySelector<HTMLButtonElement>(".oh-video-qc-toggle")!.click(); });
    expect(host.querySelector(".oh-video-qc-hint-actions")?.textContent).toBe("讨论");
    act(() => { host.querySelector<HTMLButtonElement>(".oh-video-details-trigger")!.click(); });
    expect(host.querySelector(".oh-video-details-qc")?.textContent).not.toContain("跳到");
    expect(host.querySelector(".oh-video-details-qc")?.textContent).toContain("黑屏");
    expect(host.querySelector(".oh-video-preview-main")?.textContent).toContain("这份体检是上一版成片的");
    const recheck = [...host.querySelectorAll("button")].find((button) => button.textContent === "请 AI 重新体检");
    act(() => { recheck!.click(); });
    expect(onContinueInChat).toHaveBeenLastCalledWith(expect.stringContaining(finalPath));
    expect(host.querySelector("video")?.currentTime).toBe(0);
    // What the Host compared on disk beats what this page saw change.
    render({ ...updated, qualityCheck: { ...project.qualityCheck!, stale: false } });
    expect(host.querySelector(".oh-video-qc-rail")).not.toBeNull();
    expect(host.textContent).not.toContain("上一版");
    render(updated);
    render({ ...updated, qualityCheck: { ...project.qualityCheck!, version: "q2" } });
    expect(host.querySelector(".oh-video-qc-rail")).not.toBeNull();
    const edited = [...host.querySelectorAll<HTMLButtonElement>(".oh-video-version-tabs button")]
      .find((button) => button.textContent?.includes("粗剪"));
    expect(edited).toBeDefined();
    act(() => { edited!.click(); });
    metadata();
    expect(host.querySelector(".oh-video-qc-rail")).toBeNull();
    expect(host.textContent).toContain("需复核");
  });

  it("seeks <video> and highlights active cut and sequence row when clicking a timeline block in SequenceBoard", () => {
    const episode = "剧集/EP001";
    const docs = {
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 开场\n- 时长：4s\n## SHOT-EP001-002 · 反转\n- 时长：6s",
      [`${episode}/剪辑单.md`]: [
        "# EP001 剪辑单",
        "## CUT-EP001-001 · 开场",
        "- 来源：SHOT-EP001-001",
        "- 入点：0.00",
        "- 出点：4.00",
        "- 时长：4.00",
        "## CUT-EP001-002 · 反转",
        "- 来源：SHOT-EP001-002",
        "- 入点：0.00",
        "- 出点：6.00",
        "- 时长：6.00"
      ].join("\n")
    };
    const production = parseEpisodeProduction(docs, episode);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    act(() => {
      root.render(<SequenceBoard
        production={production}
        documents={docs}
        jobs={[]}
        sequence={[
          { shotId: "SHOT-EP001-001", versionId: "v1" },
          { shotId: "SHOT-EP001-002", versionId: "v2" }
        ]}
        versions={[
          { id: "v1", targetId: "SHOT-EP001-001", kind: "video", url: "/v1.mp4", path: `${episode}/制作成果/SHOT-EP001-001/v1.mp4` },
          { id: "v2", targetId: "SHOT-EP001-002", kind: "video", url: "/v2.mp4", path: `${episode}/制作成果/SHOT-EP001-002/v2.mp4` }
        ]}
        libraryVersions={[
          { id: "final", targetId: episode, kind: "video", url: "/final.mp4", path: `${episode}/制作成果/成片/成片.mp4` }
        ]}
        episodeDirectory={episode}
        onSequenceChange={() => undefined}
        onCompose={() => undefined}
      />);
    });

    const video = host.querySelector<HTMLVideoElement>(".oh-story-sequence-cut-player")!;
    expect(video).not.toBeNull();
    const secondCutBtn = host.querySelector<HTMLButtonElement>('.oh-story-tl-cut[data-cut-id="CUT-EP001-002"]')!;
    expect(secondCutBtn).not.toBeNull();
    act(() => { secondCutBtn.click(); });
    expect(video.currentTime).toBe(4);
    expect(secondCutBtn.getAttribute("data-active")).toBe("true");
    const secondRow = host.querySelector<HTMLLIElement>('.oh-story-sequence > ol > li[data-shot-id="SHOT-EP001-002"]');
    expect(secondRow?.getAttribute("data-active")).toBe("true");
  });

  it("navigates cleanly from OverviewBoard stage rows and shot previews", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    const episode = "剧集/EP001";
    const docs = {
      [`${episode}/剧本.md`]: "# EP001 雨夜\n\n## EP001-SC001 内 · 门外 · 夜\n江辰：来了。",
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 门外停步\n- 来源：EP001-SC001\n- 时长：4s"
    };
    const production = parseEpisodeProduction(docs, episode);
    const onSectionChange = vi.fn();
    const onSelect = vi.fn();
    const onNavigate = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () => {
      root.render(<DramaProductionView
        sessionId="s1"
        production={production}
        documents={docs}
        sessionRunning={false}
        queue={[]}
        section="overview"
        selectedId={undefined}
        jobs={[]}
        versions={[]}
        libraryVersions={[]}
        selections={{}}
        manualReferences={{}}
        sequence={[]}
        canvas={{}}
        viewport={undefined}
        onSectionChange={onSectionChange}
        onSelect={onSelect}
        onNavigate={onNavigate}
        onJobsChange={() => undefined}
        onSelectionsChange={() => undefined}
        onManualReferencesChange={() => undefined}
        onOpenMedia={() => undefined}
        onSequenceChange={() => undefined}
        onCanvasChange={() => undefined}
        onViewportChange={() => undefined}
        onDispatchPrompt={async () => undefined}
        onCancelTurn={async () => undefined}
        onRemoveQueued={async () => undefined}
        onRefresh={() => undefined}
      />);
      await Promise.resolve();
    });

    const scriptStage = host.querySelector<HTMLButtonElement>('.oh-drama-stage-row[data-stage="script"]')!;
    act(() => { scriptStage.click(); });
    expect(onNavigate).toHaveBeenCalledWith({ path: `${episode}/剧本.md`, offset: 0, id: `${episode}/剧本.md` });

    const shotPreview = host.querySelector<HTMLButtonElement>(".oh-drama-overview-shot-card")!;
    act(() => { shotPreview.click(); });
    expect(onSelect).toHaveBeenCalledWith("SHOT-EP001-001");
    expect(onSectionChange).toHaveBeenCalledWith("shots");
  });
});
