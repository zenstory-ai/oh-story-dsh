import assert from "node:assert/strict";
import test from "node:test";
import { pendingProblems, stylesheetProblems, uiTextProblems, unusedKeys } from "./ui-text.js";

const found = (path: string, code: string): readonly string[] => uiTextProblems(path, code).problems.map((problem) => problem.text);

test("Chinese text in the browser half is a problem, wherever it is shown from", () => {
  assert.deepEqual(found("client/x.tsx", 'const a = <button aria-label="保存">取消{n}</button>;'), ["保存", "取消"]);
  assert.deepEqual(found("client/x.ts", 'setNotice(`还差 ${n} 个`); throw new Error(failed ? "失败" : "x");'), ["还差 {} 个", "失败"]);
  // A folder's name is a label as soon as something shows it.
  assert.deepEqual(found("client/x.tsx", 'const tab = { label: "设定" }; const b = <i>正文</i>; const names = { shots: "分镜" }; const f = () => "剪辑单";'), ["设定", "正文", "分镜", "剪辑单"]);
  assert.deepEqual(uiTextProblems("client/x.ts", 'const a = 1;\nconst b = "保存";').problems, [{ line: 2, text: "保存" }]);
});

test("project names, parsing and types are not text for a person", () => {
  assert.deepEqual(found("client/x.ts", `
    const path = \`\${episode}/制作成果/成片.mp4\`;
    const files = ["剧本.md", "设定"]; const labels = { "剪辑单.md": 1 }; buffers["剧集"];
    type Group = "项目" | "短篇";
    switch (section) { case "正文": break; }
    if (value === "无" || title.startsWith("第一集") || fields.get("镜头")) firstField(fields, "来源", "场次");
    const pattern = /第.章/u; const source = new RegExp("第.集");
  `), []);
  // Only as the word looked for, not as the text searched in or shown instead.
  assert.deepEqual(found("client/x.ts", 'label(value ?? "还没有");'), ["还没有"]);
});

test("JSX does not hold text in any other language either, except names and code", () => {
  assert.deepEqual(found("client/x.tsx", 'const a = <p title="Save it">Saved <code>pnpm build</code> <kbd>Ctrl</kbd> MiniMax · v2</p>;'), ["Save it", "Saved"]);
  assert.deepEqual(found("client/x.tsx", 'const a = <p className="oh-notice" role="alert">{open ? "Close" : "×"}{"Python"}</p>;'), ["Close"]);
});

test("English written into the source is a problem in every form it is shown from", () => {
  for (const [code, ...texts] of [
    ['<p>{saved && "Saved"}</p>', "Saved"],
    ['<p title={open && "Close it"}/>', "Close it"],
    ['<p>{"Saved " + n}</p>', "Saved "],
    ['<p>{n + " files"}</p>', " files"],
    ['<p aria-label={"Saved " + n}/>', "Saved "],
    ['<p>{["Saved", x]}</p>', "Saved"],
    ['<p>{[late && "late", x].filter(Boolean).join(" · ")}</p>', "late"],
    ['<p>{`${n} ${n > 1 ? "files" : "file"}`}</p>', "files", "file"],
    ['<N action={{ label: "Retry", onAction: f }}/>', "Retry"],
    ['<N action={{ label: "retry", onAction: f }}/>', "retry"],
    ['<S options={[{ value: "a", label: "All" }]}/>', "All"],
    ['<OrderQuestion text="Really delete"/>', "Really delete"],
    ['<OrderQuestion groupLabel="order" failureLabel={"failed"}/>', "order", "failed"],
    ['<p>{open ? shown(x) : pick("Nothing yet")}</p>', "Nothing yet"]
  ] as const) assert.deepEqual(found("client/x.tsx", `const a = ${code};`), texts, code);
  // Away from JSX too, where a capital or a second word tells it from an identifier.
  for (const [code, ...texts] of [
    ['const tabs = [{ id: "a", label: "Overview" }];', "Overview"],
    ['setNotice("Saved the file"); setFullscreenNotice(ok ? "saved" : text(error)); link.notify("done", true);', "Saved the file", "saved", "done"],
    ['const STATES: Record<State, string> = { running: "Running", lost: "Lost" };', "Running", "Lost"],
    ['const label = open ? "Close" : x; function f(title = "Untitled") { return "Not saved"; }', "Close", "Untitled", "Not saved"],
    ['const label = `${n} files left`; const a = "A file";', "{} files left", "A file"],
    ['throw new UiError("Gone"); const command = { label: () => "Save" };', "Gone", "Save"]
  ] as const) for (const path of ["client/x.tsx", "client/x.ts"]) assert.deepEqual(found(path, code), texts, code);
});

test("identifiers, keys, class names, names and messages to developers are not English text", () => {
  assert.deepEqual(found("client/x.tsx", `
    import { x } from "Some Module";
    const a = <p className={["oh-a", open && "Is open"].join(" ")} role="alert" data-state={on && "on"} style={{ width: "1px" }}>{on && t("shared.save")}{x === "Saved it" ? 1 : 2}</p>;
    const b = <N action={{ label: t("shared.retry"), onAction: f }} kind={"a" + n}/>; const c = <path d={\`M \${x} \${y} C \${z}\`}/>;
    const d = <pre>{ok && "Saved file"}</pre>;
  `), []);
  assert.deepEqual(found("client/x.ts", `
    const table: Record<string, PlainKey> = { a: "shared.save" }; const row = { label: "shared.retry", tone: "ready", title };
    if (event.key === "ArrowDown" || ["Home", "End"].includes(event.key)) setState("loading"); const save = { code: "KeyS" }; const keys = ["Ctrl", "Esc"];
    throw new Error("Media setting update failed"); throw new TypeError("Not a path"); console.warn("Could not read it");
    const labels = { "Not Found": 1 }; labels["Not Found"]; const name = "MiniMax"; type A = "Not Found"; switch (a) { case "Not Found": break; }
  `), []);
  // The Host half has no dictionary; there text is an { en, zh } pair, and the type of what takes it says so.
  assert.deepEqual(found("route.ts", 'const a = { label: "Overview" };'), []);
});

test("Host text comes in both languages", () => {
  assert.deepEqual(found("route.ts", 'throw new WorkspaceHttpError(404, "not-found", { en: "Gone.", zh: `${path} 不在了${late ? "，刚删的" : ""}。` });'), []);
  assert.deepEqual(found("route.ts", 'throw new WorkspaceHttpError(404, "not-found", "文件不存在。"); const a = { zh: "只有中文" };'), ["文件不存在。", "只有中文"]);
  // The browser half has the dictionaries for that.
  assert.deepEqual(found("client/x.ts", 'const a = { en: "Gone", zh: "不在了" };'), ["Gone", "不在了"]);
  assert.deepEqual(found("native-hooks.ts", 'const a = "请先保存";'), []);
  assert.deepEqual(found("client/locales/shell.ts", 'export const zh = { "shell.a": "保存" };'), []);
});

test("a not-ui comment lets the statement or the literal after it through, and gives its reason", () => {
  assert.deepEqual(uiTextProblems("client/x.ts", '// not-ui: ids of the tree groups\nconst ORDER = ["项目", other("短篇")];\nconst a = "保存";'), {
    problems: [{ line: 3, text: "保存" }], exceptions: ["ids of the tree groups", "ids of the tree groups"]
  });
  assert.deepEqual(uiTextProblems("client/x.ts", 'const f = () => {\n  return [/* not-ui: DSH prints it */ "打开", "关闭"];\n};'), {
    problems: [{ line: 2, text: "关闭" }], exceptions: ["DSH prints it"]
  });
  assert.deepEqual(found("client/x.ts", 'const a = 1; /* not-ui: a */\nconst b = "保存";'), ["保存"]);
  // One on a function does not reach the statements inside it, and one without a reason counts for nothing.
  assert.deepEqual(found("client/x.ts", '// not-ui: helper\nfunction f() { return "保存"; }\n// not-ui:\nconst b = "取消";'), ["保存", "取消"]);
});

test("a stylesheet neither shows text nor selects by it", () => {
  assert.deepEqual(stylesheetProblems('/* [aria-label="x"] */\n.a[aria-label^="刷新"] svg { color: red; }\n.b::after { content: "未保存"; }\n[aria-pressed="true"] { content: ""; }\n[title] { top: 0; }'), [
    { line: 2, text: '[aria-label^="刷新"]' }, { line: 3, text: 'content: "未保存"' }
  ]);
  assert.deepEqual(stylesheetProblems('.a::after { content: "Unsaved"; }\n.b::after { content: attr(data-count) " files" }\n.c::before { content: \'x; not saved\'; }').map(({ text }) => text), [
    'content: "Unsaved"', 'content: attr(data-count) " files"', "content: 'x; not saved'"
  ]);
  assert.deepEqual(stylesheetProblems('.a::after { content: "→"; }\n.b { content: "\\201C"; }\n.c { content: attr(data-label) counter(step) "."; }\n.d { align-content: center; justify-content: space-between; }\n.e { content: none; font-family: "Some Font"; }'), []);
});

test("a key counts as used through its own name or, for one thing, through the counted one", () => {
  assert.deepEqual(unusedKeys(["shell.save", "shell.files", "shell.files.one", "shell.lone.one", "shell.old", "shell.table"], [
    't("shell.save"); plural("shell.files", n);', 'const LABELS = { a: "shell.table" };'
  ]), ["shell.lone.one", "shell.old"]);
});

test("the lists of unconverted files name each file once and only while it has text", () => {
  const counts = new Map([["client/a.ts", 2], ["client/b.ts", 0]]);
  assert.deepEqual(pendingProblems({ "one.json": ["client/a.ts"] }, counts), []);
  assert.deepEqual(pendingProblems({ "one.json": ["client/a.ts", "client/b.ts"], "two.json": ["client/a.ts", "client/gone.ts"] }, counts), [
    "client/a.ts is listed more than once: one.json, two.json",
    "client/b.ts has no text left to convert; remove it from one.json",
    "client/gone.ts has no text left to convert; remove it from two.json"
  ]);
});
