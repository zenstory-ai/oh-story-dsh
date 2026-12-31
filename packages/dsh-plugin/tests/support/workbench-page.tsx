import type { Context } from "@deepseek-ai/cordis";
import { act, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { ClientConfig } from "../../src/config.js";
import { apply } from "../../src/client/index.js";
import type { WorkbenchMemory } from "../../src/client/workbench-memory.js";

/**
 * The real client plugin on a page with DSH's Conversation markup, a scripted Chat and a scripted
 * plugin API. A test file that uses it mocks `@deepseek-ai/dsh-client-store` with
 * `defineStore: (definition) => definition`: DSH's shell provides that module in the browser only.
 */
export interface PageWorld {
  readonly cwd: string;
  readonly files: Record<string, string>;
  readonly games: unknown[];
  readonly videos: unknown[];
  readonly shadows: unknown[];
  /** Chapter files the Host found in the workspace root. */
  readonly looseChapters?: number;
  /** The Host's count of the open book; without it the request fails. */
  readonly bookWords?: unknown;
  /** The Host's summary of the drama services; without it the request fails. */
  readonly dramaPreflight?: unknown;
  /** How the workspace request answers: a delay never ends while `hang`. */
  workspace: "ok" | "hang" | { readonly status: number; readonly body?: unknown };
  readonly unreadable: Set<string>;
  /** Added to a file's version, which is otherwise its length: the same text, written again. */
  readonly stamps: Record<string, string>;
  /** How every save fails, if it does. */
  refuses?: "offline" | { readonly status: number; readonly body: unknown } | undefined;
  /** The messages sent to Chat. Without it the page has no Chat to send to. */
  readonly sent?: string[];
  /** DSH's Conversation and file menu; without them the page has neither. */
  readonly conversation?: unknown;
  readonly useContextMenu?: unknown;
  /** DSH services the plugin asks for by name, such as `sidebarRight`. */
  readonly services?: Readonly<Record<string, unknown>> | undefined;
}

export const pageWorld = (over: Partial<PageWorld> = {}): PageWorld => ({ cwd: "/books/demo", files: {}, games: [], videos: [], shadows: [], workspace: "ok", unreadable: new Set(), stamps: {}, ...over });

type Listener = () => void;
function observable<T>(initial: T) {
  let value = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => value,
    set: (next: T): void => { value = next; for (const listener of [...listeners]) listener(); },
    subscribe: (listener: Listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }
  };
}
type Selector<T> = (value: T) => unknown;
/** DSH's selector hooks: a render only when the selected value changes. */
function selectorHook<T>(source: ReturnType<typeof observable<T>>) {
  return (selector: Selector<T> = (value) => value, equal: (left: unknown, right: unknown) => boolean = Object.is): unknown => {
    const last = useRef<{ readonly value: unknown } | undefined>(undefined);
    return useSyncExternalStore(source.subscribe, () => {
      const next = selector(source.get());
      if (last.current === undefined || !equal(last.current.value, next)) last.current = { value: next };
      return last.current.value;
    });
  };
}

const MEDIA: Readonly<Record<string, string>> = { png: "image/png", mp4: "video/mp4", pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };

function answer(world: PageWorld, url: URL, init?: RequestInit): Response | undefined {
  const reply = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const route = url.pathname.split("/").at(-1);
  const path = url.searchParams.get("path") ?? "";
  const version = (name: string): string => `${String(world.files[name]?.length)}${world.stamps[name] ?? ""}`;
  if (route === "file" && init?.method === "POST" && world.refuses !== undefined) {
    if (world.refuses === "offline") throw new TypeError("Failed to fetch");
    return reply(world.refuses.status, world.refuses.body);
  }
  if (route === "workspace") {
    if (world.workspace === "hang") return undefined;
    if (world.workspace !== "ok") return world.workspace.body === undefined ? new Response("boom", { status: world.workspace.status }) : reply(world.workspace.status, world.workspace.body);
    return reply(200, {
      cwd: world.cwd, games: world.games, videos: world.videos, metadataErrors: [], looseChapters: world.looseChapters ?? 0,
      files: Object.entries(world.files).map(([name, content]) => {
        const mimeType = MEDIA[name.split(".").at(-1) ?? ""];
        return { path: name, bytes: content.length, version: version(name), kind: mimeType === undefined ? "text" : "media", mimeType };
      })
    });
  }
  if (route === "skill-shadows") return reply(200, { shadows: world.shadows, complete: true });
  if (route === "book-words" && world.bookWords !== undefined) return reply(200, world.bookWords);
  if (route === "drama-preflight" && world.dramaPreflight !== undefined) return reply(200, world.dramaPreflight);
  const content = world.files[path];
  if (route === "file" && content === undefined && init?.method === "POST") {
    const save = JSON.parse(init.body as string) as { readonly content: string; readonly create?: boolean };
    if (save.create === true) {
      world.files[path] = save.content;
      return reply(200, { path, content: save.content, bytes: save.content.length, version: version(path) });
    }
  }
  if (route !== "file" || content === undefined) return reply(404, { code: "oh-story/not-found", message: "没有这个文件。" });
  if (world.unreadable.has(path)) return new Response("boom", { status: 500 });
  if (init?.method === "POST") {
    const save = JSON.parse(init.body as string) as { readonly content: string; readonly baseVersion: string };
    if (save.baseVersion !== version(path)) return reply(409, { code: "oh-story/stale-version", message: "文件已经改变。" });
    world.files[path] = save.content;
    return reply(200, { path, content: save.content, bytes: save.content.length, version: version(path) });
  }
  return reply(200, { path, content, bytes: content.length, version: version(path) });
}

export interface Write {
  readonly path: string;
  readonly content: string;
  /** Set for an `edit` call that puts `content` in place of this text. */
  readonly replaces?: string;
  readonly callId?: string;
  readonly turn?: number;
}

/** Chat with one `write` or `edit` call: streaming its arguments, running, or settled. */
function chatWith({ path, content, replaces, callId = "w1", turn = 1 }: Write, phase: "streaming" | "settled", closed: boolean): unknown {
  const name = replaces === undefined ? "write" : "edit";
  const whole = JSON.stringify(replaces === undefined ? { file_path: path, content } : { file_path: path, old_string: replaces, new_string: content });
  const argsRaw = phase === "streaming" ? whole.slice(0, -2) : whole;
  const block = { kind: "tool-call", callId, name, argsRaw };
  const assistant = { status: phase === "streaming" ? "running" : "settled", turn, step: 1, blocks: [block] };
  const root = { kind: "tool-result", callId, isError: false, call: { name, argsRaw }, subCalls: [] };
  const node = { key: `tool:${callId}`, kind: "tool-call", location: { kind: "step", turn: { turn }, step: { step: 1 } }, data: { root } };
  return {
    order: phase === "settled" ? [node.key] : [],
    nodes: new Map(phase === "settled" ? [[node.key, node]] : []),
    timeline: { turnOrder: [turn], turns: new Map([[turn, { turn, status: closed ? "closed" : "open", steps: [{ step: 1, data: { get: () => assistant } }] }]]) }
  };
}

const EMPTY_CHAT = { order: [], nodes: new Map(), timeline: { turnOrder: [], turns: new Map() } };
const constant = (value: unknown) => ({ get: () => value, getSnapshot: () => value, subscribe: () => () => undefined });

/** `sleep` lets the page's requests, timers and effects run. */
export async function openPage(world: PageWorld, sleep: (ms: number) => Promise<unknown>, session: Record<string, unknown> = {}) {
  const registered = new Map<string, { readonly spec: Record<string, unknown>; readonly render: (props: unknown) => ReactNode }>();
  apply({
    on: () => () => undefined,
    effect: (callback: () => unknown) => callback(),
    inject: (names: readonly string[], callback: (child: unknown) => void) => {
      if (names.every((name) => world.services?.[name] !== undefined)) callback({ effect: (run: () => unknown) => run(), ...world.services });
      return { dispose: () => Promise.resolve() };
    },
    remoteAccess: { whenAccess: (_action: string, callback: () => Iterable<unknown>) => { void [...callback()]; return () => undefined; } },
    sessions: { binding: () => {
      if (world.conversation !== undefined) return { ctx: { get: () => world.conversation } };
      return world.sent === undefined ? undefined : { ctx: { get: () => ({ send: (prompt: string) => { world.sent?.push(prompt); return Promise.resolve(); } }) } };
    } },
    slots: {
      inject: (_name: string, callback: () => unknown) => callback(),
      register: (spec: Record<string, unknown>, render: (props: unknown) => ReactNode) => { registered.set(String(spec.name), { spec, render }); return () => undefined; }
    }
  } as unknown as Context, { welcomeGuide: constant(false), editorMaxBytes: constant(1), workspaceFileLimit: constant(1), dramaAdapterConfig: constant(undefined) } as unknown as ClientConfig);
  const slot = registered.get("oh-story.workspace");
  if (slot === undefined) throw new Error("the plugin registered no workbench");

  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    await new Promise((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => { reject(new DOMException("aborted", "AbortError")); });
      setTimeout(resolve, 20);
    });
    return answer(world, new URL(String(input), "http://localhost"), init) ?? new Promise(() => undefined);
  }) as typeof fetch;

  const definition = (slot.spec.store as () => { init: () => WorkbenchMemory; actions: Record<string, (draft: WorkbenchMemory, ...args: never[]) => void> })();
  const chat = observable<unknown>(EMPTY_CHAT);
  const sessionState = observable<Record<string, unknown>>({ running: false, cwd: world.cwd, inbox: { queue: [] }, ...session });
  const sessions = observable<unknown>({ ids: [], byId: { s1: { blank: false, ...session } } });
  const projections = observable<Record<string, unknown>>({});
  const useProjection = (name: string, selector: Selector<unknown> = (value) => value) => selectorHook(projections)((all) => selector(all[name]));
  const face = (slot.spec.inject as (id: string) => object)("s1");

  const host = document.body.appendChild(document.createElement("div"));
  host.innerHTML = `<div data-conversation-content data-conversation-variant="main" data-conversation-session="s1"><div data-conversation-scroll><div data-slot="conversation.session"><div data-chat-flow></div></div><div data-composer-seat></div></div></div><div></div>`;
  /** One mount of the Session, with the fresh Store DSH gives it. */
  const mount = () => {
    const store = observable(definition.init());
    const actions = Object.fromEntries(Object.entries(definition.actions).map(([name, action]) => [name, (...args: never[]) => {
      const next = { ...store.get() };
      action(next, ...args);
      if ((Object.keys(next) as (keyof WorkbenchMemory)[]).some((key) => !Object.is(next[key], store.get()[key]))) store.set(next);
    }]));
    const props = { sessionId: "s1", useStore: selectorHook(store), actions, useChat: selectorHook(chat), useSession: selectorHook(sessionState), useSessions: selectorHook(sessions), useProjection, useContextMenu: world.useContextMenu, ...face };
    const root = createRoot(host.lastElementChild!);
    return { store, root, node: slot.render(props) };
  };
  let mounted = mount();
  await act(async () => { mounted.root.render(mounted.node); await sleep(0); });

  const settle = (ms = 80): Promise<void> => act(async () => { await sleep(ms); });
  const surface = (): HTMLElement | null => document.querySelector(".oh-story-split-surface");
  const find = (selector: string, label?: string): HTMLElement => {
    const found = [...document.querySelectorAll<HTMLElement>(selector)].find((element) => label === undefined || (element.getAttribute("aria-label") ?? element.textContent).includes(label));
    if (found === undefined) throw new Error(`nothing matches ${selector} ${label ?? ""}`);
    return found;
  };
  return {
    world, settle, surface, find,
    /** The plugin's button in DSH's Session header, which the test puts on the page itself. */
    headerButton: (): ReactNode => registered.get("conversation.session.header.utilities")?.render({ sessionId: "s1" }),
    memory: () => mounted.store.get(),
    click: async (selector: string, label?: string) => { await act(async () => { find(selector, label).click(); await sleep(0); }); },
    /** Type over the whole text of the open document. */
    write: async (text: string) => {
      const box = find(".oh-story-editor textarea") as HTMLTextAreaElement;
      await act(async () => {
        box.focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
        box.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(0);
      });
    },
    openFile: async (path: string) => { await act(async () => { find(`button[data-file-path="${path}"]`).click(); await sleep(60); }); },
    tab: (label: string) => find(".oh-story-editor-tabs button", label).getAttribute("aria-selected"),
    /** Text on screen: everything but what is folded under 详情. */
    visibleText: () => {
      const copy = surface()?.cloneNode(true) as HTMLElement | undefined;
      for (const hidden of copy?.querySelectorAll("[hidden]") ?? []) hidden.remove();
      return copy?.textContent ?? "";
    },
    stream: async (write: Write) => {
      await act(async () => { sessionState.set({ ...sessionState.get(), running: true }); chat.set(chatWith(write, "streaming", false)); await sleep(0); });
    },
    /** The call ends and its text is on disk; `closed` also ends the Turn. */
    finish: async (write: Write, closed = false) => {
      world.files[write.path] = write.content;
      await act(async () => { chat.set(chatWith(write, "settled", closed)); sessionState.set({ ...sessionState.get(), running: !closed }); await sleep(100); });
    },
    /** The Session starts or stops working. */
    run: async (running: boolean) => { await act(async () => { sessionState.set({ ...sessionState.get(), running }); await sleep(100); }); },
    /** What DSH shows above the Composer of a blank Session. */
    hero: async () => {
      const root = createRoot(host.querySelector("[data-conversation-scroll]")!.insertBefore(document.createElement("div"), null));
      const frame = registered.get("conversation.hero.frame")!;
      await act(async () => { root.render(frame.render({ hero: true })); await sleep(0); });
      return async () => { await act(async () => { root.unmount(); await sleep(0); }); };
    },
    /** DSH's Session projections change. */
    project: async (values: Record<string, unknown>) => { await act(async () => { projections.set({ ...projections.get(), ...values }); await sleep(100); }); },
    /** DSH's record of the Session changes. */
    session: async (values: Record<string, unknown>) => {
      await act(async () => { sessions.set({ ids: [], byId: { s1: { blank: false, ...session, ...values } } }); sessionState.set({ ...sessionState.get(), ...values }); await sleep(0); });
    },
    /** Leave the Session and come back, as DSH does when the creator switches Sessions. */
    remount: async () => {
      await act(async () => { mounted.root.unmount(); await sleep(0); });
      mounted = mount();
      await act(async () => { mounted.root.render(mounted.node); await sleep(0); });
    },
    close: async () => { await act(async () => { mounted.root.unmount(); await sleep(0); }); host.remove(); }
  };
}

export type WorkbenchPage = Awaited<ReturnType<typeof openPage>>;
