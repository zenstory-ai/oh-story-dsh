// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAST_OPENED_KEY, rememberLastOpened, sessionLastOpened, type OpenedWork } from "../src/client/last-opened.js";
import { openPage, pageWorld, type PageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({ DisclosureRow: () => null }));

const cwd = "/books/demo";
const first = "正文/第001章.md";
const second = "正文/第002章.md";
const script = "剧集/EP002/剧本.md";
const brief = "game-adaptations/rain/PRODUCT_BRIEF.md";
const files = { [first]: "# 第一章\n", [second]: "# 第二章\n", "剧集/EP001/剧本.md": "# 第一集\n", [script]: "# 第二集\n", [brief]: "# 雨夜书店\n" };
const games = [{ id: "sun", root: "game-adaptations/sun", title: "晴天", previewReady: false }, { id: "rain", root: "game-adaptations/rain", title: "雨夜书店", previewReady: false }];

const realFetch = globalThis.fetch;
let page: WorkbenchPage | undefined;
/** A page load: what is on screen comes from the browser's storage alone. */
const load = async (over: Partial<PageWorld> = {}, session?: Record<string, unknown>): Promise<WorkbenchPage> => {
  await page?.close();
  page = await openPage(pageWorld({ files, games, ...over }), (ms) => vi.advanceTimersByTimeAsync(ms), session);
  await page.settle();
  await page.settle();
  return page;
};
const before = (session: string, work: OpenedWork): void => { rememberLastOpened(localStorage, session, cwd, work); };
const shown = () => ({ workbench: page!.memory().workbench, selected: page!.memory().selected });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.showPopover = () => undefined;
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(async () => {
  await page?.close();
  page = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  globalThis.fetch = realFetch;
});

describe("after a reload", () => {
  it("opens the document that was open", async () => {
    await load();
    expect(shown().selected).toBe(first);
    await page!.openFile(second);
    await load();
    expect(shown()).toEqual({ workbench: "story", selected: second });
  });

  it("opens the drama episode's document and the game that this Session had, whatever others opened since", async () => {
    before("s1", { workbench: "drama", path: script, project: "剧集/EP002" });
    before("other", { workbench: "story", path: second });
    await load();
    expect(shown()).toEqual({ workbench: "drama", selected: script });
    expect(page!.memory()).toMatchObject({ dramaPane: "documents", dramaEpisode: "剧集/EP002" });

    before("s1", { workbench: "game", project: "rain" });
    await load();
    expect(page!.memory()).toMatchObject({ workbench: "game", gameTab: "preview", gameProjectId: "rain" });
  });

  it("starts a new Session on what its folder showed last", async () => {
    before("other", { workbench: "story", path: second });
    await load();
    expect(shown()).toEqual({ workbench: "story", selected: second });
  });

  it("never brings back a document that is gone", async () => {
    before("s1", { workbench: "story", path: "正文/第009章.md" });
    await load();
    expect(shown()).toEqual({ workbench: "story", selected: first });
    expect(page!.visibleText()).not.toContain("第009章");
  });

  it("does not open a workbench whose work is gone", async () => {
    before("s1", { workbench: "video", project: "recap" });
    await load();
    expect(shown().workbench).toBe("story");
  });

  it("stays where the creator went after the Agent's last request to open something", async () => {
    const intents = [{ seq: 4, intent: { action: "open_section", episode: "剧集/EP001", section: "shots" } }];
    await load();
    await page!.project({ ohStoryProduction: intents });
    expect(shown().workbench).toBe("drama");
    await page!.click(".oh-workbench-switcher-trigger");
    await page!.click('[role="menuitemradio"], [role="option"]', "小说");
    await page!.settle();
    await page!.openFile(second);
    await load();
    await page!.project({ ohStoryProduction: intents });
    expect(shown()).toEqual({ workbench: "story", selected: second });
    await page!.project({ ohStoryProduction: [...intents, { ...intents[0]!, seq: 9 }] });
    expect(shown().workbench).toBe("drama");
  });
});

describe("the record of what was open", () => {
  it("keeps the latest 100 and forgets the oldest", () => {
    for (let index = 0; index < 150; index += 1) before(`s${String(index)}`, { workbench: "story", path: first });
    expect(JSON.parse(localStorage.getItem(LAST_OPENED_KEY)!)).toHaveLength(100);
    expect(sessionLastOpened(localStorage, "s149")).toMatchObject({ workbench: "story", path: first });
    expect(sessionLastOpened(localStorage, "s10")).toBeUndefined();
  });

  it.each(["{", "null", '[["session:s1",{"workbench":"radio"}],7,["session:s1"]]'])("starts over from a damaged one: %s", async (damaged) => {
    localStorage.setItem(LAST_OPENED_KEY, damaged);
    expect(sessionLastOpened(localStorage, "s1")).toBeUndefined();
    await load();
    await page!.openFile(second);
    expect(sessionLastOpened(localStorage, "s1")).toMatchObject({ path: second });
  });
});

describe("a blank Session in a folder with work", () => {
  const focus = vi.fn();
  const conversation = { input: { requestDraftInitialization: () => "applied", for: () => ({ focus }) } };
  beforeEach(() => { focus.mockClear(); });
  const chatShown = () => {
    const { storyChatOpen, dramaChatOpen, gameChatOpen, videoChatOpen, storyPane, dramaCompactPane, gamePane, videoPane } = page!.memory();
    return { open: [storyChatOpen, dramaChatOpen, gameChatOpen, videoChatOpen], narrow: [storyPane, dramaCompactPane, gamePane, videoPane] };
  };

  it("shows the Composer in every workbench at every width, with the cursor in it", async () => {
    await load({ conversation }, { blank: true });
    expect(chatShown()).toEqual({ open: [true, true, true, true], narrow: ["chat", "chat", "chat", "chat"] });
    expect(focus).toHaveBeenCalledOnce();
  });

  it("leaves Chat away once the creator puts it away", async () => {
    before("s1", { workbench: "drama", path: script });
    await load({ conversation }, { blank: true });
    await page!.click(".oh-drama-chat-toggle");
    await page!.remount();
    await page!.settle();
    expect(page!.memory()).toMatchObject({ dramaChatOpen: false, dramaCompactPane: "studio" });
    expect(focus).toHaveBeenCalledOnce();
  });

  it("changes nothing in a Session that has messages", async () => {
    await load({ conversation });
    expect(chatShown()).toMatchObject({ open: [true, false, expect.anything(), false], narrow: ["studio", "studio", "studio", "studio"] });
    expect(focus).not.toHaveBeenCalled();
  });
});
