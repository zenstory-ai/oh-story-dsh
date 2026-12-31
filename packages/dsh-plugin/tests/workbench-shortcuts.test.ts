// @vitest-environment jsdom
import type { ShortcutFixedInput, Shortcuts } from "@deepseek-ai/dsh-client-shortcuts/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClientRuntime } from "../src/client/client-runtime.js";
import { I18nStore } from "../src/client/i18n.js";
import { WorkbenchShortcuts, type WorkbenchCommand } from "../src/client/workbench-shortcuts.js";
import { localeService } from "./support/i18n.js";

type Fixed = Parameters<Shortcuts["registerFixed"]>[0];
type Command = Parameters<Shortcuts["register"]>[0];
type KeyInput = Extract<ShortcutFixedInput, { type: "keydown" }>;

/** DSH's service as a plugin sees it: fixed input first, from one window listener. */
function service(platform: "macos" | "windows") {
  const fixed: Fixed[] = [];
  const commands: Command[] = [];
  const observers = new Set<(input: ShortcutFixedInput) => void>();
  const onKeyDown = (event: KeyboardEvent): void => {
    const input: KeyInput = {
      type: "keydown",
      gesture: { code: event.code, control: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey, repeat: event.repeat, composing: event.isComposing, defaultPrevented: event.defaultPrevented },
      context: { region: "page", modal: null, target: event.target instanceof Element ? event.target : null },
      consume: () => { event.preventDefault(); }
    };
    for (const observer of observers) observer(input);
  };
  window.addEventListener("keydown", onKeyDown);
  cleanups.push(() => { window.removeEventListener("keydown", onKeyDown); });
  const value = {
    platform,
    registerFixed: (command: Fixed) => { fixed.push(command); return () => { fixed.splice(fixed.indexOf(command), 1); }; },
    register: (command: Command) => { commands.push(command); return () => { commands.splice(commands.indexOf(command), 1); }; },
    observeFixedInput: (listener: (input: ShortcutFixedInput) => void) => { observers.add(listener); return () => { observers.delete(listener); }; },
    describeBinding: () => ({ keys: platform === "macos" ? ["⌘", "S"] : ["Ctrl", "+", "S"] })
  } as unknown as Shortcuts;
  return { value, fixed, commands };
}

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); document.body.innerHTML = ""; });

const press = (init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { key: "s", code: "KeyS", bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

function workbench(available: readonly WorkbenchCommand[] = ["save"]) {
  const run = vi.fn();
  const shortcuts = new WorkbenchShortcuts(new I18nStore());
  cleanups.push(shortcuts.listen(), shortcuts.publish((command) => available.includes(command) ? () => { run(command); } : undefined));
  return { shortcuts, run };
}

describe("workbench shortcuts", () => {
  it("saves once per press, with and without DSH's shortcut service", () => {
    const { shortcuts, run } = workbench();
    expect(press({ metaKey: true }).defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    const dsh = service("macos");
    const disconnect = shortcuts.connect(dsh.value);
    expect(press({ metaKey: true }).defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
    press({ ctrlKey: true });
    expect(run).toHaveBeenCalledTimes(3);
    disconnect();
    expect(dsh.fixed).toEqual([]);
    expect(dsh.commands).toEqual([]);
    press({ metaKey: true });
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("saves with DSH's physical S and with the key that types s, on any layout", () => {
    const { shortcuts, run } = workbench();
    cleanups.push(shortcuts.connect(service("macos").value));
    const saves = (init: KeyboardEventInit): [boolean, number] => {
      run.mockClear();
      return [press({ metaKey: true, ...init }).defaultPrevented, run.mock.calls.length];
    };
    expect(saves({ key: "s", code: "Semicolon" })).toEqual([true, 1]); // Dvorak
    expect(saves({ key: "S", code: "KeyD" })).toEqual([true, 1]); // Colemak with caps lock
    expect(saves({ key: "ы", code: "KeyS" })).toEqual([true, 1]); // Russian
    expect(saves({ key: ";", code: "Semicolon" })).toEqual([false, 0]);
    expect(saves({ key: "s", code: "Semicolon", shiftKey: true })).toEqual([false, 0]);
  });

  it("neither saves a word still being composed nor leaves the key to the browser", () => {
    const { shortcuts, run } = workbench();
    cleanups.push(shortcuts.connect(service("macos").value));
    expect(press({ metaKey: true, isComposing: true }).defaultPrevented).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it("reserves ⌘S under 保存文稿 and leaves the other commands without a key", () => {
    const { shortcuts } = workbench();
    const { value, fixed, commands } = service("macos");
    cleanups.push(shortcuts.connect(value));
    expect(fixed.map(({ label, keys, bindings }) => [label(), keys, bindings])).toEqual([
      ["保存文稿", ["⌘", "S"], [{ code: "KeyS", modifiers: ["primary"] }, { code: "KeyS", modifiers: ["control"] }]]
    ]);
    expect(commands.map(({ label, defaults }) => [label(), defaults])).toEqual([
      ["展开或收起创作工作台", {}], ["显示或隐藏目录", {}], ["切换阅读与编辑", {}], ["上一章", {}], ["下一章", {}]
    ]);
  });

  it("names its commands in DSH's language, also for a list DSH refreshes first, and is found in both", () => {
    const { i18n, shortcuts } = createClientRuntime();
    const { value, fixed, commands } = service("macos");
    const locale = localeService("en");
    const labels = (): readonly string[] => [...fixed, ...commands].map(({ label }) => label());
    let refreshed: readonly string[] = [];
    // DSH's own service follows the language too, and it was there before the plugin.
    cleanups.push(locale.service.subscribe(() => { refreshed = labels(); }), i18n.connect(locale.service), shortcuts.connect(value));
    expect(labels()).toEqual(["Save document", "Open or close the workbench", "Show or hide the file list", "Switch between reading and editing", "Previous chapter", "Next chapter"]);
    locale.setLocale("zh");
    expect(refreshed).toEqual(["保存文稿", "展开或收起创作工作台", "显示或隐藏目录", "切换阅读与编辑", "上一章", "下一章"]);
    expect(commands.map(({ aliases }) => aliases)).toEqual([
      ["创作", "工作台", "creative", "workbench"], ["创作", "文件", "creative", "files"], ["创作", "预览", "编辑", "源码", "creative", "preview", "edit", "source"],
      ["创作", "章节", "creative", "chapter"], ["创作", "章节", "creative", "chapter"]
    ]);
  });

  it("passes a key it has no use for on to the page and DSH", () => {
    const { shortcuts, run } = workbench(["nextChapter"]);
    const { value, commands } = service("windows");
    cleanups.push(shortcuts.connect(value));
    expect(press({ ctrlKey: true }).defaultPrevented).toBe(false);
    const answer = (label: string) => commands.find((command) => command.label() === label)!.resolve({ region: "page", modal: null, target: null });
    expect(answer("上一章")).toEqual({ status: "pass" });
    const next = answer("下一章");
    if (next.status === "handled") next.run();
    expect(run).toHaveBeenCalledExactlyOnceWith("nextChapter");
  });

  it("does not take the Composer's key, nor a combination with more modifiers", () => {
    const { shortcuts, run } = workbench();
    cleanups.push(shortcuts.connect(service("windows").value));
    document.body.innerHTML = '<div data-composer-seat><textarea></textarea></div>';
    expect(press({ ctrlKey: true }, document.querySelector("textarea")!).defaultPrevented).toBe(false);
    press({ ctrlKey: true, shiftKey: true });
    press({ metaKey: true });
    expect(run).not.toHaveBeenCalled();
  });
});
