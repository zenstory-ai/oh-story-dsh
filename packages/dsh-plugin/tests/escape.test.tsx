// @vitest-environment jsdom
import { createRef, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmButton } from "../src/client/confirm-button.js";
import { ProductionStatus } from "../src/client/drama-production-view.js";
import { VideoDetails } from "../src/client/video-details.js";
import { VideoStudio, type VideoProject } from "../src/client/video-studio.js";
import { onEscape } from "../src/client/workbench-ui.js";
import { WorkbenchSettingsPanel } from "../src/client/workbench-settings-panel.js";

/** What DSH's stop shortcut does on `window`: an Escape nobody handled counts towards stopping the Turn. */
let reachedStopShortcut = 0;
const stopShortcut = (event: KeyboardEvent): void => {
  if (event.key === "Escape" && !event.defaultPrevented) reachedStopShortcut += 1;
};

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe(): void { /* no layout in jsdom */ } disconnect(): void { /* nothing observed */ } });
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  // Registered before any component, so a component listening on `window` too would run after it.
  window.addEventListener("keydown", stopShortcut);
  reachedStopShortcut = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => { root.unmount(); });
  window.removeEventListener("keydown", stopShortcut);
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const render = (node: ReactNode): void => { act(() => { root.render(node); }); };
const button = (label: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};
const escape = (): void => {
  act(() => { host.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
};

describe("Escape closes workbench UI without counting towards DSH's stop shortcut", () => {
  it("disarms a confirm button, then leaves the next Escape to DSH", () => {
    render(<ConfirmButton label="丢弃" confirmLabel="确认丢弃" onConfirm={vi.fn()} />);
    act(() => { button("丢弃").click(); });
    expect(host.textContent).toContain("确认丢弃");
    escape();
    expect(host.textContent).toBe("丢弃");
    expect(reachedStopShortcut).toBe(0);
    escape();
    expect(reachedStopShortcut).toBe(1);
  });

  it("closes the drama production details", () => {
    render(<ProductionStatus sessionId="s" diagnostics={[]} onNavigate={vi.fn()} initialPreflight="failed" initialOpen />);
    expect(host.querySelector("#oh-story-production-details")).not.toBeNull();
    escape();
    expect(host.querySelector("#oh-story-production-details")).toBeNull();
    expect(reachedStopShortcut).toBe(0);
  });

  it("closes the video script panel", () => {
    const project: VideoProject = {
      id: "recap", root: "video-recaps/recap", title: "雨夜来信", state: "ready", stage: "complete", stageLabel: "成片已就绪",
      previews: [{ role: "final", label: "成片", path: "video-recaps/recap/outputs/final.mp4", version: "v1", bytes: 1, mimeType: "video/mp4" }],
      artifacts: []
    };
    render(<VideoStudio
      sessionId="s" projects={[project]} files={[]} running={false} projectId="recap" tab="preview" hidden={false} paneId="pane"
      chatOpen canvasByProject={{}} onCanvasChange={vi.fn()} onProject={vi.fn()} onTab={vi.fn()} onWorkbench={vi.fn()} onCollapse={vi.fn()} onChatOpen={vi.fn()} onContinueInChat={vi.fn()}
      editor={{ selected: undefined, buffers: {}, mode: "preview", textareaRef: createRef(), errors: {}, onSelect: vi.fn(), onEdit: vi.fn(), onSave: vi.fn(), onMode: vi.fn(), onConflict: vi.fn(), onUndoConflict: vi.fn(), onDiscuss: vi.fn(), onDiscard: vi.fn(), onRememberPosition: vi.fn(), onRetry: vi.fn() }}
    />);
    const layout = host.querySelector("[data-script-open]");
    act(() => { button("解说稿").click(); });
    expect(layout?.getAttribute("data-script-open")).toBe("true");
    escape();
    expect(layout?.getAttribute("data-script-open")).toBe("false");
    expect(reachedStopShortcut).toBe(0);
  });

  it("leaves an Escape another control already handled alone", () => {
    const close = vi.fn();
    const stop = onEscape(() => host, close);
    host.addEventListener("keydown", (event) => { event.preventDefault(); }, { once: true });
    escape();
    expect(close).not.toHaveBeenCalled();
    escape();
    expect(close).toHaveBeenCalledTimes(1);
    stop();
    escape();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape to an open modal unless the panel is inside it", () => {
    const close = vi.fn();
    const modal = document.body.appendChild(document.createElement("dialog"));
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    const stop = [onEscape(() => host, close)];
    escape();
    expect(close).not.toHaveBeenCalled();
    modal.append(host);
    escape();
    expect(close).toHaveBeenCalledTimes(1);
    stop.forEach((dispose) => { dispose(); });
  });

  it("marks both modal dialogs the way DSH recognises a modal", () => {
    for (const markup of [
      renderToStaticMarkup(<WorkbenchSettingsPanel modes={["story"]} onChange={vi.fn()} onClose={vi.fn()} />),
      renderToStaticMarkup(<VideoDetails sessionId="s" onClose={vi.fn()} />)
    ]) {
      const template = document.createElement("template");
      template.innerHTML = markup;
      expect(template.content.querySelector('dialog[role="dialog"][aria-modal="true"]')).not.toBeNull();
    }
  });
});
