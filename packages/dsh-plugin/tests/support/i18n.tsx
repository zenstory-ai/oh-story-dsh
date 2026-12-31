import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CHINESE, I18nContext, I18nStore, LOCALE_NAMESPACE, type I18n } from "../../src/client/i18n.js";
import { en, zh } from "../../src/client/locales/index.js";

type LocaleService = Parameters<I18nStore["connect"]>[0];

/** The part of DSH's locale service the plugin uses, with a language that can change. `locale.contract.test.ts` checks the real one. */
export function localeService(initial: "zh" | "en") {
  let active = initial;
  let revision = 0;
  const listeners = new Set<() => void>();
  const dictionaries = { zh, en } as const;
  const translate = (key: string, params?: Record<string, unknown>): string => {
    const text = dictionaries[active][key as keyof typeof zh] as string | undefined ?? key;
    return params === undefined ? text : text.replace(/\{(\w+)\}/gu, (slot, name: string) => name in params ? String(params[name]) : slot);
  };
  return {
    service: {
      bind: (namespace: string) => {
        if (namespace !== LOCALE_NAMESPACE) throw new Error(`Unknown namespace ${namespace}`);
        return translate;
      },
      getSnapshot: () => ({ active, locales: [], revision }),
      resolveText: (text: string | Readonly<Record<string, string>>) => typeof text === "string" ? text : text[active] ?? text.en!,
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }
    } as unknown as LocaleService,
    listeners,
    setLocale: (next: "zh" | "en"): void => {
      active = next;
      revision += 1;
      for (const listener of [...listeners]) listener();
    }
  };
}

function storeIn(language: "zh" | "en"): I18nStore {
  const store = new I18nStore();
  store.connect(localeService(language).service);
  return store;
}

/** For pure functions that take the interface's language as their first argument. */
export const zhI18n: I18n = CHINESE;
export const enI18n: I18n = storeIn("en").getSnapshot();

/** The static markup of `node` as DSH shows it in that language. */
export function renderInLanguage(language: "zh" | "en", node: ReactNode): string {
  return renderToStaticMarkup(<I18nContext.Provider value={storeIn(language)}>{node}</I18nContext.Provider>);
}
