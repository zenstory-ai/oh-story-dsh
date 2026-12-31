// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openPage, pageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const first = "正文/第001章.md";
const second = "正文/第002章.md";
const text = "# 第一章\n\n雨下了一夜。\n";
const edited = "# 第一章\n\n雨停了。\n";

const realFetch = globalThis.fetch;
let page: WorkbenchPage;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.showPopover = () => undefined;
  localStorage.clear();
  vi.useFakeTimers();
  page = await openPage(pageWorld({ files: { [first]: text, [second]: "# 第二章\n" } }), (ms) => vi.advanceTimersByTimeAsync(ms));
  await page.settle();
  await page.openFile(first);
  await page.click(".oh-story-editor-tabs button", "编辑");
  await page.write(edited);
});
afterEach(async () => {
  await page.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  globalThis.fetch = realFetch;
});
const press = async (label: string): Promise<void> => { await page.click(".oh-story-editor button", label); await page.settle(); };
const refresh = async (): Promise<void> => { await page.click('button[aria-label="刷新项目文件"]'); await page.settle(); };
const alert = () => page.surface()!.querySelector('.oh-story-error[role="alert"]')?.textContent;
const draft = () => page.memory().buffers[first];

describe("a save that fails", () => {
  it.each([
    ["DSH is not running", "offline", /连不上 DSH，请确认它还在运行，再按一次保存。$/u],
    ["DSH could not write", { status: 500, body: { code: "oh-story/filesystem-failed", message: "DSH 文件系统操作失败。" } }, /再按一次保存。$/u],
    ["the Session may not write", { status: 403, body: { code: "oh-story/sandbox-denied", message: "这个会话的权限模式不允许写入这个文件。" } }, /还在。这个会话的权限模式不允许写入这个文件。$/u],
    // A reload would drop the text, so copying it comes first.
    ["another program answered", { status: 403, body: "sign in" }, /先复制你的改动，再刷新页面。$/u]
  ] as const)("says in plain sight what helps when %s", async (_case, refuses, message) => {
    page.world.refuses = refuses;
    await press("保存");
    expect(alert()).toMatch(message);
    expect(alert()).toMatch(/^没保存成功，你的改动还在。/u);
    expect(alert()).not.toMatch(/oh-story|HTTP|fetch/u);
    expect(draft()).toMatchObject({ content: edited, source: "human", saving: false });
    page.world.refuses = undefined;
    await press("保存");
    expect(page.world.files[first]).toBe(edited);
    expect(alert()).toBeUndefined();
  });
});

it("saves over the same text written again without asking which version to keep", async () => {
  page.world.stamps[first] = "again";
  await press("保存");
  expect(page.world.files[first]).toBe(edited);
  expect(draft()).toMatchObject({ content: edited, source: "disk" });
});

it("takes a draft that did reach the disk as saved when the answer of its save was lost", async () => {
  const answer = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const response = await answer(input, init);
    if (init?.method !== "POST") return response;
    globalThis.fetch = answer;
    throw new TypeError("Failed to fetch");
  };
  await press("保存");
  expect(alert()).toContain("再按一次保存");
  expect(page.world.files[first]).toBe(edited);
  await press("保存");
  expect(page.visibleText()).not.toContain("用哪一版");
  expect(draft()).toMatchObject({ content: edited, saved: edited, source: "disk", version: String(edited.length) });
});

it("leads to the question which version to keep each time 保存 is pressed before it is answered", async () => {
  page.world.files[first] = "# 别人写的\n";
  await press("保存");
  const editor = page.find(".oh-story-editor textarea");
  for (let round = 0; round < 2; round += 1) {
    editor.focus();
    await press("保存");
    expect(document.activeElement?.textContent).toMatch(/用哪一版？$/u);
    expect(draft()).toMatchObject({ content: edited, conflict: { theirs: "# 别人写的\n" } });
  }
  expect(page.world.files[first]).toBe("# 别人写的\n");
});

describe("a document removed under an unsaved draft", () => {
  it("offers at the first save to write the draft back to its place", async () => {
    delete page.world.files[first];
    await press("保存");
    expect(page.visibleText()).toContain("文件已从工作区移除，本地草稿仍保留");
    expect(page.find("textarea.oh-story-missing-draft")).toMatchObject({ value: edited });
    await press("重新创建");
    expect(page.world.files[first]).toBe(edited);
    expect(draft()).toMatchObject({ content: edited, source: "disk", version: String(edited.length) });
    expect(page.memory().selected).toBe(first);
  });

  it("asks which version to keep when another file took the place meanwhile", async () => {
    delete page.world.files[first];
    await refresh();
    page.world.files[first] = "# 别人写的\n";
    await press("重新创建");
    expect(page.world.files[first]).toBe("# 别人写的\n");
    expect(page.visibleText()).toContain("用哪一版？");
    expect(draft()).toMatchObject({ content: edited, missing: false, conflict: { theirs: "# 别人写的\n" } });
  });

  it("keeps the draft and says why when it cannot be written back", async () => {
    delete page.world.files[first];
    await refresh();
    page.world.refuses = "offline";
    await press("重新创建");
    expect(alert()).toContain("连不上 DSH");
    expect(draft()).toMatchObject({ content: edited, missing: true, saving: false });
  });

  it("just becomes savable again when the same file comes back", async () => {
    delete page.world.files[first];
    await refresh();
    expect(draft()?.missing).toBe(true);
    page.world.files[first] = text;
    page.world.stamps[first] = "again";
    await refresh();
    expect(draft()).toMatchObject({ content: edited, missing: false });
    expect(draft()?.conflict).toBeUndefined();
    await press("保存");
    expect(page.world.files[first]).toBe(edited);
  });

  it("loses its 已删除 mark once it is listed again, also while another document is open", async () => {
    await page.openFile(second);
    delete page.world.files[first];
    await refresh();
    expect(draft()?.missing).toBe(true);
    page.world.files[first] = text;
    await refresh();
    expect(page.memory().selected).toBe(second);
    expect(draft()).toMatchObject({ content: edited, missing: false });
  });
});
