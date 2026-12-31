// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { WorkbenchModeTabs } from "../src/client/workbench-mode-tabs.js";

const css = (name: string) => readFileSync(resolve(import.meta.dirname, "../src/client", name), "utf8").replace(/\s+/gu, " ");

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const roots: Root[] = [];
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = "";
});

function mount(element: ReactElement): HTMLDivElement {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => { root.render(element); });
  return host;
}

describe("WorkbenchModeTabs (compact dropdown switcher)", () => {
  it("renders a single compact ghost trigger showing only the active workbench until opened", () => {
    const markup = renderToStaticMarkup(<WorkbenchModeTabs className="x" current="game" onSelect={vi.fn()} />);
    expect(markup).toContain('class="x oh-workbench-switcher"');
    expect(markup).toContain('data-oh-story-mode-tabs=""');
    expect(markup).toContain('data-current-mode="game"');
    expect(markup).toContain('aria-label="创作工作台：游戏"');
    expect(markup).toContain('aria-haspopup="menu"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain("<span>游戏</span>");
    expect(markup).toContain("<svg");
    expect(markup).toContain('class="oh-icon oh-workbench-switcher-caret"');
    expect(markup).toContain('stroke-width="1"');
    expect(markup).not.toContain('role="menu"');
    expect(markup).not.toContain("<span>小说</span>");
    expect(markup).not.toContain("<span>短剧</span>");
    expect(markup).not.toContain("<span>视频</span>");
  });

  it("opens the menu on click, marks the current mode, selects another mode, and closes cleanly", () => {
    const onSelect = vi.fn();
    const host = mount(<WorkbenchModeTabs className="x" current="story" onSelect={onSelect} />);
    const trigger = host.querySelector<HTMLButtonElement>(".oh-workbench-switcher-trigger")!;
    expect(trigger.textContent).toBe("小说");

    act(() => { trigger.click(); });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const menu = host.querySelector<HTMLElement>('[role="menu"][aria-label="创作工作台"]');
    expect(menu).not.toBeNull();
    const items = [...menu!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(items.map((item) => item.querySelector("span")?.textContent)).toEqual(["小说", "短剧", "游戏", "视频"]);
    expect(items[0]?.getAttribute("aria-checked")).toBe("true");
    expect(items[0]?.querySelector("svg.oh-workbench-switcher-check")).not.toBeNull();
    expect(items[0]?.textContent).toBe("小说");
    expect(document.activeElement).toBe(items[0]);

    act(() => { items[3]?.click(); });
    expect(onSelect).toHaveBeenCalledWith("video");
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("supports keyboard open, ArrowDown/ArrowUp/Home/End navigation, and Escape close", () => {
    const onSelect = vi.fn();
    const host = mount(<WorkbenchModeTabs className="x" current="story" onSelect={onSelect} />);
    const trigger = host.querySelector<HTMLButtonElement>(".oh-workbench-switcher-trigger")!;

    act(() => {
      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const items = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(items).toHaveLength(4);
    expect(document.activeElement).toBe(items[0]);

    act(() => {
      items[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[1]);

    act(() => {
      items[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[3]);

    act(() => {
      items[3]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(document.activeElement).toBe(items[0]);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("renders only visible modes in the menu and disables the dropdown when a single mode remains", () => {
    const onSelect = vi.fn();
    const host = mount(<WorkbenchModeTabs className="x" modes={["drama", "video"]} current="drama" onSelect={onSelect} />);
    const trigger = host.querySelector<HTMLButtonElement>(".oh-workbench-switcher-trigger")!;
    act(() => { trigger.click(); });
    const items = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(items.map((item) => item.querySelector("span")?.textContent)).toEqual(["短剧", "视频"]);

    const singleMarkup = renderToStaticMarkup(<WorkbenchModeTabs className="x" modes={["drama"]} current="drama" onSelect={onSelect} />);
    expect(singleMarkup).toContain("<span>短剧</span>");
    expect(singleMarkup).not.toContain("oh-workbench-switcher-caret");
    expect(singleMarkup).not.toContain('aria-haspopup="menu"');
  });
});

describe("narrow Chat entry", () => {
  it("hides the game and video Chat buttons where 制作/对话 owns the same state", () => {
    expect(css("plugin.css")).toMatch(/\[data-oh-story-workbench="game"\]\[data-oh-story-layout="compact"\] \.oh-game-chat-toggle \{ display: none; \}/u);
    expect(css("video-studio.css")).toMatch(/\[data-oh-story-workbench="video"\]\[data-oh-story-layout="compact"\] \.oh-video-chat-toggle \{ display:none; \}/u);
  });

  it("keeps the drama Chat button, which has no 制作/对话 switch", () => {
    expect(css("plugin.css")).not.toMatch(/\[data-oh-story-workbench="drama"\][^{]*oh-drama-workspace-actions[^{]*\{ display: none/u);
  });
});
