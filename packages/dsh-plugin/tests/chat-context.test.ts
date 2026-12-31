import { describe, expect, it, vi } from "vitest";
import { focusChatContext } from "../src/client/chat-context.js";

const binding = { ctx: {} } as Parameters<typeof focusChatContext>[1];

describe("native Chat context", () => {
  it("uses the host keep-draft transaction before focusing", () => {
    const order: string[] = [];
    const initialize = vi.fn(() => { order.push("initialize"); return "applied" as const; });
    expect(focusChatContext({ requestDraftInitialization: initialize, for: () => ({ focus: () => { order.push("focus"); } }) }, binding, "讨论这个角色")).toBe(true);
    expect(initialize).toHaveBeenCalledWith(binding, { prompt: "讨论这个角色", whenDraftExists: "keep" });
    expect(order).toEqual(["initialize", "focus"]);
  });
  it.each(["preserved", "blocked"] as const)("keeps the new context visible when the host reports %s", (result) => {
    const focus = vi.fn();
    expect(focusChatContext({ requestDraftInitialization: () => result, for: () => ({ focus }) }, binding, "保留为可复制内容")).toBe(false);
    expect(focus).toHaveBeenCalledOnce();
  });
  it("only focuses when there is no context to offer", () => {
    const initialize = vi.fn(() => "applied" as const);
    const focus = vi.fn();
    expect(focusChatContext({ requestDraftInitialization: initialize, for: () => ({ focus }) }, binding)).toBe(true);
    expect(initialize).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledOnce();
  });
});
