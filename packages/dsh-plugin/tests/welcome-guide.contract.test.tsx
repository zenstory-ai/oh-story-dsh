import { Context } from "@deepseek-ai/cordis";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Config, readWelcomeGuideConfig } from "../src/config.js";
import {
  OhStoryPluginConfig,
  WELCOME_STARTERS,
  WelcomeGuide,
  WelcomeGuideController,
  type WelcomeConfigForm
} from "../src/client/welcome-guide.js";
import { endpoint, ohStoryEndpointUrl, workspaceEndpoint } from "../src/client/workbench-ui.js";
import type { WorkbenchPreferenceStorage } from "../src/client/workbench-presence.js";
import { registerWorkspaceRoute } from "../src/workspace-route.js";

function memoryStorage(entries: Record<string, string> = {}): WorkbenchPreferenceStorage & { readonly entries: Record<string, string> } {
  return {
    entries,
    getItem: (key) => entries[key] ?? null,
    setItem: (key, value) => { entries[key] = value; }
  };
}

function createMockConfigForm(initial: {
  status?: "loading" | "ready" | "unavailable";
  welcomeGuide?: boolean | undefined;
  writable?: boolean;
  acceptWrites?: boolean;
} = {}) {
  const listeners = new Set<() => void>();
  let snapshot = {
    status: initial.status ?? "ready",
    value: initial.welcomeGuide === undefined ? {} : { welcomeGuide: initial.welcomeGuide },
    writable: initial.writable ?? true
  };
  const setCalls: boolean[] = [];
  const form: WelcomeConfigForm & {
    readonly setCalls: readonly boolean[];
    updateSnapshot: (next: typeof snapshot) => void;
  } = {
    setCalls,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set: vi.fn(async (_field: "welcomeGuide", value: boolean) => {
      setCalls.push(value);
      if (initial.acceptWrites === false) return false;
      snapshot = { ...snapshot, value: { welcomeGuide: value } };
      for (const listener of [...listeners]) listener();
      return true;
    }),
    updateSnapshot: (next) => {
      snapshot = next;
      for (const listener of [...listeners]) listener();
    }
  };
  return form;
}

describe("welcomeGuide Host Config contract", () => {
  it("declares a volatile boolean defaulting to true and reads live volatile refs", () => {
    const defaults = Config({});
    expect(readWelcomeGuideConfig(defaults.welcomeGuide)).toBe(true);

    const disabled = Config({ welcomeGuide: false });
    expect(readWelcomeGuideConfig(disabled.welcomeGuide)).toBe(false);

    let live = true;
    const volatileRef = { get: () => live } as unknown as Config["welcomeGuide"];
    expect(readWelcomeGuideConfig(volatileRef)).toBe(true);
    live = false;
    expect(readWelcomeGuideConfig(volatileRef)).toBe(false);
    expect(readWelcomeGuideConfig(undefined)).toBe(true);
  });

  it("exposes live welcomeGuide state on /api/oh-story/config without requiring a Session", async () => {
    let welcomeGuide = true;
    const fetchRoutes = new Map<string, { readonly fetch: (request: Request) => Promise<Response> }>();
    const root = new Context();
    await root.plugin({
      name: "host-stubs",
      apply(context) {
        context.provide("webServer", { register: () => () => {} });
        context.provide("connection" as never, {
          fetch: {
            register(spec: { readonly path: string; readonly fetch: (request: Request) => Promise<Response> }) {
              fetchRoutes.set(spec.path, spec);
              return () => { fetchRoutes.delete(spec.path); };
            }
          }
        } as never);
      }
    });
    const mount = await root.plugin({
      name: "mount-route",
      inject: ["webServer"],
      apply(context) {
        registerWorkspaceRoute(context, {
          maxBytes: () => 65_536,
          fileLimit: () => 1_000,
          welcomeGuide: () => welcomeGuide
        });
      }
    });

    try {
      const configRoute = fetchRoutes.get("/api/oh-story/config");
      expect(configRoute).toBeDefined();
      const first = await configRoute!.fetch(new Request("http://127.0.0.1:3080/api/oh-story/config"));
      expect(first.status).toBe(200);
      expect(await first.json()).toEqual({ welcomeGuide: true });

      welcomeGuide = false;
      const second = await configRoute!.fetch(new Request("http://127.0.0.1:3080/api/oh-story/config"));
      expect(second.status).toBe(200);
      expect(await second.json()).toEqual({ welcomeGuide: false });
    } finally {
      await mount.dispose();
    }
  });
});

describe("WelcomeGuide and OhStoryPluginConfig UI contract", () => {
  it("explains the real boundary between installed workbench and skill-enabled presets", () => {
    const onDismiss = vi.fn();
    const onStartPrompt = vi.fn(() => true);
    const markup = renderToStaticMarkup(<WelcomeGuide onDismiss={onDismiss} onStartPrompt={onStartPrompt} />);

    expect(markup).toContain("Oh Story 创作工作台");
    expect(markup).toContain('class="oh-zs-logo-mark"');
    expect(markup).toContain('class="oh-zs-logo-star"');
    expect(markup).not.toContain("Oh Story 已加载");
    expect(markup).not.toContain("内置示例");
    expect(markup).not.toContain("<style>");
    expect(markup).toContain("Minimal");
    expect(markup).toContain("Standard");
    expect(markup).toContain("关闭欢迎引导");
    expect(markup).toContain("welcomeGuide");
    expect(markup).toContain("Workspaces");
    expect(markup).toContain("Plugins");
    expect(markup).toContain("Oh Story creative workbenches");
    expect(markup).toContain('class="oh-story-welcome-starters"');
    for (const starter of WELCOME_STARTERS) {
      expect(markup).toContain(starter.title);
      // The command is what the click fills in, not something the creator has to read or hover.
      expect(markup).not.toContain(starter.prompt);
    }
    // Visible without opening the details: Standard loads the Skills, Minimal does not.
    expect(markup.slice(markup.indexOf("</details>"))).toContain("Minimal");

    const element = WelcomeGuide({ onDismiss, onStartPrompt });
    const header = (element.props.children as readonly { readonly props?: { readonly children?: unknown } }[])[0];
    const children = header?.props?.children as readonly { readonly props?: { readonly onClick?: () => void } }[];
    children[1]?.props?.onClick?.();
    expect(onDismiss).toHaveBeenCalledTimes(1);

    const busyMarkup = renderToStaticMarkup(<WelcomeGuide onDismiss={onDismiss} dismissing error="保存失败，请重试" />);
    expect(busyMarkup).toContain("关闭中…");
    expect(busyMarkup).toContain('role="alert"');
    expect(busyMarkup).toContain("保存失败，请重试");

    const compactMarkup = renderToStaticMarkup(<WelcomeGuide onDismiss={onDismiss} compact compactPrompt="/story" onToggleCompact={vi.fn()} />);
    expect(compactMarkup).toContain('data-compact="true"');
    expect(compactMarkup).toContain("展开引导");
    expect(compactMarkup).toContain("已填入输入框，按回车或补充想法即可开始");
    expect(compactMarkup).not.toContain("/story");
    expect(compactMarkup).not.toContain('class="oh-story-welcome-starters"');
  });

  it("toggles and persists welcomeGuide through DSH ConfigForm when writable", async () => {
    const store = memoryStorage();
    const controller = new WelcomeGuideController(() => store);
    const form = createMockConfigForm({ welcomeGuide: true, writable: true });
    controller.connectForm(form);

    const enabledMarkup = renderToStaticMarkup(<OhStoryPluginConfig controller={controller} />);
    expect(enabledMarkup).toContain('role="switch"');
    expect(enabledMarkup).toContain('aria-label="空白会话欢迎引导"');
    expect(enabledMarkup).toContain('aria-checked="true"');

    expect(await controller.setEnabled(false)).toBe(true);
    expect(form.setCalls).toEqual([false]);
    const disabledMarkup = renderToStaticMarkup(<OhStoryPluginConfig controller={controller} />);
    expect(disabledMarkup).toContain('aria-checked="false"');
    expect(renderToStaticMarkup(<OhStoryPluginConfig view="summary" controller={controller} />)).toContain("空白会话欢迎引导：已关闭");

    expect(await controller.setEnabled(true)).toBe(true);
    expect(form.setCalls).toEqual([false, true]);
    expect(renderToStaticMarkup(<OhStoryPluginConfig controller={controller} />)).toContain('aria-checked="true"');
  });

  it("surfaces an alert when a Host write fails and locks read-only Host disables", async () => {
    const controller = new WelcomeGuideController(() => memoryStorage());
    const rejectingForm = createMockConfigForm({ welcomeGuide: true, writable: true, acceptWrites: false });
    controller.connectForm(rejectingForm);

    expect(await controller.setEnabled(false)).toBe(false);
    const failedMarkup = renderToStaticMarkup(<OhStoryPluginConfig controller={controller} />);
    expect(failedMarkup).toContain('role="alert"');
    expect(failedMarkup).toContain('aria-checked="true"');

    const lockedController = new WelcomeGuideController(() => memoryStorage());
    lockedController.connectForm(createMockConfigForm({ welcomeGuide: false, writable: false }));
    const lockedMarkup = renderToStaticMarkup(<OhStoryPluginConfig controller={lockedController} />);
    expect(lockedMarkup).toContain('aria-checked="false"');
    expect(lockedMarkup).toContain("disabled");
    expect(lockedMarkup).toContain("welcomeGuide: false");
  });

  it("persists fallback toggle in browser storage on profileless hosts", async () => {
    const store = memoryStorage();
    const first = new WelcomeGuideController(() => store);
    first.connectForm(createMockConfigForm({ status: "unavailable", writable: false }));
    first.ensureFallbackHostConfig(() => Promise.resolve(true));
    await Promise.resolve();

    expect(renderToStaticMarkup(<OhStoryPluginConfig controller={first} />)).toContain('aria-checked="true"');
    expect(await first.setEnabled(false)).toBe(true);
    expect(renderToStaticMarkup(<OhStoryPluginConfig controller={first} />)).toContain('aria-checked="false"');

    const reloaded = new WelcomeGuideController(() => store);
    reloaded.connectForm(createMockConfigForm({ status: "unavailable", writable: false }));
    reloaded.ensureFallbackHostConfig(() => Promise.resolve(true));
    await Promise.resolve();
    expect(renderToStaticMarkup(<OhStoryPluginConfig controller={reloaded} />)).toContain('aria-checked="false"');
    expect(renderToStaticMarkup(<OhStoryPluginConfig controller={reloaded} />)).not.toContain("<style>");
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
