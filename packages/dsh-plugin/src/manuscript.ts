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

/** The numeral of 第十二章, 卷一风起 and 番外二, and one that opens a name as in 一、初见. */
const NUMBERED = new RegExp(`(?<=第\\s*)[${NUMERAL}]+(?=\\s*[章回节卷集部幕篇话])|(?<=^(?:卷|番外)\\s*)[${NUMERAL}]+|^[${NUMERAL}]+(?=[\\s、.．:：_-]|$)`, "gu");
const ENDING_WORD = "(?:尾声|后记|终章|大?结局)";
/** 上, 中 or 下 naming a part: 第十章（上）, 上卷, 大结局上, or the end of a chapter's name such as 第十章 决战下.md. */
const PART = new RegExp(`(?<=^${ENDING_WORD})[上中下](?=[卷部篇册集]?(?!\\p{Script=Han}))|(?<=[（(【[]\\s*)[上中下](?=[卷部篇册集]?\\s*[）)】\\]])|^[上中下](?=[卷部篇册集])|(?<=^第.*)[上中下](?=[卷部篇册集]?(?:\\.[^.]+)?$)`, "gu");
const PART_RANK: Readonly<Record<string, string>> = { 上: "1", 中: "2", 下: "3" };
const FRONT_MATTER_NAME = "(?:序[章幕言]?|楔子|引子|前言)(?!\\p{Script=Han})";
const FRONT_MATTER = new RegExp(`^${FRONT_MATTER_NAME}`, "u");

/** 大结局上 is one too; 大结局之前 is not. */
const ENDING_NAME = `${ENDING_WORD}(?=(?:[上中下][卷部篇册集]?)?(?!\\p{Script=Han}))`;
const ENDING = new RegExp(`^${ENDING_NAME}`, "u");

/** `place` is 0 before the chapters, 1 among them and 2 after them. */
interface NameKey { readonly place: number; readonly text: string }

function nameKey(name: string): NameKey {
  return {
    place: FRONT_MATTER.test(name) ? 0 : ENDING.test(name) ? 2 : 1,
    text: name
      .replace(/[０-９]/gu, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xFEE0))
      .replace(NUMBERED, (numeral) => String(chineseNumber(numeral)))
      .replace(PART, (part) => PART_RANK[part]!)
  };
}

/**
 * The one reading order of workspace paths: folder by folder, numbers by value whether written
 * 第2章 or 第二章 (the collator sorts Chinese numerals, and 上中下, by pinyin), with 序章 and 楔子
 * first and 尾声 and 大结局 last. Each order remembers the names it has read, so make one per list instead of one per comparison.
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
      const difference = leftKey.place - rightKey.place
        || collator.compare(leftKey.text, rightKey.text)
        || collator.compare(leftNames[index]!, rightNames[index]!);
      if (difference !== 0) return difference;
    }
    return leftNames.length - rightNames.length;
  };
}

/** A first line that is the chapter's title in a file without markup. A sentence that only begins like one ends in a full stop. */
const PLAIN_TITLE = new RegExp(`^[ \\t\u3000]*(?:第[ \\t]*[0-9０-９${NUMERAL}]+[ \\t]*(?:章|[回节卷话](?!\\p{Script=Han}))|Chapter[ \\t]*\\d+|(?:${FRONT_MATTER_NAME}|${ENDING_NAME}|番外(?!\\p{Script=Han})))[^\\n]{0,40}(?<![。，])(?=\\n|$)`, "iu");

/**
 * The length of a text as the workbench shows it, which `shell.words.rule` states in the interface: every character but whitespace, punctuation
 * included, without YAML front matter and the title line. The same rule as `visible_chars_v1` in the
 * Oh Story Skills (`wordcount_core.js` `countVisibleChars`), so the Agent and the workbench agree.
 * A `.txt` has no `#` to mark its title, so there a first line reading 第一章 雨夜 or 楔子 is it: the
 * chapter keeps its length when it becomes a `.md`.
 */
export function countWords(text: string, path: string): number {
  return Array.from(countedText(text, path).replace(/[\s\u0085]/gu, "")).length;
}

/** What `countWords` counts: the text without YAML front matter and the title line. */
export function countedText(text: string, path: string): string {
  let body = text.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n");
  const front = /^---\n([\s\S]*?)\n(?:---|\.\.\.)(?:\n|$)/u.exec(body);
  if (front !== null && /^[A-Za-z_\u3400-\u9FFF][^:\n]{0,80}:/mu.test(front[1]!)) body = body.slice(front[0].length);
  body = body.replace(/^(?:[ \t\u3000]*\n)*/u, "").replace(/^[ \t]{0,3}#{1,6}[ \t]+\S.*/u, "");
  if (/\.txt$/iu.test(path)) body = body.replace(PLAIN_TITLE, "");
  return body;
}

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

/** 第一章 雨夜.txt, also behind a number or the book's title, and the 001 雨夜.txt of a novel cut into files. */
const LOOSE_CHAPTER = new RegExp(`^(?:(?:\\d+[\\s._、-]*|《[^》]+》[\\s._-]*|(?![\\p{Script=Han}\\d]*(?:纲|设定|人物|伏笔|剧本|分镜|笔记|摘要|意见|批注|点评|总结))[\\p{Script=Han}\\d]{1,20}[\\s._-]+)?(?:第\\s*[0-9０-９${NUMERAL}]+\\s*[章回节卷话]|Chapter[\\s._-]*\\d+).*\\.(?:md|txt)|0\\d{2,3}[\\s._、-]+\\p{Script=Han}.*\\.txt)$`, "iu");
/** What belongs to a manuscript only when chapters lie beside it. */
const BESIDE_CHAPTERS = new RegExp(`^(?:(?:${FRONT_MATTER_NAME}|番外|${ENDING_NAME}).*\\.(?:md|txt)|\\d{3,4}[\\s._、-]+\\p{Script=Han}.*\\.txt)$`, "iu");

/**
 * How many of the files lying outside the creative folders are a manuscript, judged by their names.
 * Deliberately narrow: the notes and numbered documents of a code folder are none, and a 前言.md or
 * 番外.txt counts only beside a chapter.
 */
export function countLooseChapters(names: readonly string[]): number {
  if (!names.some((name) => LOOSE_CHAPTER.test(name))) return 0;
  return names.filter((name) => LOOSE_CHAPTER.test(name) || BESIDE_CHAPTERS.test(name)).length;
}

/** The title a short story gives itself in its first line: `# 外婆死过三回` or 《外婆死过三回》. */
export function storyTitle(text: string): string | undefined {
  const line = text.replace(/^\uFEFF/u, "").split(/\r?\n/u).map((value) => value.trim()).find((value) => value !== "") ?? "";
  const title = (/^#\s+(.+)$/u.exec(line)?.[1] ?? /^《[^《》]+》$/u.exec(line)?.[0])?.trim().replace(/^《([^《》]+)》$/u, "$1").trim();
  if (title === undefined || title.length > 40) return undefined;
  return /^(?:正文|导语|楔子|引子|序章?|第.+[章节回].*|[\d.\s]+)$/u.test(title) ? undefined : title;
}
