import type { WorkbenchMode } from "./file-activity.js";

/**
 * The unfinished sentence each way in puts into the Composer: the welcome card and the four
 * workbenches' empty states. DSH's model picks a Skill by its catalog description, so each sentence
 * keeps the words that description answers to (`tests/creative-starters.test.ts`).
 */
export const CREATIVE_STARTERS: Readonly<Record<WorkbenchMode, string>> = {
  story: "我想写小说，题材或想法是：",
  drama: "我想新建一个短剧项目，故事是：",
  game: "我想把故事做成游戏，故事是：",
  video: "我想做一条视频解说，原片是："
};

/** For a creator who comes with a manuscript; both sentences repeat what `story-import` answers to. */
export const IMPORT_STARTER = "我想把我的书导进来接着写，稿子在：";

/**
 * The same with the chapter files already found in the workspace root, so there is nothing left to
 * fill in. The count is what their names told, not the extent of the book. `story-import` would take a
 * young serial for a short story by its length and put it into one file, so the sentence says what it is.
 */
export function importChaptersStarter(count: number): string {
  return `把我的书导进来：稿子是这个文件夹里的章节文件（按文件名找到 ${String(count)} 个），序章、番外这些也一起收。这是分章写的长篇，现在字数少也按长篇整理，收进来还是一章一个文件。请保留原文件，把正文原样收进工作台的目录里，再整理设定和大纲。`;
}
