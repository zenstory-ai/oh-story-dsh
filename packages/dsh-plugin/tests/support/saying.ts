import type { UiText } from "../../src/client/i18n.js";
import { zhI18n } from "./i18n.js";

/** Matches a stored text by what it says in Chinese: a part of it, or a pattern. */
export function saying(expected: string | RegExp): unknown {
  return {
    asymmetricMatch: (value: UiText | undefined): boolean => {
      if (value === undefined) return false;
      const text = zhI18n.text(value);
      return typeof expected === "string" ? text.includes(expected) : expected.test(text);
    },
    toString: () => "Saying",
    toAsymmetricMatcher: () => `Saying ${String(expected)}`
  };
}
