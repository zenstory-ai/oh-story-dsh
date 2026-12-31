// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientRuntimeContext, createClientRuntime, type ClientRuntime } from "../src/client/client-runtime.js";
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
  const withRuntime = (runtime: ClientRuntime, node: ReactNode) => <ClientRuntimeContext.Provider value={runtime}>{node}</ClientRuntimeContext.Provider>;

  it("opens and closes its own Session's workbench, and is absent where there is none", () => {
    const runtime = createClientRuntime();
    const choose = vi.fn();
    const host = mount(withRuntime(runtime, <WorkbenchHeaderToggle sessionId="s1" />));
    act(() => { runtime.workbenchToggle.set("s2", { open: true, error: undefined, choose }); });
    expect(host.querySelector("button")).toBeNull();
    act(() => { runtime.workbenchToggle.set("s1", { open: false, error: undefined, choose }); });
    const button = host.querySelector("button")!;
    expect([button.getAttribute("aria-label"), button.getAttribute("aria-expanded"), button.textContent]).toEqual(["打开创作工作台", "false", "创作工作台"]);
    act(() => { button.click(); });
    expect(choose).toHaveBeenLastCalledWith("open");
    act(() => { runtime.workbenchToggle.set("s1", { open: true, error: undefined, choose }); });
    expect([button.getAttribute("aria-label"), button.getAttribute("aria-expanded")]).toEqual(["收起创作工作台", "true"]);
    act(() => { button.click(); });
    expect(choose).toHaveBeenLastCalledWith("closed");
  });

  it("leaves the floating button to a Session without a header", () => {
    const runtime = createClientRuntime();
    const chips = () => document.querySelectorAll(".oh-story-launcher").length;
    mount(withRuntime(runtime, <WorkbenchLauncher sessionId="s1" error={undefined} onOpen={vi.fn()} />));
    expect(chips()).toBe(1);
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    act(() => { root.render(withRuntime(runtime, <WorkbenchHeaderToggle sessionId="s1" />)); });
    expect(chips()).toBe(0);
    act(() => { root.unmount(); });
    expect(chips()).toBe(1);
  });
});
