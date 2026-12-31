import { describe, expect, it } from "vitest";
import { FileReadOrder, SessionMemoryCache } from "../src/client/client-runtime.js";
import { editedContent, editorText, isHumanDraft, keptDraft } from "../src/client/game-workspace-types.js";

describe("Session draft retention", () => {
  it("protects a human undo while the previous edit is still being saved", () => {
    const undo = { source: "human" as const, version: "v1", content: "原文", saved: "原文" };
    expect(isHumanDraft(undo)).toBe(false);
    expect(isHumanDraft({ ...undo, saving: true })).toBe(true);
    expect(isHumanDraft({ ...undo, source: "agent", saving: true })).toBe(false);
  });

  it("keeps a file's own line endings through an edit and clears the draft on undo", () => {
    const saved = "一\r\n二\r\n";
    expect(editorText(saved)).toBe("一\n二\n");
    expect(editedContent(saved, "一\n二改\n")).toBe("一\r\n二改\r\n");
    expect(isHumanDraft({ source: "human", version: "v1", saved, content: editedContent(saved, "一\n二\n") })).toBe(false);
    expect(editedContent("一\n二\n", "一\n二改\n")).toBe("一\n二改\n");
    expect(editedContent("一\r\n二\n三\n", "一\n二\n三\n")).toBe("一\r\n二\n三\n");
    // Keeping a local draft over a conflicting disk version takes that version's endings, either way.
    expect(keptDraft("一\r\n二\r\n", "一\n改\n")).toBe("一\r\n改\r\n");
    expect(keptDraft("一\n二\n", "一\r\n改\r\n")).toBe("一\n改\n");
    expect(keptDraft("", "一\r\n改\r\n")).toBe("一\r\n改\r\n");
  });

  it("rejects older preloads after a newer read or save without invalidating other documents", () => {
    const order = new FileReadOrder();
    const older = order.begin("a");
    const other = order.begin("b");
    const selected = order.begin("a");
    expect(selected()).toBe(true);
    expect(older()).toBe(false);
    const beforeSave = order.begin("a");
    order.invalidate("a");
    expect(beforeSave()).toBe(false);
    expect(other()).toBe(true);
    expect(order.begin("a")()).toBe(true);
  });

  it("evicts clean Sessions first and clears the unload warning after the last save", () => {
    const cache = new SessionMemoryCache<string>(2, (value) => value === "draft");
    cache.remember("a", "draft");
    cache.remember("b", "clean");
    cache.remember("c", "draft");
    expect(cache.get("b")).toBeUndefined();
    cache.remember("d", "clean");
    expect(cache.get("a")).toBe("draft");
    expect(cache.get("c")).toBe("draft");
    expect(cache.hasUnsavedDrafts()).toBe(true);
    cache.remember("a", "saved");
    expect(cache.hasUnsavedDrafts()).toBe(true);
    cache.remember("c", "saved");
    expect(cache.hasUnsavedDrafts()).toBe(false);
  });
});
