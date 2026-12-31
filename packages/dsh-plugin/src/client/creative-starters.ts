import type { WorkbenchMode } from "./file-activity.js";
import type { PlainKey } from "./i18n.js";

/**
 * The unfinished sentence each way in puts into the Composer: the welcome card and the four
 * workbenches' empty states. DSH's model picks a Skill by its catalog description, so each sentence
 * keeps the words that description answers to (`tests/creative-starters.test.ts`).
 */
export const CREATIVE_STARTERS: Readonly<Record<WorkbenchMode, PlainKey>> = {
  story: "shared.starter.story",
  drama: "shared.starter.drama",
  game: "shared.starter.game",
  video: "shared.starter.video"
};
