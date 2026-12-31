// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductionStatus } from "../src/client/drama-production-view.js";
import { DRAMA_MEDIA_SERVICES, mediaServiceState, VIDEO_MEDIA_SERVICES, type MediaService, type MediaSettingStates } from "../src/client/media-service-catalog.js";
import { MediaServiceList, MediaServicesHelp } from "../src/client/media-services.js";
import { MediaServiceEditor } from "../src/client/media-setting-editor.js";
import { VideoDetails } from "../src/client/video-details.js";
import { VideoEnvironment } from "../src/client/video-environment.js";
import { OhStoryPluginConfig, WelcomeGuideController } from "../src/client/welcome-guide.js";
import { WorkbenchSettingsPanel } from "../src/client/workbench-settings-panel.js";
import { DRAMA_ADAPTERS, dramaAdapterStatuses } from "../src/drama-adapters.js";
import { MEDIA_SETTING_NAMES, VIDEO_RECAP_SETTINGS } from "../src/media-credentials.js";
import { enI18n, renderInLanguage, zhI18n } from "./support/i18n.js";

const VARIABLE = /[A-Z]{2,}_[A-Z]/u;
const SECRET = /_API_KEY$/u;

/** The settings half of the Host: it answers with states, never with a value. */
function mediaHost(environment: readonly string[] = [], options: { readonly writable?: boolean; readonly readOnly?: readonly string[] } = {}) {
  const stored = new Set<string>();
  const requests: string[] = [];
  const mutations: { readonly action: string; readonly name: string; readonly value?: string }[] = [];
  const refused = new Set<string>();
  let reachable = true;
  const states = (names: readonly string[]): MediaSettingStates => Object.fromEntries(names.map((name) => [name, {
    configured: stored.has(name) || environment.includes(name),
    ...(stored.has(name) ? { source: "stored" as const } : environment.includes(name) ? { source: "environment" as const } : {}),
    secret: SECRET.test(name)
  }]));
  const access = { writable: options.writable ?? true, readOnly: options.readOnly };
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    requests.push(new URL(url, "http://dsh.test").pathname.split("/").at(-1)!);
    if (!reachable) return Promise.resolve(new Response(null, { status: 503 }));
    if (url.endsWith("/media-settings")) {
      const change = JSON.parse(String(init?.body)) as { action: "save" | "remove"; name: string; value?: string };
      if (refused.has(change.name)) return Promise.resolve(new Response(null, { status: 400 }));
      mutations.push(change);
      if (change.action === "save") stored.add(change.name);
      else stored.delete(change.name);
      return Promise.resolve(Response.json({ settings: states([change.name]) }));
    }
    if (url.includes("/drama-preflight")) return Promise.resolve(Response.json({
      ...access,
      settings: states(DRAMA_ADAPTERS.flatMap((adapter) => [...adapter.requiredEnv, ...adapter.optionalEnv])),
      adapterConfig: { path: "/x/adapters.json", generated: true, ok: true },
      python: { ok: true, version: "3.12.1", minimum: "3.10" },
      adapters: []
    }));
    return Promise.resolve(Response.json({
      ...access,
      settings: states(VIDEO_RECAP_SETTINGS),
      python: { ok: true, version: "3.12.1", minimum: "3.10" },
      ffmpeg: { ok: true, subtitles: true },
      ffprobe: { ok: true },
      tts: { local: { ok: true, engine: "say" }, fish: false, openai: false, indexTts: false },
      asr: { localWhisper: { ok: false }, remote: false },
      hostOnlyKeys: []
    }));
  });
  vi.stubGlobal("fetch", fetch);
  return { requests, mutations, refuse: (name: string) => { refused.add(name); }, setReachable: (next: boolean) => { reachable = next; } };
}

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.scrollIntoView = () => undefined;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => { root.unmount(); });
  host.remove();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
});

const show = (node: React.ReactNode) => act(async () => { root.render(node); });
const press = (button: Element | null | undefined) => act(async () => { (button as HTMLButtonElement).click(); });
const service = (id: string, within: ParentNode = host): HTMLElement => within.querySelector<HTMLElement>(`[data-media-service="${id}"]`)!;
const stateOf = (id: string, within?: ParentNode): string | null | undefined => service(id, within).querySelector(".oh-media-service output")?.textContent;
const edit = (id: string, within?: ParentNode) => press(service(id, within).querySelector("button[aria-expanded]"));
const field = (id: string, name: string): HTMLElement => service(id).querySelector<HTMLElement>(`[data-media-setting="${name}"]`)!;
const buttonNamed = (within: ParentNode, name: string) => [...within.querySelectorAll("button")].find((button) => button.textContent === name);
const submit = (id: string) => act(async () => { service(id).querySelector("form")!.requestSubmit(); });
/** What a creator reads with every disclosure left folded. */
const readable = (): string => {
  const copy = host.cloneNode(true) as HTMLElement;
  for (const details of copy.querySelectorAll("details:not([open])")) details.replaceChildren(details.querySelector("summary")!);
  return copy.textContent ?? "";
};
const openVideoSettings = () => { for (const details of host.querySelectorAll<HTMLDetailsElement>(".oh-video-details-settings")) details.open = true; };

describe("media service catalogue", () => {
  it("covers every setting the Host accepts and nothing else, under the bundled adapters' ids", () => {
    const names = [...DRAMA_MEDIA_SERVICES, ...VIDEO_MEDIA_SERVICES].flatMap((item) => item.fields.flatMap((entry) => entry.names));
    expect([...new Set(names)].sort()).toEqual([...MEDIA_SETTING_NAMES].sort());
    expect(DRAMA_MEDIA_SERVICES.map((item) => item.id)).toEqual(DRAMA_ADAPTERS.map((adapter) => adapter.name));
    for (const adapter of DRAMA_ADAPTERS) {
      const own = DRAMA_MEDIA_SERVICES.find((item) => item.id === adapter.name)!.fields.flatMap((entry) => entry.names);
      expect([...own].sort(), adapter.name).toEqual([...adapter.requiredEnv, ...adapter.optionalEnv].sort());
    }
    expect(VIDEO_MEDIA_SERVICES.length).toBeLessThanOrEqual(5);
  });

  it("shows where to create the key and what a model name looks like", async () => {
    // Every bundled service with a key says where it comes from, and every model box has one that exists.
    for (const { id, fields } of DRAMA_MEDIA_SERVICES) {
      expect(fields[0]?.pages?.every(({ url }) => url.startsWith("https://")), id).toBe(true);
      expect(fields.filter(({ label }) => label === "media.field.model").every(({ example }) => example !== undefined), id).toBe(true);
    }
    const providers = readFileSync(join(import.meta.dirname, "../../knowledge/drama/skills/short-drama-produce/references/builtin-providers.md"), "utf8");
    for (const example of ["gpt-image-2.6", "doubao-seedance-2-6-261215"]) {
      expect(DRAMA_MEDIA_SERVICES.some(({ fields }) => fields.some((field) => field.example === example))).toBe(true);
      expect(providers).toContain(example);
    }
    mediaHost();
    await show(<ProductionStatus sessionId="s" diagnostics={[]} onNavigate={() => undefined} initialOpen />);
    await edit("openai-image");
    const form = service("openai-image").querySelector("form")!;
    expect(form.querySelector<HTMLAnchorElement>("a")).toMatchObject({ href: "https://platform.openai.com/api-keys", target: "_blank", textContent: "去 OpenAI 创建密钥" });
    expect(form.querySelector<HTMLInputElement>('[data-media-setting="OPENAI_IMAGE_MODEL"] input')!.placeholder).toBe("例如 gpt-image-2.6");
  });

  it("says in plain words what a service still needs", () => {
    const secret = { configured: true, source: "stored", secret: true } as const;
    const video = (id: string): MediaService => VIDEO_MEDIA_SERVICES.find((item) => item.id === id)!;
    expect(mediaServiceState(zhI18n, video("fish"), {})).toEqual({ text: "未配置 API 密钥", tone: "idle" });
    // An older variable name still counts.
    expect(mediaServiceState(zhI18n, video("fish"), { FISH_AUDIO_API_KEY: secret })).toEqual({ text: "API 密钥已配置", tone: "ready" });
    expect(mediaServiceState(zhI18n, video("openai-speech"), { OPENAI_API_KEY: secret })).toEqual({ text: "API 密钥已配置 · 还缺 API 地址", tone: "partial" });
    expect(mediaServiceState(zhI18n, video("index-tts"), {})).toEqual({ text: "未配置 API 地址", tone: "idle" });
    // The Host reports a source without `configured` for an address it refuses to send a key to.
    expect(mediaServiceState(zhI18n, video("asr"), { ASR_API_KEY: secret, ASR_API_URL: { configured: false, source: "stored", secret: false } })).toEqual({ text: "API 地址不能用，请重新填写", tone: "partial" });
  });

  it("names services, fields and what is missing in the reader's language", () => {
    const secret = { configured: true, source: "stored", secret: true } as const;
    const drama = (id: string): MediaService => DRAMA_MEDIA_SERVICES.find((item) => item.id === id)!;
    expect(mediaServiceState(zhI18n, drama("openai-image"), { OPENAI_API_KEY: secret }).text).toBe("API 密钥已配置 · 还缺模型");
    expect(mediaServiceState(enI18n, drama("openai-image"), { OPENAI_API_KEY: secret }).text).toBe("API key set · still missing: Model");
    expect(mediaServiceState(enI18n, drama("openai-image"), {}).text).toBe("Not set: API key");
    const list = (language: "zh" | "en"): string => renderInLanguage(language, <MediaServiceList label="x" services={[drama("minimax-speech")]} preflight={{ settings: {}, writable: false }} />);
    expect(list("zh")).toContain("<strong>MiniMax 配音</strong><span>生成角色对白</span>");
    expect(list("en")).toContain("<strong>MiniMax voice-over</strong><span>Speaks character dialogue</span>");
    const editor = (language: "zh" | "en"): string => renderInLanguage(language, <MediaServiceEditor service={drama("minimax-speech")} onClose={() => undefined}
      preflight={{ settings: { MINIMAX_API_KEY: { configured: false, secret: true }, MINIMAX_BASE_URL: { configured: false, secret: false } }, writable: true }} />);
    expect(editor("zh")).toContain("不填就用海外站。国内站账号请填 https://api.minimaxi.com/v1</small>");
    expect(editor("en")).toContain('title="MINIMAX_BASE_URL">API address</label>');
    expect(editor("en")).toContain("Leave empty for the international site.");
  });

  it("agrees with the Host about which drama adapters can run", () => {
    const names = [...new Set(DRAMA_ADAPTERS.flatMap((adapter) => [...adapter.requiredEnv, ...adapter.optionalEnv]))];
    const secret = (on: readonly string[]): MediaSettingStates => Object.fromEntries(names.map((name) => [name, { configured: on.includes(name), secret: true }]));
    for (const on of [[], ...names.map((name) => [name]), ...names.map((name) => names.filter((other) => other !== name)), names]) {
      const settings = secret(on);
      for (const adapter of dramaAdapterStatuses(settings)) {
        const { tone } = mediaServiceState(zhI18n, DRAMA_MEDIA_SERVICES.find((item) => item.id === adapter.name)!, settings);
        if (adapter.configured) expect(tone, `${adapter.name} with ${on.join()}`).not.toBe("idle");
        else expect(tone, `${adapter.name} with ${on.join()}`).not.toBe("ready");
      }
    }
  });
});

describe("media services on screen", () => {
  it("counts in 制作详情 the services its list shows as connected", async () => {
    mediaHost(["OPENAI_API_KEY", "OPENAI_IMAGE_MODEL", "MINIMAX_API_KEY"]);
    await show(<ProductionStatus sessionId="s" diagnostics={[]} onNavigate={() => undefined} initialOpen />);
    expect([...host.querySelectorAll('[data-state="ready"]')].map((item) => item.getAttribute("data-media-service"))).toEqual(["openai-image", "minimax-speech"]);
    expect(host.querySelector(".oh-story-details-head")?.textContent).toContain("媒体配置 2/5");
  });

  it("keeps 制作详情 open for a click outside while a form holds text that is not saved", async () => {
    mediaHost();
    await show(<ProductionStatus sessionId="s" diagnostics={[]} onNavigate={() => undefined} initialOpen />);
    const outside = () => act(async () => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    const panel = () => host.querySelector("#oh-story-production-details");
    await edit("openai-image");
    const input = field("openai-image", "OPENAI_API_KEY").querySelector("input")!;
    input.value = "sk-typed";
    await outside();
    expect(input.isConnected).toBe(true);
    await press(panel()!.querySelector(".oh-story-details-close"));
    expect(panel()).toBeNull();
    await press(host.querySelector(".oh-story-status-pill"));
    await edit("openai-image");
    await outside();
    expect(panel()).toBeNull();
  });

  it.each([
    ["制作详情 of a film", () => <VideoDetails sessionId="s" project={undefined} onClose={() => undefined} />],
    ["工作台设置", () => <WorkbenchSettingsPanel modes={["video"]} onChange={() => undefined} onClose={() => undefined} />]
  ])("keeps %s open in the same way", async (_name, panel) => {
    mediaHost();
    const close = vi.fn();
    const own = { showModal: HTMLDialogElement.prototype.showModal, close: HTMLDialogElement.prototype.close };
    Object.assign(HTMLDialogElement.prototype, { showModal(this: HTMLDialogElement) { this.open = true; }, close });
    try {
      await show(panel());
      const toggle = host.querySelector(".oh-media-entry-toggle");
      if (toggle !== null) await press(toggle);
      const dialog = host.querySelector("dialog")!;
      const backdrop = () => act(async () => {
        for (const type of ["pointerdown", "click"]) dialog.dispatchEvent(new MouseEvent(type, { bubbles: true, detail: 1, clientX: 900, clientY: 900 }));
      });
      await edit("fish");
      const input = service("fish").querySelector("input")!;
      input.value = "typed";
      await backdrop();
      expect(close).not.toHaveBeenCalled();
      input.value = "";
      await backdrop();
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      Object.assign(HTMLDialogElement.prototype, own);
    }
  });

  it("shows no variable name until a folded part is opened", async () => {
    mediaHost();
    await show(<ProductionStatus sessionId="s" diagnostics={[]} onNavigate={() => undefined} initialOpen />);
    expect(host.querySelectorAll("[data-media-service]")).toHaveLength(5);
    expect(readable()).not.toMatch(VARIABLE);
    await show(<VideoEnvironment />);
    openVideoSettings();
    expect(host.querySelectorAll("[data-media-service]")).toHaveLength(4);
    expect(readable()).toContain("任选一个配音服务即可");
    expect(readable()).not.toMatch(VARIABLE);
    await edit("fish");
    expect(service("fish").querySelectorAll("[data-media-setting]")).toHaveLength(4);
    expect(readable()).not.toMatch(VARIABLE);
    expect(field("fish", "FISH_API_KEY").querySelector("label")?.title).toBe("FISH_API_KEY / FISH_AUDIO_API_KEY");
    expect(host.textContent).toContain("FISH_API_KEY");
  });

  it("saves only what was filled, to the first name, and never shows the value again", async () => {
    const dsh = mediaHost(["FISH_AUDIO_API_KEY"]);
    await show(<VideoEnvironment />);
    expect(stateOf("fish")).toBe("API 密钥已配置");
    await edit("fish");
    const key = field("fish", "FISH_API_KEY").querySelector("input")!;
    expect(document.activeElement).toBe(key);
    expect([key.type, key.autocomplete, key.value]).toEqual(["password", "new-password", ""]);
    expect(field("fish", "FISH_API_KEY").querySelector("output")?.textContent).toBe("来自环境变量");
    expect(buttonNamed(field("fish", "FISH_API_KEY"), "移除")).toBeUndefined();
    expect(field("fish", "FISH_VOICE_ID").querySelector("input")!.type).toBe("text");
    await submit("fish");
    expect(service("fish").querySelector('[role="alert"]')?.textContent).toBe("还没有填写内容。");
    expect(dsh.mutations).toEqual([]);

    key.value = "fake-workbench-key";
    await submit("fish");
    expect(dsh.mutations).toEqual([{ action: "save", name: "FISH_API_KEY", value: "fake-workbench-key" }]);
    expect(service("fish").querySelector("form")).toBeNull();
    expect(document.activeElement).toBe(service("fish").querySelector("button[aria-expanded]"));
    expect(host.innerHTML).not.toContain("fake-workbench-key");

    await edit("fish");
    const again = field("fish", "FISH_API_KEY");
    expect(again.querySelector("input")!.value).toBe("");
    expect(again.querySelector("output")?.textContent).toBe("已保存");
    await press(buttonNamed(again, "移除"));
    expect(dsh.mutations).toHaveLength(1);
    await press(buttonNamed(again, "确认移除"));
    expect(dsh.mutations[1]).toEqual({ action: "remove", name: "FISH_API_KEY" });
    expect(again.querySelector("output")?.textContent).toBe("来自环境变量");
    expect(stateOf("fish")).toBe("API 密钥已配置");
  });

  it("keeps what was typed when a field is refused or the state cannot be read", async () => {
    const dsh = mediaHost();
    await show(<VideoEnvironment />);
    await edit("openai-speech");
    const key = field("openai-speech", "OPENAI_API_KEY").querySelector("input")!;
    const url = field("openai-speech", "TTS_API_URL").querySelector("input")!;
    dsh.setReachable(false);
    key.value = "typed-key";
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(host.textContent).toContain("暂时读不到媒体服务的状态。");
    expect(key.value).toBe("typed-key");
    dsh.setReachable(true);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(host.textContent).not.toContain("暂时读不到媒体服务的状态。");

    dsh.refuse("TTS_API_URL");
    url.value = "http://user:secret@example.test";
    await submit("openai-speech");
    // The key before it is saved; the refused address stays for correction.
    expect(dsh.mutations.map((change) => change.name)).toEqual(["OPENAI_API_KEY"]);
    expect([key.value, url.value]).toEqual(["", "http://user:secret@example.test"]);
    const alert = service("openai-speech").querySelector('[role="alert"]')!;
    expect(alert.textContent).toMatch(/^API 地址没有保存。/u);
    expect(alert.textContent).not.toMatch(/secret|TTS_API_URL/u);
    expect(document.activeElement).toBe(url);
    expect(stateOf("openai-speech")).toBe("API 密钥已配置 · 还缺 API 地址");
  });

  it("leaves DSH-managed settings alone and points to environment variables where it cannot save", async () => {
    const settings = { FISH_API_KEY: { configured: true, source: "environment", secret: true }, FISH_VOICE_ID: { configured: false, secret: false } } as const;
    const fish = VIDEO_MEDIA_SERVICES.slice(0, 1);
    await show(<MediaServiceList label="配音" services={fish} preflight={{ settings, writable: true, readOnly: ["FISH_API_KEY"] }} />);
    await edit("fish");
    expect(field("fish", "FISH_API_KEY").querySelector("input, button")).toBeNull();
    expect(field("fish", "FISH_API_KEY").textContent).toContain("由 DSH 管理，不能在这里修改。");
    expect(field("fish", "FISH_VOICE_ID").querySelector("input")).not.toBeNull();
    expect(renderToStaticMarkup(<MediaServiceList label="配音" services={fish} preflight={{ settings, writable: false }} />)).not.toContain("<button");
    expect(renderToStaticMarkup(<MediaServicesHelp services={fish} writable={false} />)).toContain("请在启动 DSH 前设置环境变量");
  });

  it("opens from the plugin's page on demand, and a key saved there reaches both panels without a reload", async () => {
    const dsh = mediaHost();
    await show(<>
      <section id="page"><OhStoryPluginConfig controller={new WelcomeGuideController(() => undefined)} /></section>
      <section id="video"><VideoEnvironment /></section>
      <section id="drama"><ProductionStatus sessionId="s" diagnostics={[]} onNavigate={() => undefined} initialOpen /></section>
    </>);
    const [page, video, drama] = ["#page", "#video", "#drama"].map((id) => host.querySelector(id)!) as [Element, Element, Element];
    expect([stateOf("openai-speech", video), stateOf("openai-image", drama)]).toEqual(["未配置 API 密钥", "未配置 API 密钥"]);
    expect(page.querySelector("[data-media-service]")).toBeNull();
    // The check starts Python, so the page asks for nothing until the list is opened.
    expect(dsh.requests).toHaveLength(2);
    await press([...page.querySelectorAll("button")].find((button) => button.textContent?.includes("图片、视频与配音服务")));
    expect(dsh.requests).toHaveLength(4);
    expect(page.querySelectorAll("[data-media-service]")).toHaveLength(9);

    await edit("openai-image", page);
    service("openai-image", page).querySelector("input")!.value = "page-key";
    await act(async () => { service("openai-image", page).querySelector("form")!.requestSubmit(); });
    await vi.waitFor(() => { expect(stateOf("openai-speech", video)).toBe("API 密钥已配置 · 还缺 API 地址"); });
    expect(stateOf("openai-image", drama)).toBe("API 密钥已配置 · 还缺模型");
    expect(stateOf("openai-speech", page)).toBe("API 密钥已配置 · 还缺 API 地址");
    expect(host.innerHTML).not.toContain("page-key");
  });
});
