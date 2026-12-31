import type { LocaleRuntime } from "@deepseek-ai/dsh-client-locale/client";
import { createContext, createElement, Fragment, useContext, useSyncExternalStore, type ReactNode } from "react";
import type { HostText } from "../host-text.js";
import { zh } from "./locales/index.js";

export const LOCALE_NAMESPACE = "ohStory";

export type MessageKey = keyof typeof zh;

declare module "@deepseek-ai/dsh-client-ui-slots" {
  interface LocaleNamespaceMap { ohStory: MessageKey }
}

type Slots<Text extends string> = Text extends `${string}{${infer Name}}${infer Rest}` ? Name | Slots<Rest> : never;

/** The `{name}` placeholders of a text. The Chinese dictionary decides them; a test holds English to the same ones. */
export type ParamsOf<Key extends MessageKey> = Slots<(typeof zh)[Key]>;

/** What may fill a placeholder. A nested text is resolved in the language of the text around it. */
export type MessageValue = string | number | HostText | Message;

type Args<Names extends string> = [Names] extends [never] ? [] : [params: Readonly<Record<Names, MessageValue>>];

/** Keys without placeholders: the value type of a label table, as in `Readonly<Record<Status, PlainKey>>`. */
export type PlainKey = { [Key in MessageKey]: [ParamsOf<Key>] extends [never] ? Key : never }[MessageKey];

/** Keys with a `<key>.one` text for a count of 1. */
export type PluralKey = { [Key in MessageKey]: `${Key}.one` extends MessageKey ? Key : never }[MessageKey];

/** Text decided away from a render and resolved when it is shown. Built by {@link message} and {@link pluralMessage} only. */
export interface Message {
  readonly key: MessageKey;
  readonly params?: Readonly<Record<string, MessageValue>>;
}

/** Text of any origin: a project file's own words, the Host's, or a dictionary's. `I18n.text` turns it into a string. */
export type UiText = string | HostText | Message;

export function message<Key extends MessageKey>(key: Key, ...args: Args<ParamsOf<Key>>): Message {
  const params: Message["params"] = args[0];
  return params === undefined ? { key } : { key, params };
}

/** The text for a number of things. `count` is always one of its parameters. */
export function pluralMessage<Key extends PluralKey>(key: Key, count: number, ...args: Args<Exclude<ParamsOf<Key>, "count">>): Message {
  const params: Message["params"] = args[0];
  return { key: count === 1 ? `${key}.one` : key, params: { ...params, count } };
}

/** The interface in one language. A language switch makes a new object, so hooks that use it list it as a dependency. */
export interface I18n {
  /** DSH's language id. */
  readonly language: string;
  readonly t: <Key extends MessageKey>(key: Key, ...args: Args<ParamsOf<Key>>) => string;
  /** Uses `<key>.one` when `count` is 1. */
  readonly plural: <Key extends PluralKey>(key: Key, count: number, ...args: Args<Exclude<ParamsOf<Key>, "count">>) => string;
  /** A string stays as it is. */
  readonly text: (value: UiText) => string;
  /** A sentence with elements in its placeholders, so that each language orders them its own way. */
  readonly rich: <Key extends MessageKey>(key: Key, parts: Readonly<Record<ParamsOf<Key>, ReactNode>>) => ReactNode;
  /** Joins an enumeration the way the language writes one. */
  readonly list: (items: readonly UiText[]) => string;
}

/** Looks a text up; without `params` its placeholders stay in place. */
type Translate = (key: MessageKey, params?: Record<string, string>) => string;

function createI18n(language: string, translate: Translate, resolve: (text: HostText) => string): I18n {
  const text = (value: UiText): string => {
    if (typeof value === "string") return value;
    if (!("key" in value)) return resolve(value);
    if (value.params === undefined) return translate(value.key);
    return translate(value.key, Object.fromEntries(Object.entries(value.params).map(([name, param]) => [name, typeof param === "number" ? String(param) : text(param)])));
  };
  return {
    language,
    text,
    t: (key, ...args) => text(message(key, ...args)),
    plural: (key, count, ...args) => text(pluralMessage(key, count, ...args)),
    rich: (key, parts) => createElement(Fragment, null, ...translate(key).split(/\{(\w+)\}/u)
      .map((part, index) => index % 2 === 0 ? part : (parts as Readonly<Record<string, ReactNode>>)[part])),
    list: (items) => items.map(text).join(translate("shared.list.separator"))
  };
}

/** The interface without DSH's locale service, and the language of anything that must not depend on the reader. */
export const CHINESE: I18n = createI18n(
  "zh",
  (key, params) => params === undefined ? zh[key] : zh[key].replace(/\{(\w+)\}/gu, (slot, name: string) => params[name] ?? slot),
  (text) => text.zh
);

/** An error whose text a person reads. `message` is Chinese, for logs. */
export class UiError extends Error {
  constructor(readonly text: UiText) { super(CHINESE.text(text)); }
}

/** What to show for a caught error. */
export function errorText(error: unknown): UiText {
  if (error instanceof UiError) return error.text;
  return error instanceof Error ? error.message : String(error);
}

/** The current {@link I18n} of one plugin instance: Chinese until DSH's locale service is there. */
export class I18nStore {
  private current = CHINESE;
  private readonly listeners = new Set<() => void>();

  readonly getSnapshot = (): I18n => this.current;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Follow DSH's language. Register the dictionaries under {@link LOCALE_NAMESPACE} first. */
  connect(locale: Pick<LocaleRuntime, "bind" | "getSnapshot" | "resolveText" | "subscribe">): () => void {
    const translate = locale.bind(LOCALE_NAMESPACE);
    // `bind` returns the same function in every language, so memoised components would miss a switch.
    const publish = (): void => { this.set(createI18n(locale.getSnapshot().active, translate, (text) => locale.resolveText({ ...text }))); };
    const unsubscribe = locale.subscribe(publish);
    publish();
    return () => { unsubscribe(); this.set(CHINESE); };
  }

  private set(next: I18n): void {
    this.current = next;
    for (const listener of [...this.listeners]) listener();
  }
}

/** Provided once per `apply`. Without a provider a component is Chinese. */
export const I18nContext = createContext(new I18nStore());

export function useI18n(): I18n {
  const store = useContext(I18nContext);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
