import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHAT_END_INSET_VARIABLE } from "../src/client/dsh-dom-contract.js";

const source = (name: string): string => readFileSync(new URL(`../src/client/${name}`, import.meta.url), "utf8");
/** The stylesheet without comments and with whitespace collapsed, so selectors compare as written. */
const css = (name: string): string => source(name).replace(/\/\*[\s\S]*?\*\//gu, "").replace(/\s+/gu, " ");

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
  it("cancels DSH's Session-panel end reserve on the open workbench scrollport", () => {
    const rule = declarations(css("plugin.css"), "[data-oh-story-scroller][data-oh-story-open]");
    expect(rule).toContain("padding-inline-end: 0");
    expect(rule).toContain(`${CHAT_END_INSET_VARIABLE}: 0px`);
  });

  it("shows the pressed narrow toggle by aria-pressed and keeps real tabs on aria-selected", () => {
    const sheet = css("plugin.css");
    const pressed = declarations(sheet, '.oh-game-mobile-switcher button[aria-pressed="true"]');
    expect(pressed).toMatch(/background: var\(--dsw-alias-button-ghost-active-fill\)/u);
    expect(pressed).toMatch(/font-weight: 600/u);
    expect(declarations(sheet, '.oh-game-tabs button[aria-selected="true"]')).toBe(pressed);
    // The switcher renders aria-pressed (index.tsx), so no rule may key it on aria-selected again.
    expect(sheet).not.toMatch(/\.oh-game-mobile-switcher button\[aria-selected/u);
    expect(source("index.tsx")).toMatch(/className="oh-game-mobile-switcher" role="group"[\s\S]{0,600}aria-pressed=\{compactPane === pane\}/u);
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

  it("keeps the document article at full height above its source footer", () => {
    const article = declarations(css("plugin.css"), ".oh-game-document-body > .oh-story-markdown");
    expect(article).toContain("flex: none");
    expect(article).toContain("min-height: auto");
  });

  it("keeps the narrow video toggle on screen and the first transcript line below it", () => {
    const sheet = css("plugin.css");
    const video = declarations(sheet, '[data-oh-story-scroller][data-oh-story-workbench="video"][data-oh-story-layout="compact"] .oh-game-mobile-switcher');
    expect(video).toContain("position: sticky");
    expect(video).not.toContain("position: absolute");
    for (const workbench of ["story", "video"]) {
      expect(declarations(sheet, `[data-oh-story-scroller][data-oh-story-workbench="${workbench}"][data-oh-story-layout="compact"][data-oh-studio-pane="chat"] [data-oh-story-chat-flow]`)).toMatch(/padding-top: \d+px/u);
    }
  });

  it("keeps a readable file name beside the editor's save state", () => {
    expect(declarations(css("plugin.css"), ".oh-story-editor-path")).toMatch(/min-width: min\(\d+em, 100%\)/u);
  });

  it("grants preview fullscreen through allow alone", () => {
    expect(source("index.tsx")).toContain('allow="autoplay; fullscreen; gamepad"');
    expect(source("index.tsx")).not.toMatch(/\ballowFullScreen\b/u);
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

  it("gives the welcome card room to avoid default clipping and supports compact mode", () => {
    const sheet = css("plugin.css");
    const welcome = declarations(sheet, ".oh-story-welcome");
    expect(welcome).not.toContain("max-height: 45%");
    expect(declarations(sheet, '.oh-story-welcome[data-compact="true"]')).toContain("max-height: none");
  });

  it("keeps wide story mode tabs and settings gear on one row and avoids clipping drama production details at 420px", () => {
    const sheet = css("plugin.css");
    expect(declarations(sheet, ".oh-story-workbench-nav")).toContain("flex-wrap: nowrap");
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
});
