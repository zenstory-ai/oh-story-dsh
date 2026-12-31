// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { creativeWorkbenchKey } from "../src/client/workbench-presence.js";
import { openPage, pageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const storyboard = "剧集/EP001/分镜.md";
const written = (prompt: string): string => `## SHOT-EP001-001 · 门外停步\n- 时长：4s\n\n### 冻结关键帧提示词\n> ${prompt}`;

const realFetch = globalThis.fetch;
let page: WorkbenchPage;
let sent: string[];
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.showPopover = () => undefined;
  localStorage.clear();
  localStorage.setItem(creativeWorkbenchKey("/books/demo"), "drama");
  vi.useFakeTimers();
  sent = [];
  page = await openPage(pageWorld({ files: { [storyboard]: written("雨夜") }, sent }), (ms) => vi.advanceTimersByTimeAsync(ms));
  await page.settle();
});
afterEach(async () => {
  await page.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  globalThis.fetch = realFetch;
});

const press = async (label: string): Promise<void> => {
  const found = [...page.surface()!.querySelectorAll("button")].find((item) => item.textContent === label);
  if (found === undefined) throw new Error(`no button ${label}`);
  await act(async () => { found.click(); await vi.advanceTimersByTimeAsync(0); });
};
/** Changes the prompt in 文稿 and goes back to the shot cards. */
const editPrompt = async (prompt: string): Promise<void> => {
  await tab("文稿");
  await page.openFile(storyboard);
  await tab("源码");
  const editor = page.surface()!.querySelector("textarea")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, written(prompt));
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(page.memory().buffers[storyboard]).toMatchObject({ source: "human", content: written(prompt) });
};
const tab = (label: string): Promise<void> => page.click('[role="tab"]', label);
const toShots = async (): Promise<void> => { await tab("制作"); await tab("分镜"); };
const question = () => page.surface()!.querySelector('[role="alertdialog"]')?.textContent;

describe("generating with a prompt that was changed but not saved", () => {
  it("saves it first, so that the Agent reads the prompt on the card", async () => {
    await editPrompt("晴天正午");
    await toShots();
    expect(page.visibleText()).toContain("晴天正午");
    await press("生成关键帧");
    expect(question()).toContain("「分镜」还有没保存的改动");
    await page.settle();
    expect(sent).toEqual([]);
    await press("保存并继续");
    await page.settle();
    expect(page.world.files[storyboard]).toBe(written("晴天正午"));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("对象：SHOT-EP001-001");
    expect(page.memory().buffers[storyboard]).toMatchObject({ source: "disk", content: written("晴天正午") });
  });

  it("orders nothing when the file was changed meanwhile, and leaves both versions for the creator to choose from", async () => {
    await editPrompt("晴天正午");
    await toShots();
    page.world.files[storyboard] = written("有人改成了大雪天");
    await press("生成关键帧");
    await press("保存并继续");
    await page.settle();
    expect(sent).toEqual([]);
    expect(page.memory().productionJobs).toEqual({});
    expect(page.world.files[storyboard]).toBe(written("有人改成了大雪天"));
    expect(page.memory().buffers[storyboard]).toMatchObject({ source: "human", content: written("晴天正午"), conflict: { theirs: written("有人改成了大雪天") } });
    expect(page.visibleText()).toContain("「分镜」没保存成功，所以这次没有提交。你的改动还在");
    await tab("文稿");
    expect(page.visibleText()).toContain("用哪一版？");
  });

  it("orders nothing when the save fails, and keeps the draft", async () => {
    await editPrompt("晴天正午");
    await toShots();
    page.world.unreadable.add(storyboard);
    await press("生成关键帧");
    await press("保存并继续");
    await page.settle();
    expect(sent).toEqual([]);
    expect(page.memory().buffers[storyboard]).toMatchObject({ source: "human", content: written("晴天正午"), saving: false });
    expect(page.visibleText()).toContain("「分镜」没保存成功");
  });

  it("keeps the question about a second shot open when the first one goes out", async () => {
    const both = (prompt: string) => `${written(prompt)}\n\n${written(prompt).replace("001 ·", "002 ·")}`;
    page.world.files[storyboard] = both("雨夜");
    await page.settle(5000);
    await tab("文稿");
    await page.openFile(storyboard);
    await tab("源码");
    await page.write(both("晴天正午"));
    await toShots();
    const shot = async (index: number): Promise<void> => {
      const found = [...page.surface()!.querySelectorAll("button")].filter((item) => item.textContent === "生成关键帧")[index]!;
      await act(async () => { found.click(); await vi.advanceTimersByTimeAsync(0); });
    };
    await shot(0);
    await press("保存并继续");
    await shot(0);
    expect(question()).toContain("还有没保存的改动");
    await page.settle();
    expect(sent).toHaveLength(1);
    expect(question()).toContain("还有没保存的改动");
    await press("保存并继续");
    await page.settle();
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain("对象：SHOT-EP001-001");
    expect(sent[1]).toContain("对象：SHOT-EP001-002");
    expect(question()).toBeUndefined();
  });

  it("waits for a save that is already under way instead of writing twice", async () => {
    await editPrompt("晴天正午");
    const write = vi.spyOn(globalThis, "fetch");
    await press("保存");
    await toShots();
    await press("生成关键帧");
    await press("保存并继续");
    await page.settle();
    expect(write.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });
});
