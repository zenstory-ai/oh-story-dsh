import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { READABLE_ZOOM } from "../src/client/canvas-viewport.js";
import { CHAT_END_INSET_VARIABLE } from "../src/client/dsh-dom-contract.js";
import { missingThemeTokens } from "./support/theme-tokens.js";

const source = (name: string): string => readFileSync(new URL(`../src/client/${name}`, import.meta.url), "utf8");
/** The stylesheet without comments and with whitespace collapsed, so selectors compare as written. */
const css = (name: string): string => source(name).replace(/\/\*[\s\S]*?\*\//gu, "").replace(/\s+/gu, " ");

/** The sheets of the bundled workbench.css, in its order, from the build script itself. */
const WORKBENCH_SHEETS = [...readFileSync(new URL("../../../scripts/build-dsh-plugin.ts", import.meta.url), "utf8").matchAll(/"src\/client\/([\w-]+\.css)"/gu)].map((match) => match[1]!);

/** Every declaration block whose selector list contains `selector` exactly, joined. */
function declarations(sheet: string, selector: string): string {
  const blocks: string[] = [];
  for (const match of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    const selectors = (match[1] ?? "").split(",").map((item) => item.trim());
    if (selectors.includes(selector)) blocks.push(match[2] ?? "");
  }
  return blocks.join(";");
}

describe("workbench stylesheet contracts", () => {
  it("spins the refresh buttons while a refresh runs, whatever language their label is in", () => {
    expect(declarations(css("plugin.css"), "[data-refreshing] [data-oh-refresh] svg")).toContain("animation: oh-spin");
    expect(source("toolbar-buttons.tsx")).toMatch(/<button[^\n]*?data-oh-refresh onClick=\{onRefresh\}/u);
    for (const [name, toolbars] of [["game-studio.tsx", 1], ["video-studio.tsx", 1], ["workbench-states.tsx", 1], ["workbench-toolbars.tsx", 2]] as const) {
      expect(source(name).match(/<ToolbarButtons [^\n]*?onRefresh=\{(?:props\.)?onRefresh\}/gu), name).toHaveLength(toolbars);
    }
  });

  it("cancels DSH's Session-panel end reserve on the open workbench scrollport", () => {
    const rule = declarations(css("plugin.css"), "[data-oh-story-scroller][data-oh-story-open]");
    expect(rule).toContain("padding-inline-end: 0");
    expect(rule).toContain(`${CHAT_END_INSET_VARIABLE}: 0px`);
  });

  it("shows the pressed narrow toggle by aria-pressed and keeps real tabs on aria-selected", () => {
    const sheet = css("plugin.css");
    const pressed = declarations(sheet, '.oh-game-mobile-switcher button[aria-pressed="true"]');
    expect(pressed).toContain("background: var(--os-segment-active)");
    // Every segmented control lifts its selected capsule the same way, in both stylesheets.
    for (const tabs of [".oh-game-tabs", ".oh-story-editor-tabs", ".oh-drama-workspace-views", ".oh-video-tabs", ".oh-video-version-tabs"]) {
      expect(declarations(sheet, `${tabs} button[aria-selected="true"]`)).toMatch(/background: var\(--os-segment-active\); box-shadow: var\(--dsw-elevation-soft\)/u);
      expect(css("video-studio.css")).not.toContain(`${tabs} button[aria-selected`);
    }
    expect(declarations(sheet, "[data-oh-story-scroller][data-oh-story-open]")).toContain("--os-segment-active: var(--dsw-alias-bg-layer-3)");
    // The switcher renders aria-pressed (workbench-toolbars.tsx), so no rule may key it on aria-selected again.
    expect(sheet).not.toMatch(/\.oh-game-mobile-switcher button\[aria-selected/u);
    expect(source("workbench-toolbars.tsx")).toMatch(/className="oh-game-mobile-switcher" role="group"[\s\S]{0,600}aria-pressed=\{shown === view\}/u);
  });

  it("stacks game preview banners above the status bar without widening the shell", () => {
    const sheet = css("plugin.css");
    const shell = declarations(sheet, ".oh-game-preview-shell");
    expect(shell).toContain("display: flex");
    expect(shell).toContain("flex-direction: column");
    expect(shell).not.toContain("grid-template-rows");
    expect(sheet).not.toMatch(/\.oh-game-preview-shell[^{]*\{[^}]*grid-template-rows/u);
    expect(declarations(sheet, ".oh-game-preview-shell > *")).toContain("min-width: 0");
    expect(declarations(sheet, ".oh-game-preview-shell > .oh-game-iframe-stage")).toContain("flex: 1 1 0");
    expect(declarations(sheet, ".oh-game-runtime-error-copy span")).toContain("overflow-wrap: anywhere");
    expect(declarations(sheet, ".oh-game-runtime-error")).toContain("flex-wrap: wrap");
    const actions = declarations(sheet, ".oh-game-runtime-error-actions");
    expect(actions).toContain("flex-wrap: wrap");
    expect(actions).not.toContain("flex: none");
  });

  it("fits the final video, of any aspect, inside the player stage", () => {
    const video = declarations(css("video-studio.css"), ".oh-video-player-stage video");
    for (const declaration of ["position:absolute", "inset:0", "width:100%", "height:100%", "object-fit:contain"]) expect(video).toContain(declaration);
  });

  it("puts game documents in one column when the studio is phone-sized, under a header that stays put", () => {
    const sheet = css("plugin.css");
    expect(declarations(sheet, ".oh-game-studio[data-oh-game-compact] .oh-game-documents > nav")).toContain("display: none");
    expect(declarations(sheet, ".oh-game-studio[data-oh-game-compact] .oh-game-doc-picker")).toContain("display: flex");
    expect(declarations(sheet, ".oh-game-document-body > header")).toContain("position: sticky");
    expect(source("game-studio.tsx")).toMatch(/"data-oh-game-compact", studio\.clientWidth <= 580/u);
  });

  it("keeps the document article at full height above its source footer", () => {
    const article = declarations(css("plugin.css"), ".oh-game-document-body > .oh-story-markdown");
    expect(article).toContain("flex: none");
    expect(article).toContain("min-height: auto");
  });

  it("keeps the narrow toggle opaque and on screen, and out of the transcript's scrollport", () => {
    const sheet = css("plugin.css");
    const switcher = declarations(sheet, ".oh-game-mobile-switcher");
    expect(switcher).toContain("position: sticky");
    expect(switcher).toMatch(/background: linear-gradient\(var\(--os-surface-subtle\), var\(--os-surface-subtle\)\), var\(--os-bg\)/u);
    expect(sheet).not.toMatch(/\.oh-game-mobile-switcher \{[^}]*position: absolute/u);
    const layout = css("workbench-layout.css");
    expect(declarations(layout, '[data-oh-story-layout="compact"] .oh-game-mobile-switcher')).toContain("display: flex");
    // Its 制作/文稿 is the one in the switch.
    expect(declarations(layout, '[data-oh-story-layout="compact"] .oh-drama-workspace-views')).toContain("display: none");
    // Beside Chat it is a row above DSH's scrollport, which DSH scrolls messages to the very top of. Only
    // a scrollport that is not positioned leaves the row to DSH's Conversation body, neither clipped nor scrolled.
    const chat = '[data-oh-story-scroller][data-oh-panes="chat"][data-oh-story-layout="compact"]';
    const row = declarations(layout, `${chat} .oh-game-mobile-switcher`);
    expect(row).toMatch(/position: absolute; top: 0; right: 0; left: 0; height: 44px; justify-self: stretch; margin: 0;/u);
    expect(declarations(layout, chat).trim()).toBe("position: static; margin-top: 44px;");
  });

  it("fits 保存, both modes, 复制全文 and 讨论 beside the title of a 320px document", () => {
    const sheet = css("workbench-documents.css");
    expect(sheet).toContain(".oh-story-editor { container: oh-document / inline-size; }");
    const narrow = sheet.slice(sheet.indexOf("@container oh-document (max-width: 420px)"));
    const px = (selector: string, property: string): number => Number(new RegExp(`(?:^|[; ])${property}: (?:0 )?(\\d+)px`, "u").exec(declarations(narrow.slice(narrow.indexOf("{") + 1), selector))?.[1]);
    const [padding, gap, between, tab, discuss] = [
      px(".oh-story-editor > header.oh-document-header", "padding"), px(".oh-story-editor > header.oh-document-header", "gap"), px(".oh-document-header > .oh-story-editor-actions", "gap"),
      px(".oh-document-header .oh-story-editor-tabs button", "padding"), px(".oh-document-header .oh-document-discuss", "padding")
    ];
    // Two characters of 13px each in both modes and in 讨论, 5em of title, 保存 at its 64px and the tray's 8px.
    expect(2 * padding! + 5 * 13 + gap! + 64 + 3 * between! + 2 * (26 + 2 * tab!) + 8 + px(".oh-document-copy", "width") + 26 + 2 * discuss!).toBeLessThanOrEqual(320);
    expect(declarations(narrow, ".oh-document-copy > span")).toContain("clip-path: inset(50%)");
  });

  it("leaves the Chat transcript scrollable in every game and video layout", () => {
    // The scrollport is also the transcript's: clipping it takes the message history away.
    const clipped = [...`${css("plugin.css")} ${css("workbench-layout.css")}`.matchAll(/([^{}]+)\{([^{}]*overflow: hidden[^{}]*)\}/gu)]
      .map((match) => (match[1] ?? "").trim()).filter((selector) => selector.startsWith("[data-oh-story-scroller]") && !/\] [.>[]/u.test(selector.replaceAll(", ", ",")));
    expect(clipped).toEqual(['[data-oh-story-scroller]:is([data-oh-story-workbench="story"], [data-oh-story-workbench="drama"])[data-oh-panes="studio"]']);
  });

  it("folds toolbar buttons to icons before a toolbar takes a second row, and then cuts none of them off", () => {
    const sheet = css("workbench-layout.css");
    expect(sheet).toContain("@container oh-toolbar (max-width: 640px) { .oh-toolbar-fold > span { display: none; }");
    // Novel has no picker to give way, and its buttons always fit.
    expect(declarations(sheet, ".oh-workbench-toolbar")).not.toContain("flex-wrap");
    expect(declarations(sheet, ".oh-workbench-toolbar:not(.oh-story-workspace-toolbar)")).toContain("flex-wrap: wrap");
    // A row breaks where the picker would fall below this basis, or below its name when that is shorter.
    expect(declarations(sheet, ".oh-toolbar-picker")).toMatch(/min-width: 48px; max-width: max-content; flex: 1 1 72px/u);
    expect(declarations(css("plugin.css"), ".oh-story-production-bar")).toContain("flex-wrap: wrap");
    expect(css("plugin.css")).not.toMatch(/\.oh-story-production-bar \{[^}]*nowrap/u);
  });

  it("gives the project's name its room before the stage beside it", () => {
    const sheet = css("workbench-layout.css");
    // The slot asks for no width of its own, so it only gets what the whole name leaves over.
    expect(declarations(sheet, ".oh-toolbar-spare")).toMatch(/flex: 1 1 0; flex-wrap: wrap; overflow: hidden/u);
    expect(source("video-studio.tsx")).toContain('<span className="oh-toolbar-spare"><span className="oh-video-stage-pill"');
  });

  it("keeps the question about two versions within reach in a short window", () => {
    const notices = declarations(css("workbench-documents.css"), ".oh-game-document-notices");
    expect(notices).toContain("max-height: 100%");
    expect(notices).toContain("overflow: auto");
    const layer = (rules: string): number => Number(/z-index: (\d+)/u.exec(rules)?.[1] ?? 0);
    expect(layer(notices)).toBeGreaterThan(layer(declarations(css("plugin.css"), ".oh-game-document-body > header")));
  });

  it("keeps the toolbar clear of the narrow layout's switch by the width the switch has", () => {
    const sheet = css("workbench-layout.css");
    const narrow = sheet.slice(sheet.indexOf('[data-oh-story-layout="compact"] .oh-game-mobile-switcher {'), sheet.indexOf(".oh-workbench-header-toggle {"));
    const room = [...narrow.matchAll(/(?:margin|padding)-right: ([^;]+);/gu)].map((match) => match[1]);
    expect(room.filter((value) => value !== "0")).toEqual(Array.from({ length: 3 }, () => "calc(var(--oh-pane-switch-width, 154px) + 8px)"));
  });

  it("keeps the retained discussion inside the Chat column, above the Composer", () => {
    const anchor = declarations(css("plugin.css"), ".oh-story-context-anchor");
    expect(anchor).toContain("position: sticky");
    expect(anchor).toContain("grid-column: -2 / -1");
    expect(anchor).toMatch(/top: calc\([^;]*var\(--oh-story-composer-height, 152px\) - 10px\)/u);
    expect(declarations(css("plugin.css"), ".oh-story-context-fallback")).toContain("position: absolute");
  });

  it("draws one disclosure chevron instead of the browser's triangle", () => {
    const sheet = css("plugin.css");
    const scope = ".oh-media-settings:not(.oh-video-details-card)";
    expect(declarations(sheet, `${scope} > summary`)).toContain("list-style: none");
    expect(declarations(sheet, `${scope}[open] > summary::before`)).toContain("rotate(45deg)");
    expect(sheet).toContain(":is(.oh-story-production, .oh-game-documents, .oh-story-welcome, .oh-story-tree, .oh-story-jsonl) details > summary::before");
    expect(sheet).not.toContain('content: "›"');
  });

  it("keeps a readable file name beside the editor's save state", () => {
    expect(declarations(css("plugin.css"), ".oh-story-editor-path")).toMatch(/min-width: min\(\d+em, 100%\)/u);
  });

  it("sets 预览 and 编辑 in the same text column", () => {
    const sheet = css("plugin.css");
    expect(declarations(sheet, '.oh-story-editor textarea[data-format="prose"]')).toContain("max(clamp(24px, 6%, 48px), calc((100% - 42rem) / 2))");
    expect(declarations(css("workbench-documents.css"), ".oh-story-document-panel > .oh-story-markdown")).toContain("clamp(24px, 6%, 48px) 64px");
    expect(declarations(sheet, ".oh-story-markdown > :not(.oh-story-markdown-table)")).toContain("max-width: 42rem");
    for (const selector of [".oh-story-editor textarea", ".oh-story-markdown"]) expect(declarations(sheet, selector)).toContain("font: calc(16px + var(--dsh-content-font-delta))/1.85");
  });

  it("narrows table columns with the pane and shades the edge that hides the rest", () => {
    const sheet = css("plugin.css");
    expect(declarations(sheet, ".oh-story-markdown")).toContain("container: oh-markdown / inline-size");
    expect(sheet).toContain("@container oh-markdown (max-width: 42rem) { .oh-story-markdown [data-narrow] { min-width: 5em; white-space: normal; } .oh-story-markdown [data-long][data-narrow] { min-width: 8em; } }");
    const table = declarations(sheet, ".oh-story-markdown-table");
    for (const side of ["left", "right"]) {
      expect(table).toMatch(new RegExp(`var\\(--os-bg\\) 50%, transparent\\) ${side} / 48px 100% no-repeat local`, "u"));
      expect(table).toMatch(new RegExp(`var\\(--os-border\\), transparent\\) ${side} / 16px 100% no-repeat scroll`, "u"));
    }
  });

  it("grows the text of a document with DSH's 字号大小", () => {
    for (const selector of [".oh-story-editor textarea", ".oh-story-markdown", ".oh-story-markdown table"]) {
      expect(declarations(css("plugin.css"), selector)).toMatch(/font: calc\(\d+px \+ var\(--dsh-content-font-delta\)\)\//u);
    }
  });

  it("draws canvas card text at 11px or more in the default view", () => {
    const sheet = css("drama-generate.css");
    for (const selector of [
      ".oh-story-canvas-node-head > div > small",
      ".oh-story-canvas-node-head > div > strong",
      ".oh-story-canvas-node-placeholder",
      ".oh-story-canvas-node-copy",
      ".oh-story-canvas .oh-story-canvas-node-meta span",
      ".oh-story-production .oh-story-canvas-node-actions button",
      ".oh-story-canvas .oh-story-canvas-version-badge",
      ".oh-story-canvas-edge-label",
      ".oh-story-canvas .oh-drama-service-note > span",
      ".oh-story-production .oh-drama-service-note button"
    ]) {
      const size = Number(/(?:font-size:|font:[^;]*?)\s*([\d.]+)px/u.exec(declarations(sheet, selector))?.[1]);
      expect(size * READABLE_ZOOM, selector).toBeGreaterThanOrEqual(11);
    }
  });

  it("gives both batch buttons the same neutral look", () => {
    const sheet = css("plugin.css") + css("drama-generate.css");
    expect(sheet).not.toMatch(/\.oh-story-production-actions button:(?:last|first|nth)[^{]*\{/u);
    expect(declarations(sheet, ".oh-story-production .oh-story-production-actions button")).toContain("background: var(--os-surface-subtle)");
  });

  it("grants preview fullscreen through allow alone", () => {
    expect(source("game-preview.tsx")).toContain('allow="autoplay; fullscreen; gamepad"');
    expect(source("game-preview.tsx")).not.toMatch(/\ballowFullScreen\b/u);
  });

  it("keeps canvas control separators 1px wide without legacy span min-width overrides", () => {
    const pluginSheet = css("plugin.css");
    const gameCanvasSheet = css("game-canvas.css");
    const sep = declarations(pluginSheet, ".oh-canvas-controls-sep");
    expect(sep).toContain("width: 1px");
    expect(sep).toContain("min-width: 0");
    expect(declarations(pluginSheet, ".oh-story-canvas-controls span")).toBe("");
    expect(declarations(gameCanvasSheet, ".oh-game-canvas-controls span")).toBe("");
  });

  it("wraps the canvas toolbar in every layout, as Chat beside the canvas may leave it narrow", () => {
    const sheet = css("plugin.css");
    expect(declarations(sheet, ".oh-story-canvas-toolbar")).toContain("flex-wrap: wrap");
    expect(declarations(sheet, ".oh-story-canvas-controls")).toMatch(/max-width: 100%.*flex-wrap: wrap/u);
  });

  it("gives the welcome card room to avoid default clipping and supports compact mode", () => {
    const sheet = css("plugin.css");
    const welcome = declarations(sheet, ".oh-story-welcome");
    expect(welcome).not.toContain("max-height: 45%");
    expect(declarations(sheet, '.oh-story-welcome[data-compact="true"]')).toContain("max-height: none");
  });

  it("keeps the Novel unified toolbar on one row and avoids clipping drama production details at 420px", () => {
    const sheet = css("plugin.css");
    const storyToolbar = declarations(sheet, ".oh-story-workspace-toolbar");
    expect(storyToolbar).toContain("flex-wrap: nowrap");
    expect(storyToolbar).toContain("min-height: 46px");
    expect(storyToolbar).toContain("grid-column: 1 / 3");
    const details = declarations(sheet, ".oh-story-production:has(> .oh-story-canvas-shell) .oh-story-production-details");
    expect(details).not.toContain("420px");
  });

  it("renders video readable plans as a line-free compact grid and eliminates dashed borders across workbenches", () => {
    const pluginSheet = css("plugin.css");
    const videoSheet = css("video-studio.css");
    const gameCanvasSheet = css("game-canvas.css");

    const plan = declarations(videoSheet, ".oh-video-readable-plan");
    expect(plan).toContain("display:grid");
    expect(plan).toContain("grid-template-columns:repeat(auto-fit,minmax(220px,1fr))");

    const planSection = declarations(videoSheet, ".oh-video-readable-plan>section");
    expect(planSection).toContain("border:0");
    expect(planSection).not.toContain("border-bottom");
    expect(declarations(videoSheet, '.oh-video-readable-plan>section[data-span="full"]')).toContain("grid-column:1 / -1");

    expect(pluginSheet).not.toContain("dashed");
    expect(videoSheet).not.toContain("dashed");
    expect(gameCanvasSheet).not.toContain("dashed");

    expect(declarations(pluginSheet, ".oh-story-markdown h2")).not.toContain("border-bottom");
    expect(declarations(pluginSheet, ".oh-story-markdown th")).not.toContain("border-right");
    expect(declarations(pluginSheet, ".oh-story-markdown td")).not.toContain("border-right");
    expect(declarations(pluginSheet, ".oh-zs-logo-mark")).toContain("--zs-brand-cyan: #22D3EE");
  });

  it("enforces Drama UI/UX polish contracts: badge clearance, header scoping, container queries, contrast, portrait contain, and timeline alignment", () => {
    const pluginSheet = css("plugin.css");

    // #1: Badge stays top-left, never bottom over <video> native controls
    const badge = declarations(pluginSheet, ".oh-drama-overview-media-badge");
    expect(badge).toContain("top: 10px");
    expect(badge).not.toContain("bottom: 10px");

    // #2: Asset card header lays out horizontally so status pill wraps tightly
    const assetHead = declarations(pluginSheet, ".oh-story-asset-head");
    expect(assetHead).toContain("flex-direction: row");
    expect(assetHead).toContain("justify-content: space-between");

    // #5 & #18: Playhead sits below the 20px ruler and tracks share one 26px height
    expect(declarations(pluginSheet, ".oh-story-tl-ruler")).toContain("height: 20px");
    expect(declarations(pluginSheet, ".oh-story-tl-track")).toContain("height: 26px");
    expect(declarations(pluginSheet, ".oh-story-tl-playhead")).toContain("top: 22px");
    expect(declarations(pluginSheet, ".oh-story-sequence-cut-player")).toContain("aspect-ratio: 16 / 9");

    // #6: 合成成片 is DSH's primary button; the active cut keeps a blue deep enough for white text
    expect(declarations(pluginSheet, ".oh-story-production .oh-story-sequence-summary button")).toContain("var(--os-accent-solid)");
    expect(declarations(pluginSheet, '.oh-story-production button.oh-story-tl-cut[data-active="true"]')).toContain("var(--os-timeline-active)");
    expect(declarations(pluginSheet, ".oh-story-production")).toContain("--os-timeline-active: color-mix(in srgb, var(--os-accent) 52%, #0a2463)");

    // #8: Direct child editor header selector so overview header stays left-aligned
    expect(declarations(pluginSheet, ".oh-story-editor header")).toBe("");
    expect(declarations(pluginSheet, ".oh-story-editor > header")).toContain("display: flex");
    expect(declarations(pluginSheet, ".oh-drama-overview-head")).toContain("align-items: flex-start");

    // #9: Container query responsiveness on .oh-story-production
    expect(declarations(pluginSheet, ".oh-story-production")).toContain("container-type: inline-size");
    expect(pluginSheet).toContain("@container (max-width: 920px)");

    // #10: Every still in 设定 shows whole, whatever its kind or orientation
    expect(declarations(pluginSheet, ".oh-story-media-preview")).toContain("object-fit: contain");
    expect(pluginSheet).not.toMatch(/\.oh-story-asset-media[^{}]*\{[^}]*object-fit: cover/u);
    expect(declarations(pluginSheet, '.oh-drama-overview-asset-pic[data-kind="character"] img')).toContain("object-fit: contain");
  });

  it("aligns Drama, Game, and Novel toolbars, controls, and cards to the official DSH visual design language", () => {
    const pluginSheet = css("plugin.css");

    // Borderless-first ghost buttons with DSH's small radius and 13px typography across unified toolbars
    for (const selector of [
      ".oh-story-workspace-actions button",
      ".oh-drama-workspace-actions button",
      ".oh-game-toolbar-actions > button",
      ".oh-story-production .oh-story-tasks-trigger",
      ".oh-story-production .oh-story-status-pill"
    ]) {
      const decl = declarations(pluginSheet, selector);
      expect(decl).toContain("border: 1px solid transparent");
      expect(decl).toContain("background: transparent");
      expect(decl).toContain("var(--dsw-radius-sm)");
      expect(decl).toContain("height: 28px");
    }

    // 28x28 borderless icon buttons
    const iconBtn = declarations(pluginSheet, ".oh-workbench-icon-btn");
    expect(iconBtn).toContain("width: 28px");
    expect(iconBtn).toContain("height: 28px");
    expect(iconBtn).toContain("border: 0");
    expect(iconBtn).toContain("var(--dsw-radius-sm)");

    // Borderless soft segmented trays using light-mode-safe label-primary surface tint
    const openScroller = declarations(pluginSheet, "[data-oh-story-scroller][data-oh-story-open]");
    expect(openScroller).toContain("--os-surface-subtle:");
    expect(openScroller).toContain("--os-surface-hover:");
    expect(openScroller).toContain("--os-success-text:");
    expect(openScroller).toContain("--os-warn-text:");
    expect(openScroller).toContain("--os-danger-text:");
    for (const selector of [".oh-drama-workspace-views", ".oh-game-tabs", ".oh-story-editor-tabs"]) {
      const decl = declarations(pluginSheet, selector);
      expect(decl).toContain("border: 0");
      expect(decl).toContain("background: var(--os-surface-subtle)");
      expect(decl).toContain("border-radius: var(--dsw-radius-md)");
    }

    // DSH-native Popover Select (WorkbenchSelect) + skeleton shimmer
    expect(declarations(pluginSheet, ".oh-select-trigger")).toContain("height: 30px");
    expect(declarations(pluginSheet, ".oh-select-trigger")).toContain("var(--dsw-radius-sm)");
    expect(declarations(pluginSheet, ".oh-loading-state::after")).toContain("oh-skeleton-shimmer");

    // DSH's medium radius on Drama cards
    for (const selector of [
      ".oh-drama-overview-stages",
      ".oh-drama-scene-list",
      ".oh-story-production .oh-drama-overview-shot-card",
      ".oh-story-production .oh-drama-overview-asset-card",
      ".oh-story-shot-card",
      ".oh-story-asset-card",
      ".oh-story-sequence-cut",
      ".oh-story-sequence > ol > li"
    ]) {
      expect(declarations(pluginSheet, selector)).toContain("var(--dsw-radius-md)");
    }

    // Row 2 placement for tree & editor
    expect(css("workbench-layout.css")).toMatch(/> :is\(\.oh-story-tree, \.oh-story-editor\) \{ grid-row: 2;/u);
  });

  it("enforces novice UX polish contracts: single-chevron selects, calm dividers, Novel empty hero, symmetrical toggles, and mobile timeline scroll", () => {
    const pluginSheet = css("plugin.css");

    // Single-chevron native selects (zero double arrows)
    for (const selector of [".oh-story-media-library select", ".oh-story-sequence-main select"]) {
      const decl = declarations(pluginSheet, selector);
      expect(decl).toContain("appearance: none");
      expect(decl).toContain("-webkit-appearance: none");
      expect(decl).toContain("var(--os-chevron)");
    }

    // De-cluttered tree/editor borders & hidden empty header
    const tree = declarations(pluginSheet, ".oh-story-tree");
    expect(tree).toContain("border-top: 0");
    expect(tree).toContain("color-mix(in srgb, var(--dsw-alias-label-primary) 2%, var(--dsw-alias-bg-base))");
    expect(tree).toContain("color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent)");
    expect(declarations(pluginSheet, ".oh-story-editor")).toContain("border-left: 0");
    expect(declarations(pluginSheet, ".oh-story-editor > header[hidden]")).toContain("display: none");
    expect(declarations(pluginSheet, ".oh-story-production-bar")).toContain("color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent)");

    // Empty Novel & Game single-CTA states
    expect(declarations(pluginSheet, ".oh-story-create-empty")).toContain("align-items: center");
    expect(declarations(pluginSheet, ".oh-game-create-empty")).toContain("align-items: center");
    expect(declarations(pluginSheet, ".oh-story-create-primary")).toContain("var(--os-accent-solid)");
    expect(declarations(pluginSheet, ".oh-game-create-empty .oh-game-primary")).toContain("var(--os-accent-solid)");

    // Symmetrical panel toggle styling across Story, Drama, and Game
    for (const selector of [
      ".oh-story-files-toggle",
      ".oh-story-archetypes-toggle",
      ".oh-story-chat-toggle",
      ".oh-drama-files-toggle",
      ".oh-drama-chat-toggle",
      ".oh-game-chat-toggle"
    ]) {
      const decl = declarations(pluginSheet, selector);
      expect(decl).toContain("display: inline-flex");
      expect(decl).toContain("align-items: center");
      expect(decl).toContain("gap: 5px");
      expect(declarations(pluginSheet, `${selector}[aria-expanded="true"]`)).toContain("var(--dsw-alias-button-ghost-active-fill)");
    }

    // Mobile 390px Drama Sequence Timeline horizontal scroll container
    expect(declarations(pluginSheet, ".oh-story-tl-scroll")).toContain("overflow-x: auto");
    expect(declarations(pluginSheet, ".oh-story-tl-scroll")).toContain("-webkit-overflow-scrolling: touch");
    expect(pluginSheet).toContain("@container (max-width: 600px)");
    expect(pluginSheet).toContain(".oh-story-tl-canvas { min-width: 560px; }");
  });

  it("fills primary buttons the way DSH's Button does", () => {
    const sheet = css("plugin.css");
    const root = declarations(sheet, "[data-oh-story-scroller][data-oh-story-open]");
    expect(root).toContain("--os-accent-solid: var(--dsw-alias-button-primary-fill)");
    expect(root).toContain("--os-accent-solid-hover: var(--dsw-alias-button-primary-hover)");
    const saveButton = ".oh-story-save.oh-story-save";
    const buttons: readonly (readonly [string, string])[] = [
      [css("workbench-documents.css"), saveButton],
      [sheet, ".oh-story-production .oh-story-sequence-summary button"],
      [sheet, ".oh-story-create-primary"],
      [sheet, ".oh-game-create-empty .oh-game-primary"],
      [css("video-studio.css"), ".oh-video-preview-empty button"]
    ];
    for (const [source, selector] of buttons) {
      expect(declarations(source, selector)).toMatch(/color: ?var\(--dsw-alias-label-primary-foreground\)/u);
      const weights = [...declarations(source, selector).matchAll(/font(?:-weight)?: ?(\d00)/gu)].map((match) => match[1]);
      if (weights.length > 0) expect(weights.at(-1)).toBe("400");
    }
    expect(declarations(css("video-studio.css"), ".oh-video-studio")).toMatch(/--video-accent-fill:var\(--dsw-alias-button-primary-fill\);.*--video-timeline-active:color-mix/u);
    for (const selector of [".oh-story-production button:disabled", ".oh-select-trigger:disabled", ".oh-select-option:disabled"]) {
      expect(declarations(sheet, selector)).toContain("opacity: .4;");
    }
    expect(declarations(css("workbench-documents.css"), `${saveButton}[aria-disabled="true"]`)).toContain("opacity: .4;");
  });

  it("raises dialogs, menus and 制作详情 on DSH's own surfaces", () => {
    const sheet = css("plugin.css");
    const video = css("video-studio.css");
    for (const dialog of [declarations(sheet, ".oh-workbench-settings"), declarations(video, ".oh-video-details")]) {
      expect(dialog).toMatch(/border: ?0;/u);
      expect(dialog).toMatch(/border-radius: ?var\(--dsw-radius-panel\)/u);
      expect(dialog).toContain("var(--dsw-alias-bg-layer-2)");
      expect(dialog).toContain("var(--dsw-elevation-prominent)");
    }
    expect(declarations(sheet, ".oh-workbench-settings")).toContain("overflow: hidden;");
    expect(declarations(sheet, ".oh-workbench-settings-scroll")).toContain("overflow: auto;");
    expect(declarations(video, ".oh-video-details-header")).toContain("background:var(--vbg)");
    expect(sheet).toContain(":is(.oh-workbench-settings, .oh-video-details)::backdrop { background: var(--dsw-alias-bg-mask-1); }");
    expect(video).not.toContain("::backdrop");
    for (const menu of [".oh-workbench-switcher-menu", ".oh-select-menu"]) {
      const card = declarations(sheet, menu);
      for (const token of ["--dsw-menu-surface-fill", "--dsw-menu-backdrop-filter", "--dsw-radius-lg", "--dsw-elevation-prominent"]) expect(card).toContain(`var(${token})`);
      expect(card).not.toContain("var(--os-bg)");
    }
    for (const row of ['.oh-workbench-switcher-menu [role="menuitemradio"]', ".oh-select-option"]) {
      expect(declarations(sheet, row)).toContain("min-height: 34px");
      expect(declarations(sheet, row)).toContain("border-radius: var(--dsw-radius-md)");
    }
    // The trailing check alone marks the choice, in the text colour.
    expect(sheet).not.toMatch(/\.oh-(?:select-option|workbench-switcher-menu)[^{},]*\[aria-(?:selected|checked)="true"\]/u);
    expect(declarations(sheet, ".oh-select-check")).not.toContain("color:");
    const popover = declarations(sheet, ".oh-story-production-details");
    expect(popover).toContain("--os-bg: var(--dsw-alias-bg-layer-2)");
    expect(popover).toContain("var(--dsw-elevation-prominent)");
  });

  it("marks the open document with DSH's neutral row fill", () => {
    for (const selector of ['.oh-story-tree nav button[aria-current="page"]', '.oh-game-documents nav button[aria-current="page"]']) {
      expect(declarations(css("plugin.css"), selector).trim()).toBe("color: var(--os-fg); background: var(--dsw-alias-interactive-bg-active);");
    }
    for (const selector of [".oh-story-tree nav button", ".oh-game-documents nav button"]) {
      expect(declarations(css("plugin.css"), selector)).toContain("border-radius: var(--dsw-radius-md)");
    }
  });

  it("sizes the switch and the settings checkbox as DSH does", () => {
    const sheet = css("plugin.css");
    const track = declarations(sheet, ".oh-story-plugin-switch");
    for (const value of ["box-sizing: border-box", "width: 36px", "height: 20px", "padding: 2px", "border: 0"]) expect(track).toContain(value);
    expect(declarations(sheet, ".oh-story-plugin-switch > i")).toContain("transition: transform");
    const checkbox = declarations(sheet, ".oh-workbench-settings input");
    for (const value of ["width: 16px", "height: 16px", "appearance: none"]) expect(checkbox).toContain(value);
  });

  it("keeps the writing strip's sentence still and pulses only its dot", () => {
    const sheet = css("workbench-states.css");
    expect(declarations(sheet, ".oh-story-stream")).toContain("color: var(--os-fg)");
    expect(declarations(sheet, ".oh-story-stream::first-letter")).toContain("color: var(--oh-stream-dot)");
    expect(sheet).toMatch(/@keyframes oh-stream-dot \{ to \{ --oh-stream-dot: [^;]+; \} \}/u);
    // ::first-letter only finds the dot while the strip's text starts with it.
    const strips = readdirSync(new URL("../src/client/", import.meta.url)).filter((name) => name.endsWith(".tsx")).map(source).filter((text) => text.includes("oh-story-stream"));
    expect(strips).not.toEqual([]);
    for (const strip of strips) expect(strip).toMatch(/className="oh-story-stream"[^>]*>● /u);
  });

  it("gives a media service's fields and 保存 the size and fill of DSH's own controls", () => {
    const sheet = css("media-services.css");
    const input = declarations(sheet, ".oh-media-editor .oh-media-field input");
    for (const value of ["height: 32px", "font: 14px/22px", "border-radius: var(--dsw-radius-md)", "border: .5px solid var(--dsw-alias-border-l4)"]) expect(input).toContain(value);
    expect(declarations(sheet, ".oh-media-services .oh-media-button[data-primary]")).toContain("background: var(--dsw-alias-button-primary-fill)");
    // DSH's plugin page is outside the workbench, where its own variables are not set.
    expect(sheet).not.toMatch(/var\(--(?:os|vb|vfg|video)/u);
  });

  it("sets workbench text in whole pixels, 12px or more", () => {
    // The three that stay at DSH's own 11px: a keycap in a tooltip, a notice's details and the inspect button of a tool card.
    const small = new Set([".oh-tooltip-keys kbd", ".oh-notice-details", ".oh-story-tool-body button"]);
    for (const name of WORKBENCH_SHEETS) {
      const odd = [...css(name).matchAll(/([^{}]+)\{([^{}]*)\}/gu)].flatMap(([, selector = "", body = ""]) => (
        [...body.matchAll(/(?:font(?:-size)?|--os-mono): ?([^;]*)/gu)].flatMap(([, value = ""]) => {
          const size = /(?<![\w./-])([\d.]+)px/u.exec(value)?.[1];
          return size === undefined || (Number.isInteger(Number(size)) && Number(size) >= (small.has(selector.trim()) ? 11 : 12)) ? [] : [`${name}: ${selector.trim()} ${size}px`];
        })
      ));
      expect(odd).toEqual([]);
    }
  });

  it("rounds corners with DSH's radius tokens only", () => {
    for (const name of WORKBENCH_SHEETS) {
      const raw = [...css(name).matchAll(/border-radius: ?([^;}]*)/gu)].map(([, value = ""]) => value.trim()).filter((value) => /\d(?:px|rem|em)\b/u.test(value) && value !== "999px");
      expect(raw, name).toEqual([]);
    }
  });

  it("keeps colours of its own to the few named variables no theme can supply", () => {
    // The logo, the dark stages behind artwork and players, the label drawn over artwork, and the
    // deep end each active timeline block is mixed towards so that white text stays readable on it.
    const own = new Set(["--zs-brand-cyan", "--game-stage", "--video-stage", "--os-media-frame", "--os-media-label", "--os-timeline-active", "--video-timeline-active", "--video-success-fill"]);
    const literal = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(/iu;
    for (const name of WORKBENCH_SHEETS) {
      const stray = [...css(name).matchAll(/(?<=[{;]\s*)([\w-]+): ?([^;{}]*)/gu)]
        .filter(([, property = "", value = ""]) => literal.test(value) && !own.has(property)).map(([declaration]) => declaration);
      expect(stray, name).toEqual([]);
    }
  });

  it("explains a button with DSH's tooltip, not the browser's", () => {
    // A `title` stays where it completes a cut-off name or gives the reason a button is disabled; both are computed.
    for (const name of readdirSync(new URL("../src/client/", import.meta.url)).filter((file) => file.endsWith(".tsx"))) {
      expect(source(name).match(/<button\b[^<]*?\stitle="[^"]*"/gu), name).toBeNull();
    }
  });

  it("keeps a studio's question about a document in view while the page scrolls under it", () => {
    expect(declarations(css("plugin.css"), ".oh-game-document-body")).toContain("overflow: auto");
    const rule = declarations(css("workbench-documents.css"), ".oh-game-document-notices");
    expect(rule).toContain("position: sticky");
    expect(rule).toContain("bottom: 0");
    expect(rule).toContain("background: var(--os-bg)");
  });

  it("bundles every sheet after the base one", () => {
    const files = readdirSync(new URL("../src/client/", import.meta.url)).filter((name) => name.endsWith(".css"));
    expect([...WORKBENCH_SHEETS].sort()).toEqual(files.sort());
    expect(WORKBENCH_SHEETS[0]).toBe("plugin.css");
  });

  it("opts every pill and circle out of DSH's superellipse corners", () => {
    for (const name of WORKBENCH_SHEETS) {
      const square = [...css(name).matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
        .filter(([, , body = ""]) => /border-radius: ?(?:999px|50%)/u.test(body) && !/corner-shape: ?round/u.test(body))
        .map(([, selector = ""]) => `${name}: ${selector.trim()}`);
      expect(square).toEqual([]);
    }
  });

  it("stops motion for every workbench sheet in one place", () => {
    const sheets = WORKBENCH_SHEETS.map(css).join(" ");
    expect(sheets.match(/prefers-reduced-motion/gu)).toHaveLength(1);
    const rule = /@media \(prefers-reduced-motion: reduce\) \{([^{}]*)\{([^{}]*)\}/u.exec(sheets);
    for (const root of [".oh-story-split-surface", ".oh-story-welcome", ".oh-story-plugin-config", "*::before", "*::after", "*::backdrop", ".oh-tooltip"]) expect(rule?.[1]).toContain(root);
    expect(rule?.[2]).toContain("animation: none !important; transition: none !important;");
  });

  it("reads only style tokens the default line's DSH theme defines", async () => {
    // scripts/typecheck-hosts.ts runs the same check against every other line.
    expect(await missingThemeTokens(resolve(import.meta.dirname, ".."))).toEqual([]);
  });
});
