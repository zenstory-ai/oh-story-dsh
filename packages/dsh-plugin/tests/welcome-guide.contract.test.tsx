import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Config } from "../src/config.js";
import { CREATIVE_STARTERS, importChaptersStarter } from "../src/client/creative-starters.js";
import { CHINESE } from "../src/client/i18n.js";
import {
  OhStoryPluginConfig,
  WELCOME_STARTERS,
  WelcomeGuide,
  WelcomeGuideController,
  type WelcomeConfigForm
} from "../src/client/welcome-guide.js";
import { endpoint, ohStoryEndpointUrl, workspaceEndpoint } from "../src/client/workbench-ui.js";
import type { WorkbenchPreferenceStorage } from "../src/client/workbench-presence.js";
import { enI18n } from "./support/i18n.js";

function memoryStorage(entries: Record<string, string> = {}): WorkbenchPreferenceStorage & { readonly entries: Record<string, string> } {
  return {
    entries,
    getItem: (key) => entries[key] ?? null,
    setItem: (key, value) => { entries[key] = value; }
  };
}

/** `welcomeGuide` as DSH delivers it to the browser entry. */
function hostConfig(initial: boolean | undefined) {
  const listeners = new Set<() => void>();
  let value = initial;
  return {
    get: () => value,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    deliver: (next: boolean) => {
      value = next;
      for (const listener of [...listeners]) listener();
    }
  };
}

function configForm(options: { status?: "loading" | "ready" | "unavailable"; writable?: boolean; set?: (value: unknown) => Promise<boolean> } = {}) {
  const set = vi.fn((_field: string, value: unknown) => options.set?.(value) ?? Promise.resolve(true));
  const snapshot = { status: options.status ?? "ready", value: {}, base: {}, user: {}, revision: 1, writable: options.writable ?? true };
  return { getSnapshot: () => snapshot, subscribe: () => () => undefined, set } satisfies WelcomeConfigForm;
}

const pageOf = (controller: WelcomeGuideController): string => renderToStaticMarkup(<OhStoryPluginConfig controller={controller} />);

describe("welcomeGuide Host Config contract", () => {
  it("declares a volatile boolean defaulting to true", () => {
    expect(Config({}).welcomeGuide.get()).toBe(true);
    expect(Config({ welcomeGuide: false }).welcomeGuide.get()).toBe(false);
  });
});

describe("WelcomeGuide and OhStoryPluginConfig UI contract", () => {
  it("gives plain advice, with no DSH mode name, English gloss, command or setting name in sight", () => {
    const onDismiss = vi.fn();
    const onStartPrompt = vi.fn(() => true);
    const markup = renderToStaticMarkup(<WelcomeGuide onDismiss={onDismiss} onStartPrompt={onStartPrompt} />);

    expect(markup).toContain("Oh Story 创作工作台");
    expect(markup).toContain('class="oh-zs-logo-mark"');
    expect(markup).toContain('class="oh-zs-logo-star"');
    expect(markup).not.toContain("Oh Story 已加载");
    expect(markup).not.toContain("内置示例");
    expect(markup).not.toContain("<style>");
    for (const jargon of ["Standard", "Minimal", "PTC", "Workspace", "Plugins", "Model Settings", "creative workbenches", "welcomeGuide"]) expect(markup).not.toContain(jargon);
    expect(markup).toContain('aria-label="不再显示欢迎引导"');
    expect(markup).toContain("插件 → Oh Story 创作工作台");
    const [visible = "", folded = ""] = markup.split("<details");
    // 0.4.1 shows no mode choice, so only the folded help mentions one, and says so.
    expect(visible).not.toContain("模式");
    expect(folded).toContain("如果输入框旁有会话模式可选，用默认的就行；聊天模式不能读写文件，写不了作品");
    expect(folded).toContain("里面有「正文」「大纲」「设定」这类文件夹时，工作台会自动展开");
    expect(visible).toContain("接着写已有的稿子");
    expect(markup).toContain('class="oh-story-welcome-starters"');
    for (const starter of WELCOME_STARTERS) {
      expect(markup).toContain(CHINESE.t(starter.title));
    }

    const busyMarkup = renderToStaticMarkup(<WelcomeGuide onDismiss={onDismiss} dismissing error="保存失败，请重试" />);
    expect(busyMarkup).toMatch(/aria-label="不再显示欢迎引导"[^>]*disabled=""/u);
    expect(busyMarkup).toContain('role="alert"');
    expect(busyMarkup).toContain("保存失败，请重试");

    const compactMarkup = renderToStaticMarkup(<WelcomeGuide onDismiss={onDismiss} compact compactPrompt={CHINESE.t(CREATIVE_STARTERS.story)} onToggleCompact={vi.fn()} />);
    expect(compactMarkup).toContain('data-compact="true"');
    expect(compactMarkup).toContain("展开引导");
    expect(compactMarkup).toContain("已填入输入框，接着写完这句话再发送");
    expect(renderToStaticMarkup(<WelcomeGuide compact compactPrompt={importChaptersStarter(CHINESE, 3)} />)).toContain("已填入输入框，看过没问题再发送");
    // Whether a sentence is left open is told by its colon, which each language writes its own way.
    expect(renderToStaticMarkup(<WelcomeGuide compact compactPrompt={enI18n.t(CREATIVE_STARTERS.story)} />)).toContain("接着写完这句话再发送");
    expect(renderToStaticMarkup(<WelcomeGuide compact compactPrompt={importChaptersStarter(enI18n, 3)} />)).toContain("看过没问题再发送");
    expect(compactMarkup).not.toContain(CHINESE.t(CREATIVE_STARTERS.story));
    expect(compactMarkup).not.toContain('class="oh-story-welcome-starters"');
  });

  it("shows the value DSH delivers and writes through the settings form, without a request of its own", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      const host = hostConfig(true);
      const store = memoryStorage();
      const controller = new WelcomeGuideController(() => store);
      expect(pageOf(controller)).toContain('aria-checked="false"');
      controller.connectHost(host);
      const form = configForm();
      controller.connectForm(form);
      expect(pageOf(controller)).toContain('role="switch"');
      expect(pageOf(controller)).toContain('aria-label="空白会话欢迎引导"');
      expect(pageOf(controller)).toContain('aria-checked="true"');

      // DSH accepts the write before it delivers the new value; the switch must not flip back between.
      expect(await controller.setEnabled(false)).toBe(true);
      expect(form.set).toHaveBeenCalledWith("welcomeGuide", false);
      expect(pageOf(controller)).toContain('aria-checked="false"');
      host.deliver(false);
      expect(controller.getSnapshot()).toMatchObject({ hostValue: false, optimisticValue: undefined, saving: false });
      expect(renderToStaticMarkup(<OhStoryPluginConfig view="summary" controller={controller} />)).toContain("空白会话欢迎引导：已关闭");

      // An edit elsewhere, such as in cordis.yml, reaches the open page.
      host.deliver(true);
      expect(pageOf(controller)).toContain('aria-checked="true"');
      expect(store.entries).toEqual({});
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("surfaces an alert when a Host write fails and locks read-only Host disables", async () => {
    for (const set of [() => Promise.resolve(false), () => Promise.reject(new Error("连接已断开"))]) {
      const controller = new WelcomeGuideController(() => memoryStorage());
      controller.connectHost(hostConfig(true));
      controller.connectForm(configForm({ set }));
      expect(await controller.setEnabled(false)).toBe(false);
      expect(pageOf(controller)).toContain('role="alert"');
      expect(pageOf(controller)).toContain('aria-checked="true"');
    }

    const locked = new WelcomeGuideController(() => memoryStorage());
    locked.connectHost(hostConfig(false));
    locked.connectForm(configForm({ writable: false }));
    expect(pageOf(locked)).toContain('aria-checked="false"');
    expect(pageOf(locked)).toContain("disabled");
    expect(pageOf(locked)).toContain("DSH 的配置文件已固定关闭欢迎引导，这里不能修改。");
    // The setting's name is for who edits that file, on hover.
    expect(pageOf(locked).replace(/<[^>]*>/gu, "")).not.toContain("welcomeGuide");
    expect(await locked.setEnabled(true)).toBe(false);
  });

  it("persists the choice in browser storage on profileless hosts", async () => {
    const store = memoryStorage();
    const open = (): WelcomeGuideController => {
      const controller = new WelcomeGuideController(() => store);
      controller.connectHost(hostConfig(true));
      controller.connectForm(configForm({ status: "unavailable", writable: false }));
      return controller;
    };
    const first = open();
    expect(pageOf(first)).toContain('aria-checked="true"');
    expect(await first.setEnabled(false)).toBe(true);
    expect(pageOf(first)).toContain('aria-checked="false"');
    expect(pageOf(open())).toContain('aria-checked="false"');
  });

  it("resolves api/oh-story URLs document-relatively under HTTP mount prefixes and falls back cleanly in non-HTTP environments", () => {
    try {
      vi.stubGlobal("document", { baseURI: "https://proxy.example/dsh/mount/" });
      vi.stubGlobal("location", { origin: "https://proxy.example" });
      expect(ohStoryEndpointUrl("config")).toBe("https://proxy.example/dsh/mount/api/oh-story/config");
      expect(endpoint("workspace", "s1")).toBe("https://proxy.example/dsh/mount/api/oh-story/workspace?sessionId=s1");
      expect(workspaceEndpoint("s1")).toBe("https://proxy.example/dsh/mount/api/oh-story/workspace?sessionId=s1&base=%2Fdsh%2Fmount%2F");
      expect(endpoint("media", "s1", "封面/a.png", "v2")).toBe(
        "https://proxy.example/dsh/mount/api/oh-story/media?sessionId=s1&path=%E5%B0%81%E9%9D%A2%2Fa.png&version=v2"
      );

      vi.stubGlobal("document", { baseURI: "about:blank" });
      vi.stubGlobal("location", { origin: "null" });
      expect(ohStoryEndpointUrl("config")).toBe("/api/oh-story/config");
      expect(endpoint("workspace", "s1")).toBe("/api/oh-story/workspace?sessionId=s1");
      expect(workspaceEndpoint("s1")).toBe("/api/oh-story/workspace?sessionId=s1");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
