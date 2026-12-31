import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DRAMA_DIRECTORIES, STORY_DIRECTORIES } from "../src/creative-paths.js";
import { en, zh } from "../src/client/locales/index.js";

interface Part { readonly zh: Record<string, string>; readonly en: Record<string, string> }
const directory = new URL("../src/client/locales/", import.meta.url);
const parts = readdirSync(directory).filter((file) => file !== "index.ts").map((file) => file.replace(/\.ts$/u, ""));
const texts = Object.keys(zh) as (keyof typeof zh)[];
const placeholders = (text: string): readonly string[] => [...new Set([...text.matchAll(/\{(\w+)\}/gu)].map((match) => match[1]!))].sort();

describe("dictionaries", () => {
  it("merges every part, each with the keys that start with its file's name", async () => {
    expect(parts).toContain("shared");
    for (const name of parts) {
      const part = await import(`../src/client/locales/${name}.ts`) as Part;
      expect(Object.keys(part.zh).filter((key) => !key.startsWith(`${name}.`)), name).toEqual([]);
      expect(zh).toMatchObject(part.zh);
      expect(en).toMatchObject(part.en);
    }
  });

  it("says everything in both languages, with the same placeholders", () => {
    expect(Object.keys(en).sort()).toEqual([...texts].sort());
    for (const key of texts) {
      expect(zh[key].trim(), key).not.toBe("");
      expect(en[key].trim(), key).not.toBe("");
      expect(placeholders(en[key]), key).toEqual(placeholders(zh[key]));
      // A brace that is no placeholder would be shown as it is.
      expect(`${zh[key]}${en[key]}`.replace(/\{\w+\}/gu, ""), key).not.toMatch(/[{}]/u);
    }
  });

  it("gives every text for a count of one a text for the other counts", () => {
    for (const key of texts.filter((name) => name.endsWith(".one"))) {
      const base = key.slice(0, -".one".length) as keyof typeof zh;
      expect(zh[base], key).toContain("{count}");
      expect(placeholders(zh[key]), key).toEqual(placeholders(zh[base]));
    }
  });

  it("tells the button that confirms from the one that asked", () => {
    for (const texts of [zh, en]) {
      expect(texts["media.edit.remove.confirm"]).not.toBe(texts["media.edit.remove"]);
      expect(texts["shared.draft.discardConfirm"]).not.toBe(texts["shared.draft.discard"]);
      expect(texts["drama.jobs.stopRun.confirm"]).not.toBe(texts["drama.jobs.stopRun"]);
    }
  });

  it("keeps Chinese out of the English texts, except the names of project files and folders", () => {
    const folders = new RegExp([...STORY_DIRECTORIES, ...DRAMA_DIRECTORIES].join("|"), "gu");
    for (const key of texts) {
      expect(en[key].replace(/[\u3400-\u9fff]+\.(?:md|json|mp4)/gu, "").replace(folders, ""), key).not.toMatch(/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/u);
    }
  });
});
