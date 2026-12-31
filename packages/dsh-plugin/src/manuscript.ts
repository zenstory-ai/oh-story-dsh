import { storyBook } from "./creative-paths.js";

/** What the Host and the browser must agree on about a novel's files: their order, length and names. */

const NUMERAL = "零〇一二两三四五六七八九十百千万";
const DIGITS: ReadonlyMap<string, number> = new Map([..."零一二三四五六七八九"].map((digit, value) => [digit, value] as const)).set("〇", 0).set("两", 2);
const UNITS: ReadonlyMap<string, number> = new Map([["十", 10], ["百", 100], ["千", 1_000]]);

/** 十二 → 12, 一百零一 → 101, 二〇一 → 201. */
function chineseNumber(text: string): number {
  if (!/[十百千万]/u.test(text)) return Number([...text].map((digit) => DIGITS.get(digit)).join(""));
  let total = 0;
  let section = 0;
  let digit: number | undefined;
  for (const character of text) {
    const unit = UNITS.get(character);
    if (character === "万") {
      total += (section + (digit ?? 0)) * 10_000;
      section = 0;
      digit = undefined;
    } else if (unit !== undefined) {
      section += (digit ?? 1) * unit;
      digit = undefined;
    } else digit = DIGITS.get(character);
  }
  return total + section + (digit ?? 0);
}

const NUMBERED = new RegExp(`(?<=第\\s*)[${NUMERAL}]+(?=\\s*[章回节卷集部幕篇话])|(?<=^(?:卷|番外)\\s*)[${NUMERAL}]+(?!\\p{Script=Han})`, "gu");
const FRONT_MATTER = /^(?:序[章幕言]?|楔子|引子|前言)(?!\p{Script=Han})/u;

interface NameKey { readonly front: boolean; readonly text: string }

function nameKey(name: string): NameKey {
  return {
    front: FRONT_MATTER.test(name),
    text: name
      .replace(/[０-９]/gu, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xFEE0))
      .replace(NUMBERED, (numeral) => String(chineseNumber(numeral)))
  };
}

/**
 * The one reading order of workspace paths: folder by folder, numbers by value whether written
 * 第2章 or 第二章 (the collator sorts Chinese numerals by pinyin), with 序章 and 楔子 first. Each
 * order remembers the names it has read, so make one per list instead of one per comparison.
 */
export function createPathOrder(): (left: string, right: string) => number {
  const collator = new Intl.Collator("zh-Hans-CN", { numeric: true });
  const keys = new Map<string, NameKey>();
  const keyOf = (name: string): NameKey => {
    const known = keys.get(name);
    if (known !== undefined) return known;
    const key = nameKey(name);
    keys.set(name, key);
    return key;
  };
  return (left, right) => {
    const leftNames = left.split("/");
    const rightNames = right.split("/");
    const shared = Math.min(leftNames.length, rightNames.length);
    for (let index = 0; index < shared; index += 1) {
      if (leftNames[index] === rightNames[index]) continue;
      const leftKey = keyOf(leftNames[index]!);
      const rightKey = keyOf(rightNames[index]!);
      const difference = Number(rightKey.front) - Number(leftKey.front)
        || collator.compare(leftKey.text, rightKey.text)
        || collator.compare(leftNames[index]!, rightNames[index]!);
      if (difference !== 0) return difference;
    }
    return leftNames.length - rightNames.length;
  };
}

/**
 * The length of a text as the workbench shows it: every character but whitespace, punctuation
 * included, without YAML front matter and the title line. The same rule as `visible_chars_v1` in the
 * Oh Story Skills (`wordcount_core.js` `countVisibleChars`), so the Agent and the workbench agree.
 */
export function countWords(text: string): number {
  let body = text.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n");
  const front = /^---\n([\s\S]*?)\n(?:---|\.\.\.)(?:\n|$)/u.exec(body);
  if (front !== null && /^[A-Za-z_\u3400-\u9FFF][^:\n]{0,80}:/mu.test(front[1]!)) body = body.slice(front[0].length);
  body = body.replace(/^(?:[ \t\u3000]*\n)*/u, "").replace(/^[ \t]{0,3}#{1,6}[ \t]+\S.*/u, "");
  return Array.from(body.replace(/[\s\u0085]/gu, "")).length;
}

/** Stated beside every count. */
export const WORD_COUNT_RULE = "字数含标点，不含空格、换行和标题行";

/** The part of a novel path inside its book: `正文/第1章.md` of `青云志/正文/第1章.md`. */
function pathInBook(path: string): string {
  const book = storyBook(path);
  return book === "" ? path : path.slice(book.length + 1);
}

/** A chapter file: `.md` or `.txt` in 正文/ of the workspace or of a book folder. */
export function isChapterPath(path: string): boolean {
  return /^正文\/.+\.(?:md|txt)$/iu.test(pathInBook(path));
}

/** Prose of any kind: a chapter, or the single 正文.md of a short story. */
export function isManuscriptPath(path: string): boolean {
  return isChapterPath(path) || pathInBook(path) === "正文.md";
}

const LOOSE_CHAPTER = new RegExp(`^(?:\\d+[\\s._、-]*|《[^》]+》[\\s._-]*)?(?:第\\s*[0-9０-９${NUMERAL}]+\\s*[章回节卷话]|Chapter[\\s._-]*\\d+).*\\.(?:md|txt)$`, "iu");

/**
 * Whether a file lying outside the creative folders is named like a chapter. Deliberately narrow:
 * the notes and numbered documents of a code folder are not a manuscript.
 */
export function isLooseChapterName(name: string): boolean {
  return LOOSE_CHAPTER.test(name);
}

/** The title a short story gives itself in its first line: `# 外婆死过三回` or 《外婆死过三回》. */
export function storyTitle(text: string): string | undefined {
  const line = text.replace(/^\uFEFF/u, "").split(/\r?\n/u).map((value) => value.trim()).find((value) => value !== "") ?? "";
  const title = (/^#\s+(.+)$/u.exec(line)?.[1] ?? /^《[^《》]+》$/u.exec(line)?.[0])?.trim().replace(/^《([^《》]+)》$/u, "$1").trim();
  if (title === undefined || title.length > 40) return undefined;
  return /^(?:正文|导语|楔子|引子|序章?|第.+[章节回].*|[\d.\s]+)$/u.test(title) ? undefined : title;
}
