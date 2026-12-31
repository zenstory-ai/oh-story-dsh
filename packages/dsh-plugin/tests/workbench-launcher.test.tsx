// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientRuntimeContext, createClientRuntime, type ClientRuntime, type WorkbenchToggleEntry } from "../src/client/client-runtime.js";
import { WorkbenchHeaderToggle, WorkbenchLauncher } from "../src/client/workbench-launcher.js";

const roots: Root[] = [];
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = "";
});

function mount(node: ReactNode): HTMLElement {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  roots.push(root);
  act(() => { root.render(node); });
  return host;
}

describe("workbench button in DSH's Session header", () => {
  const entry = (over: Partial<WorkbenchToggleEntry> = {}): WorkbenchToggleEntry => ({ open: false, unread: false, busy: false, retry: vi.fn(), choose: vi.fn(), ...over });
  const withRuntime = (runtime: ClientRuntime, node: ReactNode) => <ClientRuntimeContext.Provider value={runtime}>{node}</ClientRuntimeContext.Provider>;

  it("opens and closes its own Session's workbench, and is absent where there is none", () => {
    const runtime = createClientRuntime();
    const choose = vi.fn();
    const host = mount(withRuntime(runtime, <WorkbenchHeaderToggle sessionId="s1" />));
    act(() => { runtime.workbenchToggle.set("s2", entry({ open: true, choose })); });
    expect(host.querySelector("button")).toBeNull();
    act(() => { runtime.workbenchToggle.set("s1", entry({ open: false, choose })); });
    const button = host.querySelector("button")!;
    expect([button.getAttribute("aria-label"), button.getAttribute("aria-expanded"), button.textContent]).toEqual(["打开创作工作台", "false", "创作工作台"]);
    act(() => { button.click(); });
    expect(choose).toHaveBeenLastCalledWith("open");
    act(() => { runtime.workbenchToggle.set("s1", entry({ open: true, choose })); });
    expect([button.getAttribute("aria-label"), button.getAttribute("aria-expanded")]).toEqual(["收起创作工作台", "true"]);
    act(() => { button.click(); });
    expect(choose).toHaveBeenLastCalledWith("closed");
  });

  it("leaves the floating button to a Session without a header", () => {
    const runtime = createClientRuntime();
    const chips = () => document.querySelectorAll(".oh-story-launcher").length;
    mount(withRuntime(runtime, <WorkbenchLauncher sessionId="s1" />));
    expect(chips()).toBe(0);
    const choose = vi.fn();
    act(() => { runtime.workbenchToggle.set("s1", entry({ choose })); });
    expect(chips()).toBe(1);
    act(() => { document.querySelector<HTMLButtonElement>(".oh-story-launcher")!.click(); });
    expect(choose).toHaveBeenCalledWith("open");
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    act(() => { root.render(withRuntime(runtime, <WorkbenchHeaderToggle sessionId="s1" />)); });
    expect(chips()).toBe(0);
    act(() => { root.unmount(); });
    expect(chips()).toBe(1);
  });

  it.each([["header", WorkbenchHeaderToggle], ["floating", WorkbenchLauncher]] as const)("says in the %s button that nothing could be read, and asks again once per press", (_place, Button) => {
    const runtime = createClientRuntime();
    const [choose, retry] = [vi.fn(), vi.fn()];
    const host = mount(withRuntime(runtime, <Button sessionId="s1" />));
    act(() => { runtime.workbenchToggle.set("s1", entry({ unread: true, choose, retry })); });
    const button = host.querySelector("button")!;
    expect([button.textContent, button.getAttribute("aria-label"), button.getAttribute("aria-disabled")]).toEqual(["作品没读到，点此重试", null, "false"]);
    act(() => { button.click(); });
    act(() => { runtime.workbenchToggle.set("s1", entry({ unread: true, busy: true, choose, retry })); });
    act(() => { host.querySelector("button")!.click(); });
    expect(host.querySelector("button")!.getAttribute("aria-busy")).toBe("true");
    expect(retry).toHaveBeenCalledTimes(1);
    expect(choose).not.toHaveBeenCalled();
    act(() => { runtime.workbenchToggle.set("s1", entry({ choose })); });
    expect(host.querySelector("button")!.textContent).toBe("创作工作台");
  });

  it("still closes from the header while an open workbench could not be read", () => {
    const runtime = createClientRuntime();
    const choose = vi.fn();
    const host = mount(withRuntime(runtime, <WorkbenchHeaderToggle sessionId="s1" />));
    act(() => { runtime.workbenchToggle.set("s1", entry({ open: true, unread: true, choose })); });
    act(() => { host.querySelector("button")!.click(); });
    expect(choose).toHaveBeenCalledWith("closed");
  });
});
