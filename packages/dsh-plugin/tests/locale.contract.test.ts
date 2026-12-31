import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import type { LocaleRuntime } from "@deepseek-ai/dsh-client-locale/client";
import { describe, expect, it } from "vitest";
import { CHINESE, I18nStore, LOCALE_NAMESPACE } from "../src/client/i18n.js";
import { en, zh } from "../src/client/locales/index.js";

const root = resolve(import.meta.dirname, "..");
const BUNDLE = "node_modules/@deepseek-ai/dsh-client-locale/lib/client.js";
/** The plugin's own DSH line, and the other supported one where `pnpm typecheck:hosts` installed it. */
const lines = [["default", root], ["alpha", resolve(root, "../../compat/hosts/alpha")]].filter(([line, directory]) => line === "default" || existsSync(join(directory!, BUNDLE)));

interface Registration { readonly factory: (require: (id: string) => unknown) => { readonly LocaleRuntime: new (ctx: object) => LocaleRuntime } }

/** Anything the bundle asks DSH's shell for: the locale service itself uses none of it. */
const shell = (): unknown => new Proxy(() => undefined, { get: (_target, key) => key === Symbol.toPrimitive ? () => "" : shell(), apply: () => shell() });

/** DSH's real locale service from its browser bundle, for a browser that asks for English. */
function dshLocale(directory: string): LocaleRuntime {
  const registrations: Registration[] = [];
  runInNewContext(readFileSync(join(directory, BUNDLE), "utf8"), {
    window: { __ModuleLoader__: { load: (registration: Registration) => { registrations.push(registration); } } },
    navigator: { languages: ["en-US"], language: "en-US" }
  });
  return new (registrations[0]!.factory(shell).LocaleRuntime)({ emit: () => undefined, effect: () => undefined });
}

describe.each(lines)("DSH's locale service, %s line", (_line, directory) => {
  it("shows the plugin's dictionaries in the active language, and English for languages the plugin does not have", () => {
    const locale = dshLocale(directory!);
    const unregister = locale.register(LOCALE_NAMESPACE, { zh, en });
    const store = new I18nStore();
    // DSH's shortcut service refreshes its labels like this, and hears of a switch before the plugin does.
    let label = "";
    locale.subscribe(() => { label = store.getSnapshot().t("shell.shortcuts.save"); });
    const disconnect = store.connect(locale);
    const shown = (): readonly string[] => {
      const i18n = store.getSnapshot();
      return [i18n.language, i18n.t("shared.draft.label", { title: "T" }), i18n.plural("shared.conflict.sameParagraphs", 1), i18n.text({ en: "E", zh: "中" })];
    };
    expect(shown()).toEqual(["en", "T local draft", "1 paragraph is the same", "E"]);
    const before = store.getSnapshot();
    locale.setLocale("zh");
    expect(label).toBe("保存文稿");
    expect(shown()).toEqual(["zh", "T 本地草稿", "1 段相同", "中"]);
    expect(store.getSnapshot()).not.toBe(before);
    locale.addLanguage({ id: "ja", label: "日本語", fallback: "en" });
    locale.setLocale("ja");
    expect(shown()).toEqual(["ja", "T local draft", "1 paragraph is the same", "E"]);
    disconnect();
    unregister();
    expect(store.getSnapshot()).toBe(CHINESE);
    expect(() => { locale.register(LOCALE_NAMESPACE, { zh, en }); }).not.toThrow();
  });
});
