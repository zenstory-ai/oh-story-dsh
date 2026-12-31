import { describe, expect, it, vi } from "vitest";
import { importChaptersStarter } from "../src/client/creative-starters.js";
import { fileMention, focusChatContext, onDraftCleared, onNextReference } from "../src/client/chat-context.js";
import { CHINESE } from "../src/client/i18n.js";
import { enI18n } from "./support/i18n.js";

const binding = { ctx: {} } as Parameters<typeof focusChatContext>[2];

describe("native Chat context", () => {
  it("uses the host keep-draft transaction before focusing", () => {
    const order: string[] = [];
    const initialize = vi.fn(() => { order.push("initialize"); return "applied" as const; });
    expect(focusChatContext(CHINESE, { requestDraftInitialization: initialize, for: () => ({ focus: () => { order.push("focus"); } }) }, binding, "讨论这个角色")).toBe(true);
    expect(initialize).toHaveBeenCalledWith(binding, { prompt: "讨论这个角色", whenDraftExists: "keep" });
    expect(order).toEqual(["initialize", "focus"]);
  });
  it.each(["preserved", "blocked"] as const)("keeps the new context visible when the host reports %s", (result) => {
    const focus = vi.fn();
    expect(focusChatContext(CHINESE, { requestDraftInitialization: () => result, for: () => ({ focus }) }, binding, "保留为可复制内容")).toBe(false);
    expect(focus).toHaveBeenCalledOnce();
  });
  it("only focuses when there is no context to offer", () => {
    const initialize = vi.fn(() => "applied" as const);
    const focus = vi.fn();
    expect(focusChatContext(CHINESE, { requestDraftInitialization: initialize, for: () => ({ focus }) }, binding)).toBe(true);
    expect(initialize).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledOnce();
  });

  /** DSH's Composer with a draft in it. */
  function composer(answer = true) {
    const occurrences: { source: string; ref: string }[] = [];
    const addReferences = vi.fn((references: readonly { source: string; ref: string }[]) => { if (answer) occurrences.push(...references); return answer; });
    const initialize = vi.fn(() => "preserved" as const);
    const focus = vi.fn();
    const input = { requestDraftInitialization: initialize, for: () => ({ focus, addReferences, state: { getSnapshot: () => ({ occurrences }) } }) } as unknown as Parameters<typeof focusChatContext>[1];
    return { input, addReferences, initialize, focus };
  }

  it("adds the file beside a draft that is already there, once however often 讨论 is pressed", () => {
    const { input, addReferences, initialize, focus } = composer();
    const mention = fileMention("/书/雨夜", "正文/第001章_雨夜.md");
    expect(focusChatContext(CHINESE, input, binding, "我想讨论", mention)).toBe(true);
    expect(focusChatContext(CHINESE, input, binding, "我想讨论", mention)).toBe(true);
    expect(addReferences).toHaveBeenCalledOnce();
    expect(addReferences).toHaveBeenCalledWith([{ source: "reference", ref: "@/书/雨夜/正文/第001章_雨夜.md", label: "第001章_雨夜.md", appearance: "file", clipboardText: "@/书/雨夜/正文/第001章_雨夜.md" }]);
    expect(initialize).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("falls back to the prompt when the Composer refuses a reference or DSH has none", () => {
    const refusing = composer(false);
    expect(focusChatContext(CHINESE, refusing.input, binding, "我想讨论", "@/a.md")).toBe(false);
    expect(refusing.initialize).toHaveBeenCalledWith(binding, { prompt: "我想讨论", whenDraftExists: "keep" });
    const initialize = vi.fn(() => "applied" as const);
    expect(focusChatContext(CHINESE, { requestDraftInitialization: initialize, for: () => ({ focus: vi.fn() }) }, binding, "我想讨论", "@/a.md")).toBe(true);
    expect(initialize).toHaveBeenCalledOnce();
  });

  it("tells of the next reference once, and of none after it stops waiting", () => {
    const listeners = new Set<() => void>();
    let occurrences = [{ source: "reference", ref: "@/a.md" }];
    const state = { getSnapshot: () => ({ occurrences }), subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    const input = { requestDraftInitialization: vi.fn(), for: () => ({ focus: vi.fn(), state }) } as unknown as Parameters<typeof onNextReference>[0];
    const change = (next: typeof occurrences): void => { occurrences = next; for (const listener of [...listeners]) listener(); };
    const added = vi.fn();
    onNextReference(input, binding, added);
    change([...occurrences]);
    expect(added).not.toHaveBeenCalled();
    // DSH's menu adds the same file again.
    change([...occurrences, ...occurrences]);
    change([...occurrences, ...occurrences]);
    expect(added).toHaveBeenCalledOnce();
    onNextReference(input, binding, added)();
    expect(listeners.size).toBe(0);
  });

  it("tells when the creator empties the Composer, not when their message goes out", () => {
    const listeners = new Set<() => void>();
    let snapshot = { draft: "把我的书导进来", phase: "plain" };
    const state = { getSnapshot: () => snapshot, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    const input = { requestDraftInitialization: vi.fn(), for: () => ({ focus: vi.fn(), state }) } as unknown as Parameters<typeof onDraftCleared>[0];
    const change = (draft: string, phase = "plain"): void => { snapshot = { draft, phase }; for (const listener of [...listeners]) listener(); };
    const cleared = vi.fn();
    const stop = onDraftCleared(input, binding, cleared);
    change("把我的书");
    change("把我的书", "sending");
    change("");
    expect(cleared).not.toHaveBeenCalled();
    change("雨");
    change("");
    change("");
    expect(cleared).toHaveBeenCalledOnce();
    stop();
    expect(listeners.size).toBe(0);
  });

  it("tells when the creator writes something else over a filled-in request, not when they edit it", () => {
    const listeners = new Set<() => void>();
    const filled = importChaptersStarter(CHINESE, 3);
    let snapshot = { draft: filled, phase: "plain" };
    const state = { getSnapshot: () => snapshot, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    const input = { requestDraftInitialization: vi.fn(), for: () => ({ focus: vi.fn(), state }) } as unknown as Parameters<typeof onDraftCleared>[0];
    const change = (draft: string, phase = "plain"): void => { snapshot = { draft, phase }; for (const listener of [...listeners]) listener(); };
    const cleared = vi.fn();
    const emptied = vi.fn();
    onDraftCleared(input, binding, cleared, filled);
    onDraftCleared(input, binding, emptied);
    change(filled.replace("3 个", "4 个"));
    change(`先别动手。${filled.slice(0, 40)}`);
    change(filled, "sending");
    change("");
    change(filled);
    expect(cleared).not.toHaveBeenCalled();
    // It may begin with the same characters.
    change("把我的主角改个名字");
    expect(cleared).toHaveBeenCalledExactlyOnceWith("把我的主角改个名字");
    expect(emptied).not.toHaveBeenCalled();
    change(filled);
    change("");
    expect(cleared).toHaveBeenLastCalledWith("");
    expect(emptied).toHaveBeenCalledOnce();

    // The same with the sentence an English interface fills in.
    const english = importChaptersStarter(enI18n, 3);
    const replaced = vi.fn();
    change(english);
    onDraftCleared(input, binding, replaced, english);
    change(english.replace("(3 found", "(4 found"));
    change(`Wait. ${english.slice(0, 60)}`);
    expect(replaced).not.toHaveBeenCalled();
    change("Rename my lead: the book is called Rain.");
    expect(replaced).toHaveBeenCalledExactlyOnceWith("Rename my lead: the book is called Rain.");
  });

  it("spells a file the way DSH's own file reference does", () => {
    expect(fileMention("/书/", "正文/第1章 雨.md")).toBe('@"/书/正文/第1章 雨.md"');
    expect(fileMention("C:\\书", "正文/a.md")).toBe("@C:\\书\\正文/a.md");
    expect(fileMention("/书", 'a".md')).toBeUndefined();
  });
});
