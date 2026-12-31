import type { Context } from "@deepseek-ai/cordis";
import { describe, expect, it, vi } from "vitest";
import type { ClientConfig } from "../src/config.js";
import { apply, inject } from "../src/client/index.js";

// DSH's shell provides these modules in the browser; neither package root works in Node.
vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

type Dispose = () => void;

/** The part of a DSH client Context `apply` uses, with one switchable access answer. */
function clientContext() {
  const registered = new Set<string>();
  let allowed = false;
  let mount: () => Iterable<Dispose> = () => [];
  let mounted: Dispose[] = [];
  const whenAccess = vi.fn((_action: string, callback: () => Iterable<Dispose>) => { mount = callback; return () => undefined; });
  const context = {
    on: () => () => undefined,
    effect: (callback: () => Dispose) => callback(),
    inject: () => ({ dispose: () => Promise.resolve() }),
    remoteAccess: { whenAccess },
    slots: {
      inject: (_name: string, callback: () => Dispose | Dispose[]) => {
        const disposers = [callback()].flat();
        return () => { for (const dispose of disposers) dispose(); };
      },
      register: ({ name, key }: { readonly name: string; readonly key?: string }) => {
        const id = key === undefined ? name : `${name}:${key}`;
        registered.add(id);
        return () => { registered.delete(id); };
      }
    }
  } as unknown as Context;
  return {
    context, whenAccess,
    registered: () => [...registered].sort(),
    answer: (next: boolean) => {
      if (next === allowed) return;
      allowed = next;
      if (next) mounted = [...mount()];
      else for (const dispose of mounted.splice(0).reverse()) dispose();
    }
  };
}

const synced = <T,>(value: T) => ({ get: () => value, getSnapshot: () => value, subscribe: () => () => undefined });
const config: ClientConfig = {
  welcomeGuide: synced(true),
  editorMaxBytes: synced(2_097_152),
  workspaceFileLimit: synced(10_000),
  dramaAdapterConfig: synced(undefined)
};
const toolCards = ["tool.call.toolview:oh_story_production", "tool.call.toolview:oh_story_role"];

describe("browser entry", () => {
  it("gives a shared-Session viewer the tool cards, and only the owner the workbench and its settings", () => {
    const page = clientContext();
    apply(page.context, config);
    expect(inject).toContain("remoteAccess");
    expect(page.whenAccess).toHaveBeenCalledWith("workspaceFiles/list", expect.any(Function));
    expect(page.registered()).toEqual(toolCards);

    page.answer(true);
    expect(page.registered()).toEqual([
      "conversation.hero.frame", "oh-story.workspace", "plugins.bundle.config:@oh-story/dsh", "shell.overlay", ...toolCards
    ]);
    page.answer(false);
    expect(page.registered()).toEqual(toolCards);
  });
});
