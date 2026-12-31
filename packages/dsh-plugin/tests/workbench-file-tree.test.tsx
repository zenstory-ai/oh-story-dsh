// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createFileSearch, SEARCH_RESULT_LIMIT } from "../src/client/file-search.js";
import type { WorkspaceFile } from "../src/client/use-workspace.js";
import { useFileGroups, WorkbenchFileTree } from "../src/client/workbench-file-tree.js";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom implements neither.
  Element.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.showPopover = () => undefined;
});

const roots: Root[] = [];
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = "";
});

const NONE: ReadonlySet<string> = new Set();
const file = (path: string): WorkspaceFile => ({ path, bytes: 1, version: "1", kind: "text" });
const chapters = Array.from({ length: 200 }, (_, index) => file(`正文/第${String(index + 1).padStart(3, "0")}章_雨.md`));
const onSelect = vi.fn();

type Props = Partial<Parameters<typeof WorkbenchFileTree>[0]>;
function tree(files: readonly WorkspaceFile[], props: Props = {}): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const navRef = createRef<HTMLElement>();
  function Tree() {
    const fileGroups = useFileGroups({ files, workbench: "story", activityPath: props.activityPath, missingPaths: props.missingPaths ?? NONE });
    return <WorkbenchFileTree
      fileGroups={fileGroups} navRef={navRef} workbench="story" hidden={false} collapsed={false} expanded={{}} onExpanded={vi.fn()}
      selected={undefined} activityPath={undefined} dirtyPaths={NONE} missingPaths={NONE} onSelect={onSelect}
      sessionId="s1" useContextMenu={undefined} onMenu={vi.fn()} {...props}
    />;
  }
  const root = createRoot(host);
  roots.push(root);
  act(() => { root.render(<Tree />); });
  return host;
}
const press = (key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => { document.activeElement!.dispatchEvent(event); });
  return event;
};
const focused = (): string => document.activeElement?.querySelector("span")?.previousSibling?.textContent ?? document.activeElement?.querySelector("span")?.textContent ?? "";
const type = (value: string): void => {
  const field = document.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const openSearch = (host: HTMLElement): void => { act(() => { host.querySelector<HTMLButtonElement>('[aria-label="按文件名查找"]')!.click(); }); };

describe("project tree keys", () => {
  const files = ["正文/第1章.md", "正文/第2章.md", "大纲/总纲.md", "设定/角色/江晨.md"].map(file);

  it("moves one visible row at a time and stops at both ends", () => {
    const host = tree(files, { expanded: { 正文: true } });
    host.querySelector("summary")!.focus();
    const walk = (key: string, times: number): string[] => Array.from({ length: times }, () => { press(key); return focused(); });
    expect(walk("ArrowDown", 5)).toEqual(["设定", "正文", "第1章", "第2章", "第2章"]);
    expect(walk("ArrowUp", 1)).toEqual(["第1章"]);
    expect(walk("Home", 1)).toEqual(["大纲"]);
    expect(walk("ArrowUp", 1)).toEqual(["大纲"]);
    expect(walk("End", 1)).toEqual(["第2章"]);
  });

  it("skips rows whose folder is shut and leaves modified keys alone", () => {
    const host = tree(files, { expanded: { 大纲: true } });
    const group = host.querySelector("details")!;
    group.removeAttribute("open");
    group.querySelector("summary")!.focus();
    expect(press("ArrowDown", { shiftKey: true }).defaultPrevented).toBe(false);
    expect(focused()).toBe("大纲");
    press("ArrowDown");
    expect(focused()).toBe("设定");
  });
});

describe("project tree rows", () => {
  it("keeps 大纲, 设定 and 追踪 in reach above the chapters, and names a short story by its title", () => {
    const names = (host: HTMLElement): (string | null | undefined)[] => [...host.querySelectorAll("nav > details > summary")].map((row) => row.firstChild?.textContent);
    expect(names(tree([...chapters, ...["追踪/伏笔.md", "设定/人物.md", "拆文库/样书/报告.md", "大纲/大纲.md", "青云志/正文/第1章.md"].map(file)])))
      .toEqual(["大纲", "设定", "追踪", "正文", "青云志", "拆文库"]);
    for (const volumes of [["第一卷", "第二卷", "第三卷", "第十卷"], ["第1卷", "第2卷", "第10卷"]]) {
      expect(names(tree([...volumes].sort().map((volume) => file(`${volume}/正文/第一章.md`))))).toEqual(volumes);
    }
    const files = ["正文.md", "设定.md", "外婆/正文.md"].map(file);
    expect(names(tree(files))).toEqual(["短篇", "外婆"]);
    const named = tree(files, { shortStoryTitle: "雨夜来信" });
    expect(names(named)).toEqual(["雨夜来信", "外婆"]);
    openSearch(named);
    type("设定");
    expect(names(named)).toContain("雨夜来信");
  });

  it("is named by its title and state, never by its path", () => {
    const paths = ["正文/第1章_雨夜.md", "正文/第2章_天亮.md", "正文/第3章_旧稿.md"];
    const host = tree(paths.map(file), { expanded: { 正文: true }, activityPath: paths[1], dirtyPaths: new Set([paths[0]!]), missingPaths: new Set([paths[2]!]) });
    const rows = [...host.querySelectorAll("button[data-file-path]")];
    expect(rows.map((row) => [row.textContent, row.getAttribute("aria-label")])).toEqual([["第1章 雨夜未保存", null], ["第2章 天亮AI 正在写", null], ["第3章 旧稿已删除", null]]);
  });

  it("offers DSH's menu on files and real folders only, and none without the service", () => {
    const opened = vi.fn();
    const offered: { readonly kind: string; readonly value: { readonly sessionId: string; readonly path: string } }[] = [];
    const getTriggerProps = (target: () => (typeof offered)[number]): object => {
      offered.push(target());
      return { tabIndex: 0, onContextMenu: opened, onKeyDown: opened };
    };
    const files = ["正文.md", "正文/第一卷/第1章.md"].map(file);
    const bindings = { getTriggerProps };
    const host = tree(files, { expanded: { 正文: true, "正文/第一卷": true, 短篇: true }, missingPaths: new Set(["正文/第9章.md"]), useContextMenu: (() => bindings) as unknown as NonNullable<Props["useContextMenu"]> });
    expect(offered.map((target) => [target.kind, target.value.path])).toEqual(expect.arrayContaining([["file", "正文.md"], ["file", "正文/第一卷/第1章.md"], ["directory", "正文"], ["directory", "正文/第一卷"]]));
    expect(offered.some((target) => target.value.path === "短篇" || target.value.path === "正文/第9章.md")).toBe(false);
    expect(offered.every((target) => target.value.sessionId === "s1")).toBe(true);
    const row = host.querySelector<HTMLElement>('[data-file-path="正文/第一卷/第1章.md"]')!;
    act(() => { row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    row.focus();
    press("F10", { shiftKey: true });
    expect(opened).toHaveBeenCalledTimes(2);
  });
});

describe("project tree search", () => {
  it("finds a chapter by number, keeps its folder open, and gives the tree and the focus back on Escape", () => {
    const host = tree(chapters);
    openSearch(host);
    expect(document.activeElement).toBe(host.querySelector('input[type="search"]'));
    type("137");
    const shown = (): (string | undefined)[] => [...host.querySelectorAll<HTMLElement>("nav:not([hidden]) button[data-file-path]")].map((row) => row.dataset.filePath);
    expect(shown()).toEqual(["正文/第137章_雨.md"]);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("1 个结果");
    press("ArrowDown");
    press("ArrowDown");
    expect(document.activeElement?.getAttribute("data-file-path")).toBe("正文/第137章_雨.md");
    press("Home");
    press("ArrowUp");
    expect(document.activeElement).toBe(host.querySelector('input[type="search"]'));
    type("没有这一章");
    expect(host.querySelector('[role="status"]')?.textContent).toBe("没有这个名字的文件。这里只找文件名，不找正文里的字。");
    expect(press("Escape").defaultPrevented).toBe(true);
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector("nav")!.hidden).toBe(false);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("按文件名查找");
  });

  it("matches the shown title, the path and a chapter number with or without its zeros", () => {
    const search = createFileSearch([["正文", [file("正文/第007章_雨夜.md"), file("正文/第17章.md")]], ["设定", [file("设定/角色/Lin.md")]]]);
    const found = (query: string): string[] => search(query).groups.flatMap(([, files]) => files.map(({ path }) => path));
    expect(found("第7章")).toEqual(["正文/第007章_雨夜.md"]);
    expect(found("第0017章")).toEqual(["正文/第17章.md"]);
    expect(found("第007章 雨")).toEqual(["正文/第007章_雨夜.md"]);
    expect(found("角色/lin")).toEqual(["设定/角色/Lin.md"]);
    expect(found("  ")).toEqual([]);
  });

  it("lists a bounded number of a 30,000-file workspace's matches, and reads the list once", () => {
    let reads = 0;
    const many = Array.from({ length: 30_000 }, (_, index) => ({ bytes: 1, version: "1", kind: "text" as const, get path() { reads += 1; return `正文/第${String(index)}章.md`; } }));
    const search = createFileSearch([["正文", many]]);
    reads = 0;
    const result = search("章");
    expect(result).toMatchObject({ count: SEARCH_RESULT_LIMIT, truncated: true });
    expect(search("29999").count).toBe(1);
    expect(reads).toBe(0);
  });
});
