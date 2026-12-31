import { describe, expect, it } from "vitest";
import { programFileCalls } from "../src/client/program-calls.js";

const write = (content: string, path = "正文/a.md"): object => ({ name: "write", args: { file_path: path, content } });
const target = (path = "正文/a.md"): object => ({ name: "write", args: { file_path: path } });
/** `tools.write` to 正文/a.md with this much of the content expression streamed. */
const content = (expression: string): string => `await tools.write({ file_path: "正文/a.md", content: ${expression}`;

describe("programFileCalls", () => {
  it("reads the array of lines DSH asks Agent Mode programs to write", () => {
    const program = 'await tools.write({\n  file_path: "正文/第001章.md",\n  content: [\n    "# 第一章",\n    "",\n    "雨下了一';
    expect(programFileCalls(program)).toEqual([write("# 第一章\n\n雨下了一", "正文/第001章.md")]);
    expect(programFileCalls(content('["一", "二", ""].join("\\n") })'))).toEqual([write("一\n二\n")]);
    expect(programFileCalls(content("['一', '二'].join('\\n\\n') + '\\n'"))).toEqual([write("一\n\n二\n")]);
    expect(programFileCalls(content('["一",'))).toEqual([write("一")]);
  });

  it.each([
    ['"第一行\\n第二', "第一行\n第二"],
    ["`第一行\n第二行\\`引", "第一行\n第二行`引"],
    ['"第一段\\n" + "第二', "第一段\n第二"],
    ["String.raw`C:\\new\\`x", "C:\\new\\`x"],
    ["`变量 \\${x} 完", "变量 ${x} 完"],
    ['"https://x // 不是注释 /* 也不是', "https://x // 不是注释 /* 也不是"],
    ['"tools.write({ file_path: \\"正文/b.md\\"', 'tools.write({ file_path: "正文/b.md"'],
    // Characters that are not finished yet wait for the rest.
    ['"雨\\', "雨"],
    ['"雨\\u4e', "雨"],
    ['"雨\\uD83D', "雨"],
    ["`价格 $", "价格 "]
  ])("shows the literal text streamed so far: %s", (expression, text) => {
    expect(programFileCalls(content(expression))).toEqual([write(text)]);
  });

  it.each([
    ["`# 第一章\n${body}\n尾声`", "# 第一章\n"],
    ['["一", chapter, "三"]', "一"],
    ['"开头" + body + "结尾"', "开头"],
    ['["一", "二"].map((line) => line)', "一\n二"]
  ])("stops at the first part it cannot read: %s", (expression, text) => {
    expect(programFileCalls(content(`${expression} });`))).toEqual([write(text)]);
  });

  it("names the target without text when the content is not a literal", () => {
    expect(programFileCalls(content("body })"))).toEqual([target()]);
    expect(programFileCalls(content("dedent`雨夜` })"))).toEqual([target()]);
  });

  it("waits until the path is known for certain", () => {
    for (const path of ['"正文/第001', '"正文/"', 'dir + "/a.md", content: "雨夜', '`正文/第${n}章.md`, content: "雨夜']) {
      const [call] = programFileCalls(`await tools.write({ file_path: ${path}`);
      expect(call?.args.file_path, path).toBeUndefined();
    }
    expect(programFileCalls('await tools.write({ file_path: "正文/" + "a.md", content: "雨')).toEqual([write("雨")]);
    expect(programFileCalls('await tools["write"]({ content: "雨夜", "file_path": "正文/a.md" }')).toEqual([write("雨夜")]);
  });

  it("uses constants the program declared, and no other variable", () => {
    expect(programFileCalls('const file_path = "正文/a.md";\nconst content = ["# 一", "雨夜"].join("\\n");\nawait tools.write({ file_path, content })')).toEqual([write("# 一\n雨夜")]);
    expect(programFileCalls(`let body = "旧"; body += "新"; ${content("body })")}`)).toEqual([target()]);
    expect(programFileCalls(`const body = "旧".repeat(3); ${content("body })")}`)).toEqual([target()]);
  });

  it("keeps a constant to its own block", () => {
    const block = (path: string, text: string): string => `{ const file_path = "${path}"; const content = ${text}; await tools.write({ file_path, content }); }`;
    expect(programFileCalls(`${block("正文/a.md", '"甲"')} ${block("正文/b.md", '["乙"].map((s) => s).join("")')}`)).toEqual([write("甲"), target("正文/b.md")]);
    expect(programFileCalls(`const content = "外"; try { const content = "内"; } finally {} await tools.write({ file_path: "正文/a.md", content });`)).toEqual([write("外")]);
  });

  it("fills a known constant into a template", () => {
    expect(programFileCalls('const book = "书名";\nawait tools.write({ file_path: `${book}/正文/a.md`, content: `# ${ book }\n雨')).toEqual([write("# 书名\n雨", "书名/正文/a.md")]);
  });

  it("reads on after a value it cannot read", () => {
    const second = 'await tools.write({ file_path: "正文/b.md", content: "乙" });';
    for (const between of ["const t = [1, 2].map((x) => x + 1);", 'if (!ok) throw new Error("no");', "const u = String.raw`C:\\Users\\me`;"]) {
      expect(programFileCalls(`${content('["甲", `共 ${n} 字`, "丙"].join("\\n") },\n);')} ${between} ${second}`), between).toEqual([write("甲\n共 "), write("乙", "正文/b.md")]);
    }
    expect(programFileCalls('const content = "错"; await tools.write({ content: ["甲", intro, content].join("\\n"), file_path: "正文/a.md" });')).toEqual([write("甲")]);
    expect(programFileCalls("await tools.write({ file_path: String.raw`C:\\Users\\x\\正文\\a.md`, content: \"甲\" })")).toEqual([write("甲", "C:\\Users\\x\\正文\\a.md")]);
  });

  it("reads programs without semicolons", () => {
    const first = 'await tools.write({ file_path: "正文/a.md", content: "甲" })';
    for (const before of ["const t = [1, 2].map((x) => x)", 'if (!ok) throw new Error("no")', "if (a)\n  b()\nelse\n  c()", "const n = a ?? b"]) {
      expect(programFileCalls(`${before}\n${first}`), before).toEqual([write("甲")]);
    }
  });

  it("reads edits with their options, holding back an unfinished old string", () => {
    expect(programFileCalls('await tools.edit({ file_path: "正文/a.md", old_string: "旧')).toEqual([{ name: "edit", args: { file_path: "正文/a.md" } }]);
    expect(programFileCalls('await tools.edit({ file_path: "正文/a.md", old_string: "旧句", new_string: "新句", replace_all: true })')).toEqual([
      { name: "edit", args: { file_path: "正文/a.md", old_string: "旧句", new_string: "新句", replace_all: true } }
    ]);
  });

  it("returns every write in source order", () => {
    const first = 'tools.write({ file_path: "正文/a.md", content: "甲" })';
    const second = 'tools.write({ file_path: "正文/b.md", content: "乙';
    const both = [write("甲"), write("乙", "正文/b.md")];
    expect(programFileCalls(`await ${first};\ninspect(await ${second}`)).toEqual(both);
    expect(programFileCalls(`await Promise.all([\n  ${first},\n  ${second}`)).toEqual(both);
    expect(programFileCalls(`try {\n  const r = await ${first}\n  await ${second}`)).toEqual(both);
    expect(programFileCalls(`if (/[/"]\\/x/.test(name)) { stop(); }\ntools.write(args);\nawait ${first}`)).toEqual([write("甲")]);
  });

  it.each([
    ["comment", '// await tools.write({ file_path: "正文/a.md", content: "假" })'],
    ["string", `const s = 'await tools.write({ file_path: "正文/a.md", content: "假" })';`],
    ["condition", `if (missing) await ${'tools.write({ file_path: "正文/a.md", content: "假" })'}`],
    ["condition on its own line", `if (missing)\n  ${content('"假" });')}`],
    ["condition with a call", `if ((await tools.glob({ pattern: "正文/a.md" })).length > 0) ${content('"假" });')}`],
    ["condition with a callback", `if (names.some((n) => { return n; })) ${content('"假" });')}`],
    ["branch", `const r = has ? await read({ a: 1 }) : ${content('"假" });')}`],
    ["branch across lines", `const r = has\n  ? 1\n  : ${content('"假" });')}`],
    ["short circuit", `has || ${content('"假" });')}`],
    ["loop", `for (const c of chapters) {\n  ${content('"模板')}`],
    ["function", `const save = async () => {\n  ${content('"未调用')}`],
    ["callback", `await Promise.all(names.map((n) => ${'tools.write({ file_path: "正文/a.md", content: "假" })'}))`],
    ["own tools", `const tools = { write() {} };\n${content('"假')}`],
    ["other object", `${content('"假').replace("tools", "x.tools")}`],
    ["other tool", 'await tools.apply_patch({ input: "*** Begin Patch'],
    ["other tool argument", 'await tools.bash({ command: "tools.write({ file_path: 1 })'],
  ])("ignores a call that may not run: %s", (_name, program) => {
    expect(programFileCalls(program)).toEqual([]);
  });

  it("only ever extends the text while a program streams, whatever the cut", () => {
    const lines = ["# 第一章 “雨夜”", "", "他说：\"走 😀\\吧\"。", "价格 ${x} `引` // 注", "尾声"];
    const programs = [
      `const title = "一"; // 说明\n${content(`[\n${lines.map((line) => JSON.stringify(line)).join(",\n")},\n].join("\\n") });\ninspect("ok")`)}`,
      content(`${JSON.stringify(lines.join("\n")).replace(/[\u0080-\uFFFF]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)} });`),
      content(`\`${lines.join("\n").replace(/[\\`$]/gu, "\\$&")}\` });`)
    ];
    for (const program of programs) {
      let previous = "";
      for (let cut = 0; cut <= program.length; cut += 1) {
        const calls = programFileCalls(program.slice(0, cut));
        expect(calls.length).toBeLessThanOrEqual(1);
        const text = (calls[0]?.args.content ?? previous) as string;
        expect(text.startsWith(previous), program.slice(0, cut)).toBe(true);
        previous = text;
      }
      expect(previous).toBe(lines.join("\n"));
    }
  });
});
