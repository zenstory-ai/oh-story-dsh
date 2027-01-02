/**
 * The workbench's own texts. Every part owns the keys that start with its file's name, so parts never
 * overwrite each other. Chinese decides which keys and placeholders exist; English must match it.
 */
import * as archetypes from "./archetypes.js";
import * as drama from "./drama.js";
import * as game from "./game.js";
import * as media from "./media.js";
import * as shared from "./shared.js";
import * as shell from "./shell.js";
import * as video from "./video.js";

export const zh = { ...shared.zh, ...shell.zh, ...game.zh, ...drama.zh, ...video.zh, ...media.zh, ...archetypes.zh };
export const en = { ...shared.en, ...shell.en, ...game.en, ...drama.en, ...video.en, ...media.en, ...archetypes.en } satisfies Record<keyof typeof zh, string>;
