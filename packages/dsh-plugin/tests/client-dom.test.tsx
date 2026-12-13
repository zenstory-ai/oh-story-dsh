// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ClientRuntimeContext, createClientRuntime, type ClientRuntime } from "../src/client/client-runtime.js";
import {
  CONVERSATION_CONTENT,
  CONVERSATION_SCROLL,
  findSessionSlot,
  isMainConversation,
  moduleStylesheet
} from "../src/client/dsh-dom-contract.js";
import { HeroWelcomeFrame } from "../src/client/hero-welcome-frame.js";
import { ensureWorkbenchStylesheet } from "../src/client/workbench-stylesheet.js";
import { parseSkillShadowReport, SkillShadowBanner } from "../src/client/skill-shadow-banner.js";
import { WorkbenchModeTabs } from "../src/client/workbench-mode-tabs.js";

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

  it("finds the main Conversation by its documented variant (0.2.3-alpha.4 and later)", () => {
    body(`
      <div data-conversation-content data-conversation-variant="embedded" data-conversation-session="s1"><div data-conversation-scroll><div data-slot="conversation.session" id="embedded"></div></div></div>
      <div data-conversation-content data-conversation-variant="main" data-conversation-session="s1"><div data-conversation-scroll><div data-slot="conversation.session" id="main"></div></div></div>`);
    expect(findSessionSlot(document, "s1")?.id).toBe("main");
  });

  it("falls back to the sidebar-chat ancestor on 0.2.2-rc.5, which renders no variant", () => {
    body(`
      <aside data-sidebar-chat><div data-conversation-content data-conversation-session="s1"><div data-conversation-scroll><div data-slot="conversation.session" id="embedded"></div></div></div></aside>
      <div data-conversation-content data-conversation-session="s1"><div data-conversation-scroll><div data-slot="conversation.session" id="main"></div></div></div>`);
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
  it("links the served stylesheet when the renderer installed none (0.2.2-rc.5)", () => {
    ensureWorkbenchStylesheet(document);
    expect(document.getElementById("oh-story-workbench-css")).toBeInstanceOf(HTMLLinkElement);
  });

  it("drops the link once the renderer installed the registration's meta stylesheet", () => {
    const injected = document.createElement("link");
    injected.id = "oh-story-workbench-css";
    document.head.append(injected);
    const style = document.createElement("style");
    style.setAttribute("data-plugin", "@oh-story/dsh");
    style.setAttribute("data-path", "workbench.css");
    document.head.append(style);
    expect(moduleStylesheet(document, "@oh-story/dsh", "workbench.css")).toBe(style);
    ensureWorkbenchStylesheet(document);
    expect(document.getElementById("oh-story-workbench-css")).toBeNull();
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
