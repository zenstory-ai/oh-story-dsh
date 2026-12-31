// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { creativeWorkbenchKey } from "../src/client/workbench-presence.js";
import { openPage, pageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const episode = "剧集/EP001";
const realFetch = globalThis.fetch;
let page: WorkbenchPage;
let sent: string[];
let chat: HTMLElement;
const focus = vi.fn();
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.showPopover = () => undefined;
  localStorage.clear();
  localStorage.setItem(creativeWorkbenchKey("/books/demo"), "drama");
  vi.useFakeTimers();
  sent = [];
  focus.mockClear();
  const conversation = { send: (prompt: string) => { sent.push(prompt); return Promise.resolve(); }, input: { for: () => ({ focus }) } };
  page = await openPage(pageWorld({ files: { [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 门外停步\n- 时长：4s\n\n### 冻结关键帧提示词\n> 雨夜" }, conversation }), (ms) => vi.advanceTimersByTimeAsync(ms));
  await page.settle();
  await page.settle();
  chat = page.surface()!.closest<HTMLElement>("[data-oh-story-open]")!;
  // The creator reads further up in a long conversation.
  Object.defineProperties(chat, { scrollHeight: { configurable: true, value: 4000 }, clientHeight: { configurable: true, value: 600 } });
  chat.scrollTop = 100;
  await page.click('[role="tab"]', "分镜");
  await page.click(".oh-story-card-actions button", "生成关键帧");
  await page.settle(1200);
});
afterEach(async () => {
  await page.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  globalThis.fetch = realFetch;
});

const jobId = (): string => /任务 ID：(\S+)/u.exec(sent[0]!)![1]!;
const shown = () => ({ seq: 1, intent: { action: "preparation_ended", jobId: jobId(), outcome: "shown" } });
const jobs = () => page.memory().productionJobs[episode];

describe("an order and the reply it waits for", () => {
  it("takes Chat to the message that was sent, and again from 去对话回复", async () => {
    expect(sent).toHaveLength(1);
    expect(chat.scrollTop).toBeGreaterThan(3000);
    await page.project({ ohStoryProduction: [shown()] });
    expect(jobs()).toMatchObject([{ status: "awaiting_confirmation" }]);
    chat.scrollTop = 100;
    await page.click(".oh-story-task-board button", "去对话回复");
    await page.settle(100);
    expect(chat.scrollTop).toBeGreaterThan(3000);
    expect(focus).toHaveBeenCalledOnce();
    expect(sent).toHaveLength(1);
  });

  it("no longer waits once the Agent reports that the creator called it off", async () => {
    await page.project({ ohStoryProduction: [shown()] });
    expect(page.visibleText()).toContain("等你回复");
    await page.project({ ohStoryProduction: [shown(), { seq: 2, intent: { action: "cancel_job", episode, jobId: jobId() } }] });
    expect(jobs()).toMatchObject([{ status: "canceled" }]);
    expect(page.visibleText()).not.toContain("等你回复");
    expect(page.surface()!.querySelector(".oh-story-tasks-badge")).toBeNull();
  });
});
