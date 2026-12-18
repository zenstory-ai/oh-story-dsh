// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ClientRuntimeContext, createClientRuntime, type ClientRuntime } from "../src/client/client-runtime.js";
import {
  COMPOSER_SEAT,
  CONVERSATION_CONTENT,
  CONVERSATION_SCROLL,
  findSessionSlot,
  isMainConversation,
  moduleStylesheet
} from "../src/client/dsh-dom-contract.js";
import { HeroWelcomeFrame } from "../src/client/hero-welcome-frame.js";
import type { GameDocumentEditor } from "../src/client/game-documents.js";
import { parseSkillShadowReport, SkillShadowBanner } from "../src/client/skill-shadow-banner.js";
import { VideoStudio, type VideoProject } from "../src/client/video-studio.js";
import { WorkbenchModeTabs } from "../src/client/workbench-mode-tabs.js";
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

describe("apply-scoped client runtime", () => {
  it("suppresses the welcome guide only in the Session that asked for it", () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    const runtime = createClientRuntime();
    // Session A has creative work (its workbench suppresses the guide); Session B is a blank home.
    runtime.heroWelcome.set("session-a", { suppress: true, workspaceWelcomeGuide: true });
    runtime.heroWelcome.set("session-b", { suppress: false, workspaceWelcomeGuide: true });
    const a = conversation("session-a", runtime);
    const b = conversation("session-b", runtime);
    expect(a.querySelector(".oh-story-welcome")).toBeNull();
    expect(b.querySelector(".oh-story-welcome")).not.toBeNull();
    // A Session that later suppresses hides only its own guide.
    act(() => { runtime.heroWelcome.set("session-b", { suppress: true, workspaceWelcomeGuide: true }); });
    expect(b.querySelector(".oh-story-welcome")).toBeNull();
    act(() => { runtime.heroWelcome.set("session-a", { suppress: false, workspaceWelcomeGuide: true }); });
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

describe("shadowed-Skill banner", () => {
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
    const html = renderToStaticMarkup(<SkillShadowBanner report={report} />);
    expect(html).toContain("<code>story</code> 将加载 <code>/book/.agents/skills/story/SKILL.md</code> 处的副本");
    expect(html).toContain("请重命名或删除 <code>/book/.agents/skills/story</code>");
    expect(html).toContain("<code>user-agents</code>");
    expect(html).toContain("结果可能不全");
    expect(renderToStaticMarkup(<SkillShadowBanner report={{ shadows: [], complete: true }} />)).toBe("");
    expect(renderToStaticMarkup(<SkillShadowBanner report={undefined} />)).toBe("");
  });
});

describe("audit regression behaviors in DOM", () => {
  it("auto-collapses HeroWelcomeFrame when a starter card is clicked or '/' is typed in the composer, and expands on demand", () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    const runtime = createClientRuntime();
    const focusChat = vi.fn(() => true);
    runtime.heroWelcome.set("session-welcome", { suppress: false, workspaceWelcomeGuide: true, focusChat });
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
    expect(focusChat).toHaveBeenCalledWith("/story");
    const compactWelcome = content.querySelector<HTMLElement>(".oh-story-welcome");
    expect(compactWelcome?.getAttribute("data-compact")).toBe("true");
    expect(compactWelcome?.textContent).toContain("已填入 /story");
    const expandButton = content.querySelector<HTMLButtonElement>(".oh-story-welcome-expand");
    expect(expandButton).not.toBeNull();
    act(() => { expandButton!.click(); });
    expect(content.querySelector(".oh-story-welcome")?.getAttribute("data-compact")).toBeNull();

    const composer = content.querySelector<HTMLTextAreaElement>("textarea[aria-label='composer']")!;
    composer.value = "/";
    act(() => { composer.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(content.querySelector(".oh-story-welcome")?.getAttribute("data-compact")).toBe("true");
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

    const renderProject = (project: VideoProject) => {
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
          editor={editor}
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
      { start: 2, end: 4, narration: "第二段新增解说" },
      { start: 4, end: 6, narration: "第三段新版解说" }
    ], "v2"));
    expect(host.querySelector(".oh-video-script-panel h3")?.textContent).toContain("2 段");
    const reloadButton = host.querySelector<HTMLButtonElement>(".oh-video-version-notice button");
    expect(reloadButton?.textContent).toBe("载入新版本");
    act(() => { reloadButton!.click(); });
    expect(host.querySelector(".oh-video-script-panel h3")?.textContent).toContain("3 段");
  });
});
