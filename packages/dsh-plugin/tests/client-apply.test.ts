// @vitest-environment jsdom
import type { Context } from "@deepseek-ai/cordis";
import type { DisclosureRowProps } from "@deepseek-ai/dsh-client-ui-primitives";
import { PartialArguments } from "@deepseek-ai/dsh-util-values";
import { act, createElement, type FunctionComponent } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientConfig } from "../src/config.js";
import { apply, inject } from "../src/client/index.js";
import { en, zh } from "../src/client/locales/index.js";
import { localeService } from "./support/i18n.js";

// DSH's shell provides these modules in the browser; neither package root works in Node.
vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: ({ title, collapsedContent, children }: DisclosureRowProps) => [title, collapsedContent, children] }));

type Dispose = () => void;
interface Surface { readonly inject?: (sessionId: string) => Record<string, unknown>; readonly render: FunctionComponent<Record<string, unknown>> }

/** The part of a DSH client Context `apply` uses, with one switchable access answer. */
function clientContext(binding?: unknown) {
  const registered = new Map<string, Surface>();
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
    sessions: { binding: () => binding },
    slots: {
      inject: (_name: string, callback: () => Dispose | Dispose[]) => {
        const disposers = [callback()].flat();
        return () => { for (const dispose of disposers) dispose(); };
      },
      register: ({ name, key, inject: values }: { readonly name: string; readonly key?: string; readonly inject?: Surface["inject"] }, render: Surface["render"]) => {
        const id = key === undefined ? name : `${name}:${key}`;
        registered.set(id, { render, ...values !== undefined && { inject: values } });
        return () => { registered.delete(id); };
      }
    }
  } as unknown as Context;
  return {
    context, whenAccess, optional,
    registered: () => [...registered.keys()].sort(),
    surface: (id: string) => registered.get(id)!,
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
  afterEach(() => { vi.unstubAllGlobals(); });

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

  it("speaks DSH's language on every surface it registers", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", () => new Promise(() => undefined));
    const requestDraftInitialization = vi.fn(() => "applied");
    const conversation = { input: { for: () => ({ focus: () => undefined }), requestDraftInitialization } };
    const page = clientContext({ ctx: { get: () => conversation } });
    apply(page.context, config);
    page.answer(true);
    const connect = page.optional.get("locale")!;
    connect({ locale: { ...localeService("en").service, register: () => () => undefined }, effect: (callback: () => Dispose) => { callback(); } } as unknown as Context);

    const call = {
      sessionId: "s1", phase: "start", inspect: () => undefined, block: { args: PartialArguments.fromObject({ role: "narrative-writer", action: "track_job", script: "video-recap/tts.py" }) },
      useProjection: () => ({ media: [], roles: {} }), useSessions: () => undefined,
      useDisclosure: () => ({ expanded: true, toggle: () => undefined, setExpanded: () => undefined })
    };
    const shown: Readonly<Record<string, readonly [props: object, text: string]>> = {
      "conversation.hero.frame": [{ hero: true }, en["shell.welcome.title"]],
      "plugins.bundle.config:@oh-story/dsh": [{}, en["media.services.all"]],
      "tool.call.toolview:oh_story_role": [call, en["shell.tool.role"]],
      "tool.call.toolview:oh_story_media_run": [call, en["shell.tool.media"]],
      "tool.call.toolview:oh_story_production": [call, en["shell.tool.production"]]
    };
    for (const [id, [props, text]] of Object.entries(shown)) {
      const host = document.body.appendChild(document.createElement("div"));
      const root = createRoot(host);
      await act(async () => { root.render(createElement(page.surface(id).render, props as Record<string, unknown>)); });
      expect(host.textContent, id).toContain(text);
      // The guide names the project folders to look for, which are the same in every language.
      expect(host.innerHTML.replace("正文 (chapters), 大纲 (outline) or 设定 (story settings)", ""), id).not.toMatch(/\p{Script=Han}/u);
      act(() => { root.unmount(); });
      host.remove();
    }

    const { focusProductionChat } = page.surface("oh-story.workspace").inject!("s1") as { focusProductionChat: (prompt: string, mention: undefined, passage: object) => boolean };
    focusProductionChat("Discuss it", undefined, { text: "Rain.", section: "One" });
    expect(requestDraftInitialization).toHaveBeenCalledWith(expect.anything(), { prompt: `Discuss it\n\n> ${en["shell.passage.from"].replace("{section}", "One")}\n> Rain.`, whenDraftExists: "keep" });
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
