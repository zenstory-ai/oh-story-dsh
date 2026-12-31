// @vitest-environment jsdom
import type { Context } from "@deepseek-ai/cordis";
import { describe, expect, it, vi } from "vitest";
import type { ClientConfig } from "../src/config.js";
import { apply, inject } from "../src/client/index.js";
import { en, zh } from "../src/client/locales/index.js";
import { localeService } from "./support/i18n.js";

// DSH's shell provides these modules in the browser; neither package root works in Node.
vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

type Dispose = () => void;

/** The part of a DSH client Context `apply` uses, with one switchable access answer. */
function clientContext() {
  const registered = new Set<string>();
  const optional = new Map<string, (child: Context) => void>();
  let allowed = false;
  let mount: () => Iterable<Dispose> = () => [];
  let mounted: Dispose[] = [];
  const whenAccess = vi.fn((_action: string, callback: () => Iterable<Dispose>) => { mount = callback; return () => undefined; });
  const context = {
    on: () => () => undefined,
    effect: (callback: () => Dispose) => callback(),
    inject: (services: readonly string[], callback: (child: Context) => void) => {
      optional.set(services.join(), callback);
      return { dispose: () => Promise.resolve() };
    },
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
    context, whenAccess, optional,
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
const toolCards = ["tool.call.toolview:oh_story_media_run", "tool.call.toolview:oh_story_production", "tool.call.toolview:oh_story_role"];

describe("browser entry", () => {
  it("gives a shared-Session viewer the tool cards, and only the owner the workbench and its settings", () => {
    const page = clientContext();
    apply(page.context, config);
    expect(inject).toContain("remoteAccess");
    expect(page.whenAccess).toHaveBeenCalledWith("workspaceFiles/list", expect.any(Function));
    expect(page.registered()).toEqual(toolCards);

    page.answer(true);
    expect(page.registered()).toEqual([
      "conversation.hero.frame", "conversation.session.header.utilities", "oh-story.workspace", "plugins.bundle.config:@oh-story/dsh", "shell.overlay", ...toolCards
    ]);
    page.answer(false);
    expect(page.registered()).toEqual(toolCards);
  });

  it("offers its texts to DSH's locale service when there is one, and loads without it", () => {
    const page = clientContext();
    apply(page.context, config);
    expect(inject).not.toContain("locale");
    // The surfaces are already there: a service that comes later must not mount them again.
    expect(page.registered()).toEqual(toolCards);
    const { service, listeners } = localeService("en");
    const register = vi.fn(() => () => undefined);
    const connected: Dispose[] = [];
    page.optional.get("locale")!({ locale: { ...service, register }, effect: (callback: () => Dispose) => { connected.push(callback()); } } as unknown as Context);
    expect(register).toHaveBeenCalledExactlyOnceWith("ohStory", { zh, en });
    expect(listeners.size).toBe(1);
    for (const dispose of connected.reverse()) dispose();
    expect(listeners.size).toBe(0);
    expect(page.registered()).toEqual(toolCards);
  });

  it("uses DSH's job service when there is one, and loads without it", () => {
    const page = clientContext();
    apply(page.context, config);
    expect(inject).not.toContain("jobs");
    const connected: Dispose[] = [];
    page.optional.get("jobs")!({ jobs: {}, effect: (callback: () => Dispose) => { connected.push(callback()); } } as unknown as Context);
    expect(connected).toEqual([expect.any(Function)]);
  });

  it("uses DSH's notifications when it mounts them, and loads without them", () => {
    const page = clientContext();
    apply(page.context, config);
    expect(inject).not.toContain("contextMenus");
    const connected: Dispose[] = [];
    page.optional.get("contextMenus")!({ contextMenus: {}, effect: (callback: () => Dispose) => { connected.push(callback()); } } as unknown as Context);
    expect(connected).toEqual([expect.any(Function)]);
  });

  it("lists its shortcuts in DSH where there is a shortcut service, for the owner only", () => {
    const page = clientContext();
    apply(page.context, config);
    expect(page.optional.has("shortcuts")).toBe(false);
    page.answer(true);
    const listed: string[] = [];
    const list = ({ id }: { readonly id: string }): Dispose => { listed.push(id); return () => undefined; };
    page.optional.get("shortcuts")!({
      effect: (callback: () => Dispose) => { callback(); },
      shortcuts: { platform: "macos", registerFixed: list, register: list, observeFixedInput: () => () => undefined, describeBinding: () => ({ keys: ["⌘", "S"] }) }
    } as unknown as Context);
    expect(listed).toEqual(["oh-story.save", "oh-story.workbench", "oh-story.directory", "oh-story.reading", "oh-story.previousChapter", "oh-story.nextChapter"]);
  });
});
