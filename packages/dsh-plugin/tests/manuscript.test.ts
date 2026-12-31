import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { compileFunction } from "node:vm";
import { describe, expect, it } from "vitest";
import { countLooseChapters, countWords, createPathOrder, isChapterPath, isManuscriptPath, storyTitle } from "../src/manuscript.js";

// Upstream's script is CommonJS and installs as such, but lies in a package of ES modules here.
const script = readFileSync(resolve(import.meta.dirname, "../../knowledge/oh-story/skills/story-long-write/scripts/wordcount_core.js"), "utf8");
const upstream = { exports: {} as { readonly countVisibleChars: (text: string) => number } };
compileFunction(script.replace(/^#!.*/u, ""), ["require", "module", "exports"])(createRequire(import.meta.url), upstream, upstream.exports);

describe("reading order of workspace paths", () => {
  const sorted = (paths: readonly string[]): string[] => [...paths].sort(createPathOrder());
  const chapters = (numerals: readonly string[]): string[] => numerals.map((numeral) => `正文/第${numeral}章 雨.txt`);

  it("puts chapters numbered in Chinese in the order they are read", () => {
    const wanted = chapters(["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "二十", "二十一", "九十九", "一百", "一百零一", "一百一十", "两百", "一千零二"]);
    expect(sorted([...wanted].reverse())).toEqual(wanted);
    expect(sorted(["正文/第二卷/第一章.md", "正文/第十卷/第一章.md", "正文/第一卷/第十章.md", "正文/第一卷/第二章.md"]))
      .toEqual(["正文/第一卷/第二章.md", "正文/第一卷/第十章.md", "正文/第二卷/第一章.md", "正文/第十卷/第一章.md"]);
    expect(sorted(["卷三.md", "卷一.md", "卷二.md"])).toEqual(["卷一.md", "卷二.md", "卷三.md"]);
  });

  it("reads numerals of every kind by value, digit by digit where they have no unit", () => {
    const wanted = ["第1章.md", "第二章.md", "第０３章.md", "第4章.md", "第十章.md", "第012章.md", "第二〇一章.md", "第三百章.md"];
    expect(sorted([...wanted].reverse())).toEqual(wanted);
  });

  it("puts 一、初见, 卷一风起 and the parts 上中下 in the order they are read", () => {
    for (const wanted of [
      ["一、初见.md", "二、重逢.md", "三、离别.md", "十、终.md"],
      ["一.txt", "二.txt", "三.txt", "十.txt"],
      ["卷一风起", "卷二云涌", "卷三雷动", "卷十归来"],
      ["第十章（上）.md", "第十章（中）.md", "第十章（下）.md", "第十一章.md"],
      ["第十章 决战上.md", "第十章 决战中.md", "第十章 决战下.md"],
      ["上卷", "中卷", "下卷"]
    ]) expect(sorted([...wanted].reverse())).toEqual(wanted);
    // A word that only ends in one of the three is not a part.
    expect(sorted(["殿下.md", "殿前.md"])).toEqual(["殿前.md", "殿下.md"]);
  });

  it("starts with 序章 and 楔子, and leaves a numeral inside a title alone", () => {
    expect(sorted(["第一章.md", "番外.md", "楔子.md"])).toEqual(["楔子.md", "第一章.md", "番外.md"]);
    expect(sorted(["大结局.md", "番外.md", "第120章.md", "第001章.md", "结局.md", "大结局之前.md"])).toEqual(["大结局之前.md", "第001章.md", "第120章.md", "番外.md", "大结局.md", "结局.md"]);
    for (const wanted of [
      ["第1章.md", "第2章.md", "大结局上.md", "大结局中.md", "大结局下.md"],
      ["第1章.md", "番外.md", "终章上篇.txt", "终章下篇.txt"],
      ["大结局上山.md", "第1章.md"]
    ]) expect(sorted([...wanted].reverse())).toEqual(wanted);
    expect(sorted(["第2章_三.md", "第2章_二.md", "序幕拉开.md", "第1章.md"])).toEqual(["第1章.md", "第2章_二.md", "第2章_三.md", "序幕拉开.md"]);
  });
});

describe("the length of a text", () => {
  it("is what the Oh Story Skills count: punctuation in, spaces, front matter and the title line out", () => {
    expect(countWords("# 第一章 雨夜\n\n“走吧。”\n\n　　他说：OK，3 点见！\n", "正文/第1章.md")).toBe(5 + 10);
    for (const text of [
      "", "雨。", "\uFEFF# 第一章\r\n\r\n雨下了一夜……\r\n", "---\ntitle: 雨夜\n---\n\n# 第一章\n\n她说：“走。”\n", "---\n\n分隔线不是设定。\n---\n雨\n",
      "\n　\n## 第二章 晴\n\n### 小节\n正文 A-B 100%\n", "没有标题\n# 后面的标题照算\n", "𠮷野家，😀"
    ]) expect(countWords(text, "正文/第1章.md"), JSON.stringify(text)).toBe(upstream.exports.countVisibleChars(text));
  });

  it("is the same for a .txt chapter, whose title has no #, as for the .md made from it", () => {
    for (const title of ["第一章 雨夜", "第一章雨夜", "　　第 12 章：你是谁？", "第三回", "Chapter 3 Rain", "楔子", "序章 雨夜", "番外 旧事", "# 第一章 雨夜"]) {
      expect(countWords(`\uFEFF\r\n${title}\r\n\r\n雨下了一夜。`, "正文/a.txt"), title).toBe(6);
    }
    // Prose that begins like a title, and a second title, are part of the text.
    expect(countWords("第一章我写了三遍。\n雨。", "正文/a.txt")).toBe(11);
    expect(countWords("第一节课下课了\n雨。", "正文/a.txt")).toBe(9);
    expect(countWords("番外人来了\n雨。", "正文/a.txt")).toBe(7);
    expect(countWords("第一章 雨夜\n第一章 雨夜", "正文/a.txt")).toBe(5);
    expect(countWords("第一章 雨夜", "正文/a.md")).toBe(5);
  });
});

describe("manuscript files", () => {
  it("takes .md and .txt chapters of the workspace and of its books", () => {
    for (const path of ["正文/第一章.txt", "正文/第一卷/第1章.md", "青云志/正文/第1章.md", "系列/第一部/正文/第1章.txt"]) expect(isChapterPath(path), path).toBe(true);
    for (const path of ["正文.md", "大纲/正文/第1章.md", "剧集/正文/第1章.md", "正文/封面.png", "第一章.txt"]) expect(isChapterPath(path), path).toBe(false);
    expect(isManuscriptPath("正文.md")).toBe(true);
    expect(isManuscriptPath("外婆/正文.md")).toBe(true);
    expect(isManuscriptPath("设定.md")).toBe(false);
  });

  it("knows a loose chapter by its name, and nothing a code folder holds", () => {
    for (const name of ["第一章 雨夜.txt", "第001章_雨.md", "第十二回.TXT", "01 第一章.txt", "《雨夜》第3章.md", "Chapter 1.txt", "第１章.txt", "青云志 第一章.txt", "重生1988_第12章 雨.txt", "001 雨夜.txt"]) expect(countLooseChapters([name]), name).toBe(1);
    for (const name of ["README.md", "CHANGELOG.md", "01-intro.md", "1. Setup.md", "chapters.md", "关于第三章的意见.md", "细纲_第001章.md", "第一章.png", "第三方许可.txt", "第一集.md", "notes.txt", "大纲 第一章.md", "读书笔记 第三章.md", "序章.md", "前言.md", "番外.txt", "尾声.txt", "0001-使用数据库.md", "2026 计划.txt", "120 旧账.txt"]) expect(countLooseChapters([name]), name).toBe(0);
  });

  it("counts the prologue, extras and ending that lie beside loose chapters", () => {
    expect(countLooseChapters(["楔子.txt", "第一章 雨夜.txt", "第二章 天亮.txt", "番外 旧事.txt", "尾声.txt", "README.md", "尾声感想.txt"])).toBe(5);
    expect(countLooseChapters(["001 雨夜.txt", "099 天亮.txt", "120 旧账.txt", "后记.txt"])).toBe(4);
  });

  it("reads a short story's title from its first line only when that line is one", () => {
    expect(storyTitle("\uFEFF\n# 外婆死过三回\n\n正文")).toBe("外婆死过三回");
    expect(storyTitle("# 《1988年的雨》\n")).toBe("1988年的雨");
    expect(storyTitle("《外婆死过三回》\n\n雨")).toBe("外婆死过三回");
    for (const text of ["", "外婆死的那天下着雨。", "# 正文\n", "# 第一章 雨\n", "# 1.\n", "### 导语\n", "《雨夜》是我写的。\n", `# ${"长".repeat(41)}`]) expect(storyTitle(text), text).toBeUndefined();
  });
});
