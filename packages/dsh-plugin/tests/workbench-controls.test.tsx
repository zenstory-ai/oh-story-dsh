// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmButton } from "../src/client/confirm-button.js";
import { CreativeCanvas } from "../src/client/creative-canvas.js";
import { WorkbenchNotice } from "../src/client/workbench-notice.js";
import { placeTooltip, WorkbenchTooltip } from "../src/client/workbench-tooltip.js";

let surface: HTMLElement;
let host: HTMLElement;
let root: Root;
const showPopover = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  showPopover.mockClear();
  // jsdom has no popovers.
  HTMLElement.prototype.showPopover = showPopover;
  surface = document.body.appendChild(document.createElement("div"));
  surface.className = "oh-story-split-surface";
  host = surface.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => { root.unmount(); });
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const render = (node: ReactNode): void => { act(() => { root.render(node); }); };
const button = (name: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? item.textContent) === name);
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
};
const pointer = (target: Element, type: string, pointerType: string): void => {
  act(() => { target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, relatedTarget: null }), { pointerType })); });
};
const escape = (): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  act(() => { (document.activeElement ?? document.body).dispatchEvent(event); });
  return event;
};
const bubble = (): Element | null => document.querySelector('[role="tooltip"]');

describe("WorkbenchTooltip", () => {
  const anchor = (): void => {
    render(<WorkbenchTooltip label="刷新项目" keys={["⌘", "R"]}><button type="button" aria-label="刷新" aria-describedby="own">x</button></WorkbenchTooltip>);
  };

  it("waits half a second under the pointer and leaves with it", () => {
    anchor();
    pointer(button("刷新"), "pointerover", "mouse");
    act(() => { vi.advanceTimersByTime(499); });
    expect(bubble()).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(bubble()?.textContent).toBe("刷新项目⌘R");
    pointer(button("刷新"), "pointerout", "mouse");
    expect(bubble()).toBeNull();
  });

  it("never opens for a touch, or for a pointer that has already left", () => {
    anchor();
    pointer(button("刷新"), "pointerover", "touch");
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(bubble()).toBeNull();
    pointer(button("刷新"), "pointerover", "mouse");
    pointer(button("刷新"), "pointerout", "mouse");
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(bubble()).toBeNull();
  });

  it("opens at once on keyboard focus, as a described popover inside the workbench", () => {
    anchor();
    act(() => { button("刷新").focus(); });
    expect(bubble()?.getAttribute("popover")).toBe("manual");
    expect(showPopover.mock.contexts).toEqual([bubble()]);
    expect(bubble()?.parentElement).toBe(surface);
    expect(button("刷新").getAttribute("aria-describedby")).toBe(`own ${bubble()?.id ?? ""}`);
    act(() => { button("刷新").blur(); });
    expect(bubble()).toBeNull();
    expect(button("刷新").getAttribute("aria-describedby")).toBe("own");
  });

  it("mounts inside the dialog that holds its anchor, which would make anything outside inert", () => {
    render(<dialog open><p><WorkbenchTooltip label="关闭"><button type="button">x</button></WorkbenchTooltip></p></dialog>);
    act(() => { button("x").focus(); });
    expect(bubble()?.parentElement?.tagName).toBe("DIALOG");
  });

  it("closes on Escape without taking the key, and on activation", () => {
    const onClick = vi.fn();
    render(<WorkbenchTooltip label="刷新项目"><button type="button" onClick={onClick}>刷新</button></WorkbenchTooltip>);
    act(() => { button("刷新").focus(); });
    expect(bubble()).not.toBeNull();
    expect(escape().defaultPrevented).toBe(false);
    expect(bubble()).toBeNull();
    act(() => { button("刷新").blur(); button("刷新").focus(); });
    expect(bubble()).not.toBeNull();
    act(() => { button("刷新").click(); });
    expect(onClick).toHaveBeenCalledOnce();
    expect(bubble()).toBeNull();
  });

  it("flips to the side with room, then stays 12px inside the window", () => {
    const viewport = { width: 400, height: 300 };
    const size = { width: 100, height: 26 };
    const at = (left: number, top: number) => ({ left, right: left + 28, top, bottom: top + 28 });
    expect(placeTooltip(at(200, 100), size, viewport, "bottom")).toEqual({ left: 164, top: 136 });
    expect(placeTooltip(at(200, 260), size, viewport, "bottom")).toEqual({ left: 164, top: 226 });
    expect(placeTooltip(at(4, 100), size, viewport, "left")).toEqual({ left: 42, top: 101 });
    expect(placeTooltip(at(370, 100), size, viewport, "bottom")).toEqual({ left: 288, top: 136 });
    expect(placeTooltip(at(0, 0), { width: 390, height: 290 }, viewport, "bottom")).toEqual({ left: 12, top: 12 });
  });
});

describe("WorkbenchNotice", () => {
  it("says one sentence, offers one action and folds the technical text", () => {
    const onAction = vi.fn();
    render(<WorkbenchNotice message="暂时读不到作品，文件还在你的文件夹里" action={{ label: "重试", onAction }} details="HTTP 502" />);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("暂时读不到作品，文件还在你的文件夹里");
    const details = host.querySelector<HTMLElement>(".oh-notice-details");
    expect(details?.hidden).toBe(true);
    act(() => { button("详情").click(); });
    expect(button("详情").getAttribute("aria-expanded")).toBe("true");
    expect(details?.hidden).toBe(false);
    act(() => { button("重试").click(); });
    expect(onAction).toHaveBeenCalledOnce();
    render(<WorkbenchNotice message="正在重试" role="status" action={{ label: "重试", onAction, busy: true }} />);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("正在重试");
    expect(button("重试").disabled).toBe(true);
    expect(host.textContent).not.toContain("详情");
  });
});

describe("ConfirmButton", () => {
  const arm = (onConfirm = vi.fn()): typeof onConfirm => {
    render(<><ConfirmButton label="丢弃" confirmLabel="确认丢弃" onConfirm={onConfirm} /><button type="button">别处</button></>);
    act(() => { button("丢弃").focus(); button("丢弃").click(); });
    return onConfirm;
  };

  it("stays armed until the creator answers, with focus on 取消", () => {
    arm();
    expect(document.activeElement).toBe(button("取消"));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(document.activeElement).toBe(button("取消"));
  });

  it("returns focus to the original button after 取消, Escape and confirming", () => {
    const onConfirm = arm();
    act(() => { button("取消").click(); });
    expect(document.activeElement).toBe(button("丢弃"));
    act(() => { button("丢弃").click(); });
    escape();
    expect(document.activeElement).toBe(button("丢弃"));
    act(() => { button("丢弃").click(); });
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => { button("确认丢弃").focus(); button("确认丢弃").click(); });
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(button("丢弃"));
  });

  it("disarms when focus leaves, without pulling it back from where it went", () => {
    arm();
    act(() => { button("别处").focus(); });
    expect(host.textContent).toBe("丢弃别处");
    expect(document.activeElement).toBe(button("别处"));
  });

  it("stays armed when only the window loses focus", () => {
    arm();
    act(() => { button("取消").dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null })); });
    expect(host.textContent).toBe("确认丢弃取消别处");
  });

  it("keeps a press on 确认 from blurring 取消 first", () => {
    arm();
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    act(() => { button("确认丢弃").dispatchEvent(press); });
    expect(press.defaultPrevented).toBe(true);
  });
});

describe("CreativeCanvas controls", () => {
  it("draws zoom, deselect and play as icons with names and tooltips instead of typed symbols", () => {
    const onChange = vi.fn();
    vi.stubGlobal("ResizeObserver", class { observe(): void { /* no layout in jsdom */ } disconnect(): void { /* nothing observed */ } });
    render(<CreativeCanvas
      nodes={[{ id: "play", kind: "preview", title: "试玩", eyebrow: "可玩版本", initial: { x: 0, y: 0 }, width: 200, height: 120 }]}
      edges={[]} state={{ positions: {}, selectedId: "play" }} onChange={onChange} onOpen={vi.fn()} onContinueInChat={vi.fn()}
      renderNodeActions={() => null} renderContextActions={() => null} ariaLabel="画布" helpText="拖动" empty={{ title: "", description: "", actionLabel: "", onAction: vi.fn() }}
    />);
    expect(host.textContent).not.toMatch(/[−＋×•▶]/u);
    expect(host.querySelector("[title]")).toBeNull();
    expect(host.querySelector(".oh-game-canvas-node-play > svg")).not.toBeNull();
    for (const [name, tip] of [["缩小画布", "缩小-"], ["放大画布", "放大+"], ["取消选中", "取消选中Esc"]] as const) {
      expect(button(name).querySelector("svg")).not.toBeNull();
      act(() => { button(name).focus(); });
      expect(bubble()?.textContent).toBe(tip);
    }
    act(() => { button("取消选中").click(); });
    expect(onChange).toHaveBeenLastCalledWith({ positions: {}, selectedId: undefined });
    vi.unstubAllGlobals();
  });
});
