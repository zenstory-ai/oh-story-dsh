// @vitest-environment jsdom
import { PartialArguments } from "@deepseek-ai/dsh-util-values";
import type { DisclosureRowProps } from "@deepseek-ai/dsh-client-ui-primitives";
import type { ToolCallViewProps } from "@deepseek-ai/dsh-client-ui-tool/client";
import { act, createRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackgroundWork } from "../src/background-work.js";
import { ChatDiscussionFallback } from "../src/client/chat-discussion.js";
import { ClientRuntimeContext, createClientRuntime } from "../src/client/client-runtime.js";
import { ConflictNotice } from "../src/client/conflict-notice.js";
import { DocumentContent, documentFormat, TrackingGuard } from "../src/client/document-content.js";
import { DocumentHeader } from "../src/client/document-header.js";
import { fileActivityLabel } from "../src/client/file-activity.js";
import { groupForPath, groupLabel } from "../src/client/file-tree.js";
import { GameCanvas } from "../src/client/game-canvas.js";
import { GameDocuments, type GameDocumentEditor } from "../src/client/game-documents.js";
import { GamePreview } from "../src/client/game-preview.js";
import type { GameDocumentBuffer, GameProject } from "../src/client/game-workspace-types.js";
import { HeroWelcomeFrame } from "../src/client/hero-welcome-frame.js";
import { I18nContext } from "../src/client/i18n.js";
import { JsonlPreview } from "../src/client/jsonl-preview.js";
import { MarkdownPreview } from "../src/client/markdown-preview.js";
import { SkillShadowNotice } from "../src/client/skill-shadow-banner.js";
import { TextPreview } from "../src/client/text-preview.js";
import { MediaRunToolView, ProductionToolView, RoleToolView } from "../src/client/tool-cards.js";
import { OhStoryPluginConfig, WelcomeGuide, WelcomeGuideController, type WelcomeConfigForm } from "../src/client/welcome-guide.js";
import { WorkbenchHeaderToggle, WorkbenchLauncher } from "../src/client/workbench-launcher.js";
import { TruncatedBanner } from "../src/client/workbench-limits.js";
import { creativeWorkbenchKey } from "../src/client/workbench-presence.js";
import { WorkbenchSettingsForm } from "../src/client/workbench-settings-panel.js";
import { CreateEmpty, DocumentPending, EpisodePending, FirstDocumentPending, GameCreateEmpty, LooseChaptersNotice, TreeOpening, WorkspaceFailureNotice, WorkspacePending } from "../src/client/workbench-states.js";
import { CompactPaneSwitch, DramaToolbar } from "../src/client/workbench-toolbars.js";
import { enI18n, localeService } from "./support/i18n.js";
import { openPage, pageWorld, type PageWorld, type WorkbenchPage } from "./support/workbench-page.js";

vi.mock("@deepseek-ai/dsh-client-store", () => ({ defineStore: (definition: unknown) => definition }));
// DSH's shell provides this module in the browser; its package root has no component in Node.
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
  DisclosureRow: ({ title, collapsedContent, children }: DisclosureRowProps) => <section><h1>{title}</h1>{collapsedContent}{children}</section>
}));

const CHINESE_TEXT = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/u;
/** Every text and spoken or hovering attribute under `element` that has Chinese in it besides the creator's `own` words. */
function chinese(element: Element, own: readonly string[] = []): string[] {
  const shown: string[] = [];
  const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) shown.push(texts.currentNode.textContent ?? "");
  for (const node of element.querySelectorAll("*")) for (const name of ["aria-label", "title", "placeholder", "alt"]) shown.push(node.getAttribute(name) ?? "");
  const longestFirst = [...own].sort((left, right) => right.length - left.length);
  return shown.filter((text) => CHINESE_TEXT.test(longestFirst.reduce((rest, word) => rest.replaceAll(word, ""), text)));
}

const realFetch = globalThis.fetch;
let page: WorkbenchPage | undefined;
const roots: Root[] = [];
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", () => new Promise(() => undefined));
  Element.prototype.scrollIntoView = () => undefined;
  HTMLElement.prototype.showPopover = () => undefined;
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(async () => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  await page?.close();
  page = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  globalThis.fetch = realFetch;
});

/** `node` inside a plugin whose DSH runs in `language`, which `setLocale` changes. */
function show(node: ReactNode, language: "zh" | "en" = "en", runtime = createClientRuntime()) {
  const { service, setLocale } = localeService(language);
  runtime.i18n.connect(service);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  roots.push(root);
  act(() => { root.render(<ClientRuntimeContext.Provider value={runtime}><I18nContext.Provider value={runtime.i18n}>{node}</I18nContext.Provider></ClientRuntimeContext.Provider>); });
  return { host, setLocale: (next: "zh" | "en"): void => { act(() => { setLocale(next); }); } };
}
const button = (host: Element, label: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll("button")].find((element) => (element.getAttribute("aria-label") ?? element.textContent).includes(label));
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};
const nothing = (): void => undefined;

const project: GameProject = { id: "rain", root: "game-adaptations/rain", title: "雨夜书店", previewReady: true, previewUrl: "/oh-story/game-preview/token/index.html", previewVersion: "1" };
const textFile = (path: string) => ({ path, bytes: 1, version: "1", kind: "text" as const });
const gameEditor = (over: Partial<GameDocumentEditor> = {}): GameDocumentEditor => ({
  selected: undefined, buffers: {}, mode: "preview", textareaRef: createRef(), errors: {}, onSelect: nothing, onEdit: nothing, onSave: () => Promise.resolve(),
  onMode: nothing, onConflict: nothing, onUndoConflict: nothing, onDiscuss: nothing, onRecreate: nothing, onDiscard: nothing, onRememberPosition: nothing, onRetry: nothing, ...over
});

/** The whole workbench on a page whose DSH has a locale service. */
async function open(language: "zh" | "en", over: Partial<PageWorld>) {
  const { service, setLocale } = localeService(language);
  const opened = await openPage(pageWorld({ ...over, services: { locale: { ...service, register: () => nothing } } }), (ms) => vi.advanceTimersByTimeAsync(ms));
  page = opened;
  await opened.settle();
  return { ...opened, setLocale: (next: "zh" | "en"): Promise<void> => act(async () => { setLocale(next); await vi.advanceTimersByTimeAsync(0); }) };
}

const chapter = "正文/第001章_雨夜.md";
const next = "正文/第002章_天亮.md";
const novel = { [chapter]: "# 雨夜\n\n雨下了一夜。\n", [next]: "# 天亮\n", "设定.md": "# 设定\n", "追踪/上下文.md": "# 上下文\n" };
/** File and folder names, and what the files say. */
const novelWords = ["正文/", "正文", "设定.md", "设定", "追踪/", "追踪", "上下文", "第001章_雨夜", "第002章_天亮", "第001章 雨夜", "第002章 天亮", "雨下了一夜。", "雨夜", "天亮"];

describe("the shell in English", () => {
  it("shows the novel workbench without Chinese but the creator's own", async () => {
    const shown = await open("en", {
      files: novel, bookWords: { words: 1200, chapters: 2, unread: 1 },
      shadows: [{ name: "story", provider: "user", source: "/home/a/.agents/skills", path: "/home/a/.agents/skills/story/SKILL.md", target: "/home/a/.agents/skills/story" }]
    });
    await shown.openFile(chapter);
    await shown.settle();
    const surface = shown.surface()!;
    expect(chinese(surface, novelWords)).toEqual([]);
    expect(surface.textContent).toContain("Chapter 1 of 2");
    const header = document.body.appendChild(document.createElement("div"));
    const headerRoot = createRoot(header);
    roots.push(headerRoot);
    act(() => { headerRoot.render(shown.headerButton()); });
    expect([header.textContent, header.querySelector("button")?.getAttribute("aria-label")]).toEqual(["Workbench", "Close the workbench"]);
    expect([...surface.querySelectorAll(".oh-story-tree summary")].map((row) => row.firstChild?.textContent)).toEqual(["Short story", "追踪", "正文"]);
    await shown.click('.oh-story-tree [aria-label="Find by file name"]');
    const field = shown.find('input[type="search"]') as HTMLInputElement;
    for (const [query, status] of [["天亮", "1 result"], ["章", "2 results"], ["没有", "No file has this name. Only file names are searched, not the text inside."]] as const) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, query);
        field.dispatchEvent(new Event("input", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(surface.querySelector(".oh-tree-search-status")?.textContent).toBe(status);
    }
    expect(chinese(surface, novelWords)).toEqual([]);
  });

  it("follows a switch with a draft, its selection and the reader's place untouched", async () => {
    const shown = await open("zh", { files: novel });
    await shown.openFile(chapter);
    await shown.click(".oh-story-editor-tabs button", "编辑");
    await shown.write("还没保存的一句");
    const box = shown.find(".oh-story-editor textarea") as HTMLTextAreaElement;
    box.setSelectionRange(2, 4);
    // A failed save is remembered with the draft, so its message has to change as well.
    shown.world.refuses = "offline";
    await shown.click(".oh-document-header button", "保存");
    await shown.settle();
    const notice = (): string | null | undefined => shown.surface()!.querySelector(".oh-story-error")?.textContent;
    expect(notice()).toContain("没保存成功，你的改动还在。");
    await shown.setLocale("en");
    expect(notice()).toContain("Not saved. Your changes are still here.");
    expect(shown.find(".oh-story-editor textarea")).toBe(box);
    expect([box.value, box.selectionStart, box.selectionEnd]).toEqual(["还没保存的一句", 2, 4]);
    expect(chinese(shown.surface()!, [...novelWords, "还没保存的一句"])).toEqual([]);
    await shown.setLocale("zh");
    expect(notice()).toContain("没保存成功");
    expect(shown.tab("编辑")).toBe("true");
  });

  it("says what the Agent is writing", async () => {
    const shown = await open("en", { files: novel });
    await shown.openFile(chapter);
    await shown.stream({ path: `/books/demo/${next}`, content: "# 天亮\n\n雪" });
    const strip = shown.surface()!.querySelector(".oh-story-writing")!;
    expect(strip.textContent).toContain("Agent is writing: Novel manuscript");
    expect(chinese(shown.surface()!, [...novelWords, "雪"])).toEqual([]);
    expect(fileActivityLabel(enI18n, "video-recaps/a/work/EDIT_PLAN.md")).toBe("Edit and narration plan");
    expect(fileActivityLabel(enI18n, "剧集/EP001/分镜.md")).toBe("Storyboard");
  });

  it("names the groups that are no folder and leaves folders alone", () => {
    expect(["short-drama.json", "正文.md", "发布资料-番茄.md", "正文/第1章.md", "雨夜书店/正文/第1章.md", "短篇/雨夜.md"].map((path) => groupLabel(enI18n, groupForPath(path), [{ path }])))
      .toEqual(["Project", "Short story", "Publishing copy", "正文", "雨夜书店", "短篇"]);
  });

  it("shows every state of the shell without Chinese", () => {
    const failure = { detail: { en: "disk full", zh: "磁盘已满" } };
    const workspace = { cwd: "/a", files: [], games: [], videos: [], metadataErrors: [], looseChapters: 1 };
    const { host } = show(<>
      <WorkspaceFailureNotice failure={failure} stale busy={false} onRetry={nothing} />
      <WorkspacePending failure={undefined} busy={false} onRetry={nothing} />
      <WorkspacePending failure={failure} busy={false} onRetry={nothing} />
      <TreeOpening /><FirstDocumentPending />
      <ConflictNotice title="a.md" buffer={{ content: "a", saved: "b", source: "human", version: "2", settled: { keptLocal: true, merged: true, draft: "a", saved: "c", version: "1" } }} onResolve={nothing} onUndo={nothing} />
      <EpisodePending error={undefined} onRefresh={nothing} /><EpisodePending error="HTTP 500" onRefresh={nothing} />
      <DocumentPending error={undefined} onRetry={nothing} /><DocumentPending error="HTTP 500" onRetry={nothing} />
      <LooseChaptersNotice workspace={workspace} onTakeOver={nothing} /><LooseChaptersNotice workspace={{ ...workspace, looseChapters: 3 }} onTakeOver={nothing} />
      <CreateEmpty workbench="story" onStart={nothing} /><CreateEmpty workbench="drama" onStart={nothing} /><GameCreateEmpty onStart={nothing} />
      <TruncatedBanner limit={undefined} /><TruncatedBanner limit={10_000} />
      <TrackingGuard locked onToggle={nothing} /><TrackingGuard locked={false} onToggle={nothing} />
      <WorkbenchLauncher sessionId="s1" />
      {(["copied", "failed", "refused", undefined] as const).map((status) => <ChatDiscussionFallback key={String(status)} discussion={{ context: "topic", status, discuss: nothing, dismiss: nothing, append: nothing, copy: nothing }} />)}
      <SkillShadowNotice advice={{ shadows: [{ name: "story", provider: "user", source: "user", target: "/a" }, { name: "story-setup", provider: "user", source: "user" }], complete: false, dismiss: nothing }} />
      <MarkdownPreview content="" label="a.md" /><MarkdownPreview content="<!-- a -->" label="a.md" /><MarkdownPreview content={"- [ ] a\n- [x] b"} label="a.md" />
      <TextPreview content="" label="a.txt" /><TextPreview content="a" label="a.txt" />
      <JsonlPreview content="" label="a.jsonl" /><JsonlPreview content={'{"type":"shot"}\n{"broken":\n'} label="a.jsonl" />
      {(["story", "drama", "game", "video"] as const).map((mode) => <div key={mode}>
        <CompactPaneSwitch workbench={mode} compactPane="studio" studioId="a" onPane={nothing} /><CompactPaneSwitch workbench={mode} compactPane="chat" studioId="a" onPane={nothing} />
      </div>)}
      <CompactPaneSwitch workbench="drama" compactPane="chat" studioId="a" onPane={nothing} drama={{ pane: "documents", onPane: nothing }} />
      <DramaToolbar workbenchModes={["drama", "story"]} onWorkbench={nothing} onSettings={nothing} onRefresh={nothing} onCollapse={nothing} episodes={["剧集/EP001"]} episode="剧集/EP001" onEpisode={nothing} hasFiles panelId="a" onPane={nothing}
        panes={{ dramaPane: "canvas", treeOpen: true, dramaChatOpen: false, toggleTree: nothing, toggleDramaChat: nothing } as unknown as Parameters<typeof DramaToolbar>[0]["panes"]} />
    </>);
    expect(chinese(host, ["正文"])).toEqual([]);
    expect(host.textContent).toContain("1 chapter file in this folder is not in 正文 yet, so the file list does not show it");
    expect(host.textContent).toContain("3 chapter files in this folder are not in 正文 yet, so the file list does not show them");
    expect(host.textContent).toContain("1 valid record1 invalid record");
    expect(host.textContent).toContain('2 Skills, "story" among them, use local copies');
    expect(host.textContent).toContain("Back to documents");
  });

  it("shows a document's head and stand-ins without Chinese", () => {
    const header = (path: string | undefined, modes: readonly ("preview" | "source" | "production")[], buffer?: GameDocumentBuffer): ReactNode => <DocumentHeader
      hidden={false} workbench={path === undefined ? "drama" : "story"} selected={path} buffer={buffer} format={documentFormat(path)} justSaved modes={modes} editorMode="preview" panelId="p" editorRef={createRef()} onMode={nothing} onSave={nothing} onDiscuss={nothing}
    />;
    const saved: GameDocumentBuffer = { content: "a", saved: "a", source: "disk", version: "1" };
    const content = (path: string, buffer?: GameDocumentBuffer): ReactNode => <DocumentContent
      sessionId="s1" cwd="/a" selected={path} file={undefined} buffer={buffer} format={documentFormat(path)} editorMode="source" readError={undefined} onRetryRead={nothing}
      state={{ trackingFile: false, trackingLocked: false, toggleTrackingLock: nothing }} resolveImageSrc={() => undefined} setBuffers={nothing} onRecreate={nothing} onDiscard={nothing}
      reading={{ textareaRef: createRef(), attachPreview: nothing, rememberEditorPosition: nothing, rememberPreviewPosition: nothing } as unknown as Parameters<typeof DocumentContent>[0]["reading"]}
    />;
    const { host } = show(<>
      {header(undefined, [])}{header("a.md", ["preview", "source"], saved)}{header("a.txt", ["preview", "source"], saved)}{header("a.jsonl", ["preview", "source"], saved)}{header("b.md", ["preview", "source", "production"], saved)}
      {content("a.md", { ...saved, source: "human", missing: true })}{content("交付/a.pdf")}
    </>);
    expect(chinese(host)).toEqual([]);
    expect(host.textContent).toContain("Choose a short drama file in this workspace");
    expect([...host.querySelectorAll('[role="tablist"]')].map((list) => list.getAttribute("aria-label"))).toEqual(["Markdown view", "Document view", "JSONL view", "Short drama document view"]);
    // No viewer is there to open it, which the page says from then on.
    act(() => { button(host, "Open file").click(); });
    expect(host.textContent).toContain("This file cannot be opened here. Open it from its folder: 交付/a.pdf");
  });

  it("shows the ways into the workbench, and the settings", () => {
    const runtime = createClientRuntime();
    const entry = { open: false, unread: false, busy: false, choose: nothing, retry: nothing };
    runtime.workbenchToggle.set("s1", entry);
    runtime.workbenchToggle.set("s2", { ...entry, unread: true });
    const { host } = show(<>
      <WorkbenchHeaderToggle sessionId="s1" /><WorkbenchHeaderToggle sessionId="s2" /><WorkbenchLauncher sessionId="s3" />
      <WorkbenchSettingsForm modes={["story", "drama", "game", "video"]} onChange={nothing} />
    </>, "en", runtime);
    expect(chinese(host)).toEqual([]);
    expect([...host.querySelectorAll("label")].map((label) => label.textContent)).toEqual(["Novel", "Short drama", "Game", "Video"]);
    expect(button(host, "Open the workbench").textContent).toBe("Workbench");
    expect(button(host, "Work not loaded. Click to retry")).toBeDefined();
  });
});

describe("the welcome guide in English", () => {
  it("shows the guide, its folded help and both sizes without Chinese", () => {
    const { host } = show(<>
      <WelcomeGuide onDismiss={nothing} onStartPrompt={() => true} /><WelcomeGuide looseChapters={1} /><WelcomeGuide looseChapters={12} dismissing onDismiss={nothing} />
      <WelcomeGuide compact compactPrompt="The story is: " onDismiss={nothing} onToggleCompact={nothing} /><WelcomeGuide compact compactPrompt="Import my book." />
    </>);
    expect(chinese(host, ["正文", "大纲", "设定"])).toEqual([]);
    expect(host.textContent).toContain("This folder has 1 chapter file that is not in the workbench yet");
    expect(host.textContent).toContain("This folder has 12 chapter files that are not in the workbench yet");
    expect(host.textContent).toContain("Finish the sentence, then send it");
    expect(host.textContent).toContain("Look it over, then send it");
  });

  it("puts an English sentence into the input box, and its answer follows a switch", () => {
    const onStartPrompt = vi.fn((prompt: string) => prompt === "");
    const { host, setLocale } = show(<WelcomeGuide onStartPrompt={onStartPrompt} />);
    act(() => { button(host, "Write a novel").click(); });
    expect(onStartPrompt).toHaveBeenCalledWith("I want to write a novel. The genre or idea is: ");
    const answer = (): string | null | undefined => host.querySelector("[data-feedback]")?.textContent;
    expect(answer()).toBe("The input box already has text. Clear it, then click again");
    setLocale("zh");
    expect(answer()).toBe("输入框已有内容，清空后再点一次");
  });

  it("keeps the reason a setting was not saved in the reader's language", async () => {
    let answer: boolean | Error = false;
    const snapshot = { status: "ready", writable: true, value: { workspaceFileLimit: 10_000, editorMaxBytes: 65_536 }, base: undefined, user: undefined, revision: 1 } as unknown as ReturnType<WelcomeConfigForm["getSnapshot"]>;
    const form: WelcomeConfigForm = { getSnapshot: () => snapshot, subscribe: () => nothing, set: async () => { if (answer instanceof Error) throw answer; return answer; } };
    const controller = new WelcomeGuideController(() => undefined);
    controller.connectForm(form);
    const { host, setLocale } = show(<><OhStoryPluginConfig controller={controller} /><OhStoryPluginConfig controller={controller} view="summary" /></>);
    const enter = async (input: HTMLInputElement, value: string): Promise<void> => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    };
    await enter(host.querySelector('input[aria-label="Workspace file limit (number of files)"]')!, "3");
    await enter(host.querySelector('input[aria-label="File size limit (KB)"]')!, "128");
    await act(async () => { await controller.setEnabled(false); });
    const errors = (): (string | null)[] => [...host.querySelectorAll('[role="alert"]')].map((error) => error.textContent);
    expect(errors()).toEqual(["The welcome guide setting could not be saved. Try again later.", "Enter a whole number of files from 1000 to 30000.", "The file size limit could not be saved. Try again later."]);
    expect(chinese(host)).toEqual([]);
    setLocale("zh");
    expect(errors()).toEqual(["未能保存欢迎引导设置，请稍后重试。", "请填写 1000 至 30000 个之间的整数。", "未能保存单个文件大小上限，请稍后重试。"]);
    // DSH's own words stay as DSH gave them.
    answer = new Error("config is read-only");
    await act(async () => { await controller.setEnabled(false); });
    expect(errors()[0]).toBe("config is read-only");
  });

  it("says where to find the guide again once it is closed", async () => {
    const runtime = createClientRuntime();
    let shown = true;
    let changed = nothing;
    runtime.welcome.connectHost({ get: () => shown, subscribe: (listener) => { changed = listener; return nothing; } });
    runtime.welcome.connectForm({
      getSnapshot: () => ({ status: "ready", value: {}, base: {}, user: {}, revision: 1, writable: true }),
      subscribe: () => nothing,
      set: (_field: string, next: unknown) => { shown = next === true; changed(); return Promise.resolve(true); }
    });
    const { host, setLocale } = show(<HeroWelcomeFrame hero />, "en", runtime);
    await act(async () => { button(host, "Do not show the welcome guide again").click(); await vi.advanceTimersByTimeAsync(0); });
    expect(host.textContent).toBe('The welcome guide is off. You can turn it back on under "Plugins → Oh Story creative workbenches".Undo');
    setLocale("zh");
    expect(host.textContent).toBe("已关闭欢迎引导，可在「插件 → Oh Story 创作工作台」重新打开。撤销");
  });
});

describe("the offer for loose chapters in English", () => {
  it("stays where the guide is off, and says what became of its sentence", () => {
    const runtime = createClientRuntime();
    runtime.welcome.connectHost({ get: () => false, subscribe: () => nothing });
    let empty = true;
    runtime.heroWelcome.set("s", { suppress: false, focusChat: () => empty, looseChapters: 3 });
    const { host, setLocale } = show(<div data-conversation-content data-conversation-session="s"><HeroWelcomeFrame hero /></div>, "en", runtime);
    const says = (): string | null | undefined => host.querySelector("[data-feedback]")?.textContent;
    expect(host.querySelector(".oh-story-welcome-offer")?.textContent).toContain("3 chapter files");
    act(() => { button(host, "Let the AI take over").click(); });
    expect(says()).toBe("Added to the input box. Look it over, then send it");
    empty = false;
    act(() => { button(host, "Let the AI take over").click(); });
    expect(chinese(host)).toEqual([]);
    setLocale("zh");
    expect(says()).toBe("输入框已有内容，清空后再点一次");
  });
});

describe("the game workbench in English", () => {
  const files = ["PRODUCT_BRIEF.md", "design/GAME_DESIGN.md", "_progress.md", "qa/verification.json"].map((path) => textFile(`${project.root}/${path}`));
  const words = ["雨夜书店", "人物与关系", "许知微"];

  it("shows both views, and a switch keeps the running game and an unsaved draft", async () => {
    localStorage.setItem(creativeWorkbenchKey("/books/demo"), "game");
    const brief = `${project.root}/PRODUCT_BRIEF.md`;
    const shown = await open("zh", { files: { [brief]: "# 雨夜书店\n" }, games: [project] });
    const surface = shown.surface()!;
    const running = surface.querySelector("iframe");
    expect(running?.title).toBe("《雨夜书店》可试玩预览");
    await shown.setLocale("en");
    expect(surface.querySelector("iframe")).toBe(running);
    expect(running?.title).toBe('Playable preview of "雨夜书店"');
    expect(chinese(surface, words)).toEqual([]);
    await shown.click('[role="tab"]', "Documents");
    await shown.settle();
    await shown.click(".oh-game-document-body button", "Edit document");
    const box = shown.find(".oh-game-document-body textarea") as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "draft");
      box.dispatchEvent(new Event("input", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(surface.textContent).toContain("Local draft · Not saved yet");
    expect(chinese(surface, words)).toEqual([]);
    await shown.setLocale("zh");
    expect(surface.textContent).toContain("本地草稿 · 尚未保存");
    expect(shown.find(".oh-game-document-body textarea")).toBe(box);
    expect(box.value).toBe("draft");
  });

  it("shows its documents, their stand-ins and the canvas without Chinese", () => {
    const gone = `${project.root}/concepts/CONCEPT.md`;
    const draft: GameDocumentBuffer = { content: "a", saved: "b", source: "human", version: "1", missing: true };
    const documents = (editor: GameDocumentEditor, listed = files): ReactNode => <GameDocuments project={project} files={listed} editor={editor} onChat={nothing} justSaved />;
    const { host } = show(<>
      {documents(gameEditor(), [])}
      {documents(gameEditor({ selected: gone, buffers: { [gone]: draft } }))}
      {documents(gameEditor({ selected: files[3]!.path, buffers: { [files[3]!.path]: { ...draft, content: "{}", saved: "{}", source: "disk", missing: undefined } } }))}
      <GameCanvas project={project} files={files} documents={{ [files[1]!.path]: "# GAME_DESIGN\nRain.\n\n## 人物与关系\n许知微" }} state={{ positions: {} }} onChange={nothing} onOpenDocument={nothing} onContinueInChat={nothing} onPlay={nothing} />
      <GameCanvas project={{ ...project, previewReady: false }} files={[]} documents={{}} state={{ positions: {} }} onChange={nothing} onOpenDocument={nothing} onContinueInChat={nothing} onPlay={nothing} />
    </>);
    expect(chinese(host, words)).toEqual([]);
    expect(host.textContent).toContain("Why players keep playing (draft of a deleted file)");
  });

  it("tells about errors in the reader's language, also those it already holds, and hands them to Chat", () => {
    const onDiscuss = vi.fn();
    const { host, setLocale } = show(<GamePreview project={project} building={false} onDiscuss={onDiscuss} />, "zh");
    const say = (data: object): void => {
      act(() => { globalThis.dispatchEvent(new MessageEvent("message", { data: { type: "oh-story:game-preview-error", ...data }, source: host.querySelector("iframe")!.contentWindow })); });
    };
    say({ message: "Resource failed to load: http://localhost/oh-story/game-preview/token/enemy.png" });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("缺少 enemy.png");
    setLocale("en");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Missing enemy.png");
    say({ message: "TypeError: x" });
    act(() => { button(host, "Show all 2").click(); });
    expect(chinese(host, words)).toEqual([]);
    act(() => { button(host, "Let the AI fix it").click(); });
    expect(onDiscuss).toHaveBeenCalledWith('"雨夜书店" hit 2 runtime errors in the game preview. Find the cause of each and fix them:\n1. Missing enemy.png\n2. TypeError: x');
  });

  it("shows a game without a build, and a build that does not load", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("{}", { status: 500 })));
    const onDiscuss = vi.fn();
    const { host } = show(<><GamePreview project={{ ...project, previewReady: false, previewUrl: undefined }} building={false} onDiscuss={onDiscuss} /><GamePreview project={project} building={false} onDiscuss={onDiscuss} /></>);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(chinese(host, words)).toEqual([]);
    act(() => { button(host, "Let the AI look into it").click(); });
    expect(onDiscuss).toHaveBeenLastCalledWith('The web playtest preview of "雨夜书店" cannot be loaded (Preview failed to load · You can load it again). Check the build output and fix it.');
    const discuss = [...host.querySelectorAll("button")].find((element) => element.textContent === "Discuss playtest")!;
    act(() => { discuss.click(); vi.advanceTimersByTime(300); });
    expect(onDiscuss).toHaveBeenLastCalledWith('I just played "雨夜书店" and want to talk about how it feels, its pacing and what to change next. I got as far as: ');
  });

  it("says full screen is refused in the language of the moment", async () => {
    const { host, setLocale } = show(<GamePreview project={project} building={false} onDiscuss={nothing} />);
    (host.querySelector(".oh-game-preview-shell") as { requestFullscreen?: unknown }).requestFullscreen = () => Promise.reject(new Error("denied"));
    await act(async () => { button(host, "Play full screen").click(); await vi.advanceTimersByTimeAsync(0); });
    const notice = (): string | null | undefined => host.querySelector(".oh-story-production-notice span")?.textContent;
    expect(notice()).toBe("Full screen play is not available here.");
    setLocale("zh");
    expect(notice()).toBe("当前环境暂不支持全屏试玩。");
  });
});

describe("tool cards in English", () => {
  const card = (View: typeof RoleToolView, args: object, over: object, work: BackgroundWork = { media: [], roles: {} }, sessions: object = { ids: [], byId: {} }): ReactNode => {
    const { block, ...call } = { phase: "start", block: {}, ...over };
    const props = {
      sessionId: "s1", inspect: nothing, ...call, block: { args: PartialArguments.fromObject(args as Record<string, never>), ...block },
      useProjection: (_key: string, select: (value: BackgroundWork) => unknown = (value) => value) => select(work),
      useSessions: (select: (state: object) => unknown) => select(sessions),
      useDisclosure: () => ({ expanded: true, toggle: nothing, setExpanded: nothing })
    } as unknown as ToolCallViewProps;
    return <View {...props} />;
  };
  const settled = (meta: object | undefined, isError = false, code?: string): object => ({ phase: "result", block: { isError, meta, content: [], ...(code === undefined ? {} : { error: { name: "Error", code } }) } });

  it("names every state of a call and of the work it started", () => {
    const outcomes = ["finished", "failed", "stopped", "interrupted"] as const;
    const { host } = show(<>
      {card(RoleToolView, { role: "narrative-writer" }, { phase: "preparing" })}
      {card(RoleToolView, { role: "narrative-writer" }, {})}
      {card(RoleToolView, { role: "narrative-writer" }, settled(undefined))}
      {card(RoleToolView, { role: "narrative-writer" }, settled(undefined, true))}
      {card(RoleToolView, { role: "narrative-writer" }, settled(undefined, true, "ABORTED"))}
      {card(RoleToolView, { role: "narrative-writer" }, settled({ kind: "started", runId: "r1" }))}
      {outcomes.map((outcome) => <div key={outcome}>{card(RoleToolView, { role: "narrative-writer" }, settled({ kind: "started", runId: "r1" }), { media: [], roles: { r1: outcome } } as unknown as BackgroundWork)}</div>)}
      {["short-drama-produce/production_tool.py", "video-recap/tts.py", "video-recap/transcribe.py"].map((script) => <div key={script}>{card(MediaRunToolView, { script }, settled({ kind: "foreground", exitCode: 1 }))}</div>)}
      {card(MediaRunToolView, { script: "a.py" }, settled({ kind: "background", jobId: "j1" }))}
      {["open_section", "focus_target", "set_sequence", "track_job", "cancel_job"].map((action) => <div key={action}>{card(ProductionToolView, { action, episode: "剧集/EP001" }, {})}</div>)}
    </>);
    expect(chinese(host, ["剧集"])).toEqual([]);
    expect(host.textContent).toContain("Short drama production剧集/EP001 · Switch production viewApplying");
    expect(host.textContent).toContain("Media generationVoice-overFailed (may have been charged)");
    expect(host.textContent).toContain("Inspect in trajectory");
  });
});
