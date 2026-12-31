import type { WorkbenchMode } from "./file-activity.js";

/**
 * The unfinished sentence each way in puts into the Composer: the welcome card and the four
 * workbenches' empty states. DSH's model picks a Skill by its catalog description, so each sentence
 * keeps the words that description answers to (`tests/creative-starters.test.ts`).
 */
export const CREATIVE_STARTERS: Readonly<Record<WorkbenchMode, string>> = {
  story: "我想写小说，故事是：",
  drama: "我想新建一个短剧项目，故事是：",
  game: "我想把故事做成游戏，故事是：",
  video: "我想做一条视频解说，原片是："
};
