// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Config } from "../src/config.js";
import { TruncatedBanner, WORKBENCH_LIMITS, WorkbenchLimits } from "../src/client/workbench-limits.js";
import { OhStoryPluginConfig, WelcomeGuideController, type WelcomeConfigForm } from "../src/client/welcome-guide.js";

type Snapshot = ReturnType<WelcomeConfigForm["getSnapshot"]>;

function createForm(initial: Partial<Snapshot> = {}, accept = true) {
  const listeners = new Set<() => void>();
  let snapshot: Snapshot = { status: "ready", writable: true, value: { workspaceFileLimit: 10_000, editorMaxBytes: 2_097_152 }, base: undefined, user: undefined, revision: 1, ...initial };
  const set = vi.fn(async (field: string, value: boolean | number) => {
    if (accept) {
      snapshot = { ...snapshot, value: { ...snapshot.value, [field]: value } };
      for (const listener of listeners) listener();
    }
    return accept;
  });
  const form: WelcomeConfigForm = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    set
  };
  return { form, set };
}

describe("workbench limits on the plugin's settings form", () => {
  let host: HTMLElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
    vi.unstubAllGlobals();
  });
  const field = (label: string): HTMLInputElement => host.querySelector<HTMLInputElement>(`input[aria-label^="${label}"]`)!;
  const type = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  };

  it("offers exactly the range the Host accepts", () => {
    for (const { field: name, min, max, scale } of WORKBENCH_LIMITS) {
      for (const value of [min, max]) expect(Config({ [name]: value * scale })[name].get()).toBe(value * scale);
      for (const value of [min - 1, max + 1]) expect(() => Config({ [name]: value * scale }), `${name} ${String(value)}`).toThrow();
    }
  });

  it("saves a valid number in the setting's own unit and refuses one out of range", async () => {
    const { form, set } = createForm();
    await act(async () => { root.render(<WorkbenchLimits form={form} />); });
    expect(field("工作区文件上限").value).toBe("10000");
    expect(field("单个文件大小上限").value).toBe("2048");
    await type(field("工作区文件上限"), "20000");
    await type(field("单个文件大小上限"), "4096");
    expect(set.mock.calls).toEqual([["workspaceFileLimit", 20_000], ["editorMaxBytes", 4_194_304]]);
    await type(field("工作区文件上限"), "10");
    expect(set).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("1000 至 30000");
  });

  it("keeps the typed number and says so when DSH refuses the write", async () => {
    const { form } = createForm({}, false);
    await act(async () => { root.render(<WorkbenchLimits form={form} />); });
    await type(field("工作区文件上限"), "20000");
    expect(field("工作区文件上限").value).toBe("20000");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("未能保存");
  });

  it("appears on the plugin's form only while DSH can answer for the settings", () => {
    const controller = new WelcomeGuideController(() => undefined);
    const markup = () => renderToStaticMarkup(<OhStoryPluginConfig controller={controller} />);
    expect(markup()).not.toContain("工作区文件上限");
    const disconnect = controller.connectForm(createForm({ writable: false }).form);
    expect(markup()).toMatch(/aria-label="工作区文件上限（个）"[^>]*disabled/u);
    disconnect();
    controller.connectForm(createForm({ status: "unavailable" }).form);
    expect(markup()).not.toContain("工作区文件上限");
  });

  it("names the limit and the setting where the listing stopped", () => {
    expect(renderToStaticMarkup(<TruncatedBanner limit={10_000} />)).toMatch(/超过 10000 个文件，其余文件未列出.*「工作区文件上限」/u);
  });
});
