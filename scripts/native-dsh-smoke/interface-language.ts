/**
 * Whether a workbench shown in English still says something in Chinese. The projects, files and folders
 * are Chinese in every language, so a Chinese word counts as the workbench's own only when nothing the
 * creator or the Agent wrote contains it.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { zh } from "../../packages/dsh-plugin/src/client/locales/index.js";

export interface CreatorContent {
  /** Everything the creator and the Agent wrote, file and folder names included. */
  readonly text: string;
  /** The names and short phrases in it, which may be the same word as one of the workbench's labels. */
  readonly names: ReadonlySet<string>;
}

const CHINESE_WORDS = /\p{Script=Han}+/gu;
const LABELS: ReadonlySet<string> = new Set(Object.values(zh).filter((text) => /\p{Script=Han}/u.test(text)));

export function creatorContent(written: readonly string[]): CreatorContent {
  const text = written.join("\n");
  return { text, names: new Set(text.split(/[\s/\\.,:|#*`"'()[\]\-_，。、：；·「」（）]+/u)) };
}

/** The texts and names of files under the project folders, as {@link creatorContent} takes them. */
export async function projectTexts(roots: readonly string[]): Promise<string[]> {
  const files = await Promise.all(roots.map(async (root) => (await readdir(root, { recursive: true, withFileTypes: true })).map((entry) => ({
    name: entry.name,
    path: entry.isFile() && /\.(?:md|txt|json|srt|html)$/u.test(entry.name) ? join(entry.parentPath, entry.name) : undefined
  }))));
  return (await Promise.all(files.flat().map(async ({ name, path }) => path === undefined ? [name] : [name, await readFile(path, "utf8")]))).flat();
}

/** The shown texts that are the workbench's own and still Chinese, each once. */
export function leftoverChinese(shown: readonly string[], creator: CreatorContent): readonly string[] {
  return [...new Set(shown.map((text) => text.trim()))].filter((text) => (
    (LABELS.has(text) && !creator.names.has(text)) || (text.match(CHINESE_WORDS) ?? []).some((word) => !creator.text.includes(word))
  ));
}
