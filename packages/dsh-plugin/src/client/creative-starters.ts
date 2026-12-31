import type { WorkbenchMode } from "./file-activity.js";
import type { I18n, PlainKey } from "./i18n.js";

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

/** For a creator who comes with a manuscript; both sentences repeat what `story-import` answers to. */
export const IMPORT_STARTER: PlainKey = "shared.starter.import";

/**
 * The same with the chapter files already found in the workspace root, so there is nothing left to
 * fill in. The count is what their names told, not the extent of the book. `story-import` would take a
 * young serial for a short story by its length and put it into one file, so the sentence says what it is.
 */
export function importChaptersStarter(i18n: I18n, count: number): string {
  return i18n.plural("shared.starter.importChapters", count);
}
