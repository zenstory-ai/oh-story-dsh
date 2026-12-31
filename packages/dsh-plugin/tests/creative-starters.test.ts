import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CREATIVE_STARTERS, IMPORT_STARTER, importChaptersStarter } from "../src/client/creative-starters.js";
import type { WorkbenchMode } from "../src/client/file-activity.js";
import { CHINESE } from "../src/client/i18n.js";
import {
  createDramaSkillProvider,
  createNovelToGameSkillProvider,
  createOhStorySkillProvider,
  createVideoRecapSkillProvider
} from "../src/skill-provider.js";

const knowledge = resolve(import.meta.dirname, "../../knowledge");
/** DSH lists at most this much of a Skill's description to the model. */
const CATALOG_DESCRIPTION = 500;

/** The Skill each sentence is for, and the words of its description the sentence repeats. */
const EXPECTED: Readonly<Record<WorkbenchMode, { readonly skill: string; readonly words: readonly string[] }>> = {
  story: { skill: "story", words: ["我想写小说"] },
  drama: { skill: "short-drama", words: ["建", "短剧", "项目"] },
  game: { skill: "novel-to-game", words: ["做成游戏"] },
  video: { skill: "video-recap", words: ["解说"] }
};

describe("starter sentences", () => {
  it("are plain sentences that repeat what the wanted Skill's catalog entry answers to", async () => {
    const lists = await Promise.all([
      createOhStorySkillProvider(resolve(knowledge, "oh-story/skills")),
      createDramaSkillProvider(resolve(knowledge, "drama/skills")),
      createNovelToGameSkillProvider(resolve(knowledge, "novel-to-game/skills")),
      createVideoRecapSkillProvider(resolve(knowledge, "video-recap/skills"))
    ].map(async (provider) => {
      const listed = await provider.list({});
      if (!Array.isArray(listed)) throw new Error("Expected a complete bundled catalog.");
      return listed;
    }));
    const catalog = new Map(lists.flat().map((skill) => [skill.name, skill.description.slice(0, CATALOG_DESCRIPTION)]));
    for (const [mode, { skill, words }] of Object.entries(EXPECTED)) {
      const sentence = CHINESE.t(CREATIVE_STARTERS[mode as WorkbenchMode]);
      // A leading slash opens DSH's command menu; the open end is where the creator goes on.
      expect(sentence).toMatch(/^我想[^/]+：$/u);
      expect(sentence).not.toMatch(/cover|contain|路径/u);
      for (const word of words) {
        expect(sentence, mode).toContain(word);
        expect(catalog.get(skill), skill).toContain(word);
      }
    }
    // Someone without a story yet can finish the sentence with a mood or a genre.
    expect(CHINESE.t(CREATIVE_STARTERS.story)).toContain("题材或想法");
    for (const sentence of [CHINESE.t(IMPORT_STARTER), importChaptersStarter(CHINESE, 3)]) {
      expect(sentence).not.toMatch(/\//u);
      expect(sentence).toContain("把我的书导进来");
    }
    // The count must not limit the import. `story-import` goes by length unless it is told what the book is.
    expect(importChaptersStarter(CHINESE, 3)).toMatch(/找到 3 个.*序章、番外.*一起收/u);
    expect(importChaptersStarter(CHINESE, 3)).toMatch(/长篇.*字数少也按长篇整理.*一章一个文件/u);
    expect(catalog.get("story-import")).toContain("把我的书导进来");
  });
});
