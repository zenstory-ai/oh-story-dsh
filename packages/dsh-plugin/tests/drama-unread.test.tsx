// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { creativeWorkbenchKey } from "../src/client/workbench-presence.js";
import { DRAMA_ADAPTERS } from "../src/drama-adapters.js";
import { openPage, pageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const EPISODE = "剧集/EP001";
const screenplay = "## EP001-SC001 雨夜\n江辰停步。";
const settings = "## 人物 · 江辰\n- ID：VISUAL-CHAR-JIANGCHEN\n- 外观特征：旧疤";
const storyboard = "## SHOT-EP001-001 · 门外停步\n- 时长：4s\n- 图片提示词项：IMG-CHAR-JIANGCHEN\n\n### 冻结关键帧提示词\n> 雨夜";
const imagePrompts = "## IMG-CHAR-JIANGCHEN · 江辰\n- 视觉设定：VISUAL-CHAR-JIANGCHEN\n### 可复制提示词\n> 旧疤";
const videoPrompts = "## MOTION-EP001-001 · 停步\n- 分镜：SHOT-EP001-001\n### 可复制提示词\n> 收手";
const preflight = {
  writable: true,
  settings: Object.fromEntries(DRAMA_ADAPTERS.flatMap((adapter) => [...adapter.requiredEnv, ...adapter.optionalEnv]).map((name) => [name, { configured: false, secret: name.endsWith("_API_KEY") }])),
  python: { ok: true, version: "3.12", minimum: "3.10" }, adapterConfig: { path: "/x.json", generated: true, ok: true },
  adapters: ["image", "video", "music"].map((modality) => ({ name: modality, label: modality, modality, configured: true, requiredEnv: [], missing: [], hostOnly: [] }))
};

const realFetch = globalThis.fetch;
let page: WorkbenchPage;
let sent: string[];
async function open(files: Readonly<Record<string, string>>, media: readonly string[] = []): Promise<void> {
  sent = [];
  page = await openPage(pageWorld({ files: Object.fromEntries([...Object.entries(files).map(([name, text]) => [`${EPISODE}/${name}.md`, text]), ...media.map((path) => [`${EPISODE}/制作成果/${path}`, "media"])]), sent, dramaPreflight: preflight }), (ms) => vi.advanceTimersByTimeAsync(ms));
  await page.settle();
  await page.settle();
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.showPopover = () => undefined;
  localStorage.clear();
  localStorage.setItem(creativeWorkbenchKey("/books/demo"), "drama");
  vi.useFakeTimers();
});
afterEach(async () => {
  await page.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  globalThis.fetch = realFetch;
});

const production = (): HTMLElement => page.find(".oh-story-production");
const tab = (label: string): Promise<void> => page.click('.oh-story-production-tabs [role="tab"]', label);
const stage = (id: string): string => page.find(`[data-stage="${id}"] .oh-drama-stage-fact`).textContent;
/** A document of the episode appears on disk and DSH comes back to the front. */
const arrive = async (name: string, text: string): Promise<void> => {
  page.world.files[`${EPISODE}/${name}.md`] = text;
  await act(async () => { globalThis.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(0); });
};
/** The new listing, then the document: each request starts once the page has drawn the answer before. */
const read = async (): Promise<void> => { for (let step = 0; step < 4; step += 1) await page.settle(30); };
/** What the page said at each step of the reads. */
const watch = async (): Promise<string[]> => {
  const seen: string[] = [];
  for (let step = 0; step < 16; step += 1) {
    await page.settle(5);
    seen.push(production().textContent);
  }
  return seen;
};
/** Half a key in 制作详情. */
const typeKey = async (): Promise<HTMLInputElement> => {
  await page.click(".oh-story-status-pill", "制作详情");
  await page.settle();
  await page.click('[aria-label^="编辑 "]');
  const box = page.find("[data-media-service] input") as HTMLInputElement;
  await act(async () => {
    box.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "sk-typed");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return box;
};
const ABSENT = /未开始|待写|本集还没有|还没有可展示|还没有(?:关键帧|视频)?提示词|去写图片提示词|未解析|不存在|：还没有画面|去分镜生成|0 个镜头/u;

describe("an episode document that the Agent adds while the production view is open", () => {
  it("leaves the view, its open panel and a half-typed key in place", async () => {
    await open({ 分镜: storyboard });
    const view = production();
    const box = await typeKey();
    const write = { path: `${EPISODE}/图片提示词.md`, content: imagePrompts };
    await page.stream(write);
    await page.finish(write, true);
    await page.settle();
    expect(page.memory().buffers[write.path]).toMatchObject({ source: "disk", content: imagePrompts });
    expect(production()).toBe(view);
    expect(box.isConnected).toBe(true);
    expect(box.value).toBe("sk-typed");
    expect(document.activeElement).toBe(box);
    expect(stage("settings")).toContain("1 项");
  });

  it("does not leave 制作详情 for 文稿 while a key is typed and not saved, and says so", async () => {
    await open({ 分镜: storyboard });
    const box = await typeKey();
    await page.click('.oh-workbench-toolbar [role="tab"]', "文稿");
    expect(box.isConnected).toBe(true);
    expect(document.activeElement).toBe(box);
    expect(page.find('.oh-media-editor [role="alert"]').textContent).toContain("刚填的内容还没保存");
    await page.click(".oh-media-editor button", "取消");
    await page.click('.oh-workbench-toolbar [role="tab"]', "文稿");
    expect(box.isConnected).toBe(false);
    expect(page.memory().dramaPane).toBe("documents");
  });

  it("stays open under the button in DSH's header too, and brings the reason into view", async () => {
    await open({ 分镜: storyboard });
    const header = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => { header.render(page.headerButton()); await vi.advanceTimersByTimeAsync(0); });
    const box = await typeKey();
    // A narrow workbench that shows the conversation leads back to the form.
    await page.click(".oh-game-mobile-switcher button", "对话");
    expect(page.memory().dramaCompactPane).toBe("chat");
    const seen: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { seen.push(this); };
    await page.click(".oh-workbench-header-toggle");
    expect(box.isConnected).toBe(true);
    expect(page.memory().dramaCompactPane).toBe("studio");
    expect(seen).toContain(page.find('.oh-media-editor [role="alert"]'));
    await page.click(".oh-media-editor button", "取消");
    await page.click(".oh-workbench-header-toggle");
    expect(page.find(".oh-workbench-header-toggle").getAttribute("aria-expanded")).toBe("false");
    await act(async () => { header.unmount(); await vi.advanceTimersByTimeAsync(0); });
  });

  it("never looks as if it did not exist while it is being read", async () => {
    await open({ 视觉设定: settings, 分镜: storyboard });
    expect(production().textContent).toContain("图片 0/1 · 视频 0/1");
    await arrive("图片提示词", imagePrompts);
    const overview = await watch();
    expect(overview.some((text) => text.includes("正在读取…"))).toBe(true);
    expect(overview.at(-1)).toContain("图片 1/1 · 视频 0/1");
    // From the first sight of the document on, the old count is not shown again.
    const first = overview.findIndex((text) => text.includes("正在读取…"));
    expect(overview.slice(first).filter((text) => text.includes("图片 0/1"))).toEqual([]);
    expect(overview.slice(first).filter((text) => text.includes("正在整理本集概况"))).toEqual([]);
  });

  it("does not take an order away whose service is still being checked", async () => {
    await open({ 分镜: storyboard });
    await tab("分镜");
    const answer = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (String(input).includes("drama-preflight")) await new Promise((accept) => { setTimeout(accept, 500); });
      return answer(input, init);
    };
    await page.click(".oh-story-shot-card button", "生成关键帧");
    await arrive("图片提示词", imagePrompts);
    await read();
    expect(page.memory().buffers[`${EPISODE}/图片提示词.md`]?.source).toBe("disk");
    expect(sent).toEqual([]);
    await page.settle(1000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("对象：SHOT-EP001-001");
    expect(page.memory().productionJobs[EPISODE]).toHaveLength(1);
  });

  it.each([
    ["分镜", { 剧本: screenplay, 视觉设定: settings, 视频提示词: videoPrompts }, storyboard, ["概况", "分镜", "成片"]],
    ["图片提示词", { 剧本: screenplay, 视觉设定: settings, 分镜: storyboard, 视频提示词: videoPrompts }, imagePrompts, ["概况", "设定", "画布"]],
    ["视频提示词", { 剧本: screenplay, 视觉设定: settings, 图片提示词: imagePrompts, 分镜: storyboard }, videoPrompts, ["概况", "分镜", "成片"]]
  ] as const)("says that 「%s」 cannot be read, and nowhere that it is missing", async (name, files, text, sections) => {
    await open(files);
    page.world.unreadable.add(`${EPISODE}/${name}.md`);
    await arrive(name, text);
    await read();
    for (const section of sections) {
      await tab(section);
      expect(production().textContent, section).toContain("暂时读不到");
      expect(production().textContent, section).not.toMatch(ABSENT);
    }
    page.world.unreadable.clear();
    await page.click(".oh-story-production-notice button", "重新读取文稿");
    await read();
    expect(production().textContent).not.toContain("暂时读不到");
  });

  it("does not call a shot without a picture in 成片 whose clip is on disk", async () => {
    await open({ 剧本: screenplay, 视觉设定: settings, 图片提示词: imagePrompts, 分镜: storyboard }, ["视频/MOTION-EP001-001-v1.mp4"]);
    await tab("成片");
    await arrive("视频提示词", videoPrompts);
    const seen = await watch();
    const first = seen.findIndex((text) => text.includes("正在读取…"));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(seen.slice(first).filter((text) => ABSENT.test(text) || text.includes("还没有画面"))).toEqual([]);
    expect(seen.at(-1)).toContain("视频 V1");
  });

  it("counts no shots beside a finished cut while 「分镜」 cannot be read", async () => {
    await open({ 剧本: screenplay, 视觉设定: settings, 图片提示词: imagePrompts, 视频提示词: videoPrompts }, ["成片/成片.mp4"]);
    await tab("成片");
    page.world.unreadable.add(`${EPISODE}/分镜.md`);
    await arrive("分镜", storyboard);
    await read();
    expect(page.find(".oh-story-sequence-summary").textContent).toBe("暂时读不到合成成片");
    page.world.unreadable.clear();
    await page.click(".oh-story-production-notice button", "重新读取文稿");
    await read();
    expect(page.find(".oh-story-sequence-summary strong").textContent).toBe("1 个镜头");
  });

  it("orders nothing that would be read from it, and says why", async () => {
    await open({ 视觉设定: settings, 分镜: storyboard });
    await tab("分镜");
    page.world.unreadable.add(`${EPISODE}/图片提示词.md`);
    await arrive("图片提示词", imagePrompts);
    await read();
    for (const label of ["批量生成关键帧", "生成关键帧"]) {
      const button = [...production().querySelectorAll("button")].find((item) => item.textContent === label)!;
      await act(async () => { button.click(); await vi.advanceTimersByTimeAsync(100); });
      expect(production().textContent).toContain("还没读到「图片提示词」，所以这次没有提交。读到后请再点一次。");
      await page.click('[aria-label="关闭提示"]');
    }
    expect(sent).toEqual([]);
    expect(page.memory().productionJobs).toEqual({});
  });
});
