/** The novel workbench: streamed Agent writes, follow-the-agent, editor drafts, saves and conflicts. */
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page, Request } from "@playwright/test";

import { dshFetch, sessionEvents } from "../../native-dsh-helpers.js";
import { COMPOSER_SEAT, SESSION_SLOT } from "../../../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { documentTitle } from "../../../packages/dsh-plugin/src/client/file-tree.js";
import { latestSeq, promptSession, waitForCompletedTurn } from "../api.js";
import {
  TURN_FAILED,
  assertElementFocused,
  assertTabFocused,
  captureDemoFrame,
  clearComposer,
  composerInput,
  composerText,
  expandTurnProcesses,
  openSourceAfterWrite,
  openFolder,
  openGroup,
  prepareDemoSurface,
  selectFile,
  selectSession,
  selectWorkbenchMode,
  approveUntilDone,
  visibleWorkbenchModesInMenu,
  waitForValue,
  workbenchSwitcher,
  documentEditor,
  documentPreview,
  panelToggle
} from "../browser.js";
import {
  agentMutationContent,
  agentMutationPath,
  agentMutationPrompt,
  agentMutationReply,
  chapterPath,
  dramaSessionTitle,
  storyProjectName,
  storyPrompt,
  storySessionTitle
} from "../fixtures.js";
import { browserScenario } from "../harness.js";
import { fixtureModel, type SmokeWorld } from "../world.js";

/** 复制全文 gives the chapter as readers will see it; 讨论 brings the selected paragraph to the Composer. */
async function assertCopyAndDiscuss(page: Page): Promise<void> {
  const chapterText = await documentPreview(page, chapterPath).innerText();
  // Caught on its way out, so a run on someone's machine leaves their clipboard alone.
  // A string: the bundler names functions through a helper that the page does not have.
  await page.evaluate('Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async (text) => { globalThis.__ohSmokeCopied = text; } })');
  const copy = page.locator(".oh-document-copy");
  if ((await copy.innerText()).trim() !== "复制全文") throw new Error("The chapter does not offer 复制全文.");
  await copy.click();
  await copy.filter({ hasText: "已复制" }).waitFor({ state: "visible", timeout: 10_000 });
  const copied = await page.evaluate(() => (globalThis as { __ohSmokeCopied?: string }).__ohSmokeCopied);
  const words = (text: string | undefined): string => (text ?? "").replace(/\s+/gu, "");
  if (words(copied) === "" || words(copied) !== words(chapterText) || /^\s*#|\*\*|<!--/mu.test(copied ?? "")) {
    throw new Error(`复制全文 did not give the chapter without its Markdown marks: ${JSON.stringify({ copied: copied?.slice(0, 300), shown: chapterText.slice(0, 300) })}`);
  }

  const composer = composerInput(page);
  if (await composerText(composer) !== "") throw new Error("The Composer was not empty before 讨论.");
  const paragraph = documentPreview(page, chapterPath).locator("p").filter({ hasText: /\S{12}/u }).first();
  const passage = (await paragraph.innerText()).trim().slice(0, 12);
  await paragraph.click({ clickCount: 3 });
  await page.locator(".oh-document-discuss").click();
  await waitForValue(() => composerText(composer), (text) => text.includes(passage), `讨论 did not bring the selected paragraph ${passage} to the Composer`);
  await clearComposer(composer);
}

export const storyScenario = browserScenario<SmokeWorld>("story", async (world, scope) => {
  const { origin } = world;
  const s = await world.sessions();
  const apiPrefix = "api/oh-story";
  const chapterUrl = `${origin}/${apiPrefix}/file?sessionId=${encodeURIComponent(s.storySession)}&path=${encodeURIComponent(chapterPath)}`;
  const chapterResponse = await dshFetch(chapterUrl);
  const chapter = await chapterResponse.json() as { readonly content?: string };
  if (!chapterResponse.ok || chapter.content === undefined) throw new Error(`The story chapter fixture was unavailable: ${String(chapterResponse.status)}.`);
  const page = await scope.open();
  await selectSession(page, s.storyWorkspace.title, storySessionTitle);
  const storyTree = page.getByRole("navigation", { name: "小说项目文件" });
  try { await storyTree.waitFor({ state: "visible", timeout: 20_000 }); }
  catch (error) {
    const tabs = await page.getByRole("tab").allTextContents();
    const body = (await page.locator("body").innerText()).slice(0, 4_000);
    throw new Error(`Three-column story surface was not visible; tabs=${JSON.stringify(tabs)}; pageErrors=${JSON.stringify(scope.tripwire.pageErrors)}; body=${JSON.stringify(body)}`, { cause: error });
  }
  const storyToolbar = page.locator(".oh-story-workspace-toolbar");
  await storyToolbar.waitFor({ state: "visible", timeout: 10_000 });
  const storySwitcher = workbenchSwitcher(page);
  await storySwitcher.waitFor({ state: "visible", timeout: 10_000 });
  const storyModes = await visibleWorkbenchModesInMenu(page);
  if ((await storySwitcher.textContent())?.trim() !== "小说"
    || JSON.stringify(storyModes) !== JSON.stringify(["小说", "短剧", "游戏", "视频"])) {
    throw new Error(`Story workspace did not expose all four persistent creation workbenches: ${JSON.stringify(storyModes)}`);
  }
  if (await page.getByRole("button", { name: "刷新项目文件", exact: true }).count() !== 1) {
    throw new Error("The workspace refresh control has no descriptive accessible name.");
  }
  try { await page.getByText(storyPrompt, { exact: true }).waitFor({ state: "visible", timeout: 20_000 }); }
  catch (error) {
    const selectedRows = await page.getByRole("treeitem", { selected: true }).allTextContents();
    const body = (await page.locator("body").innerText()).slice(0, 4_000);
    const history = await sessionEvents(origin, s.storySession);
    throw new Error(`Story Session selection did not render its Chat; selected=${JSON.stringify(selectedRows)}; url=${page.url()}; historyTail=${JSON.stringify(history.slice(-8).map((event) => event.type))}; body=${JSON.stringify(body)}`, { cause: error });
  }
  if (!world.useRealDeepSeek) await page.getByText(`已读取《${storyProjectName}》工程。`, { exact: false }).waitFor({ state: "visible", timeout: 10_000 });
  if (await page.getByText(TURN_FAILED).isVisible()) throw new Error("Story Chat contains a failed turn.");

  if (!world.useRealDeepSeek) {
    const mock = fixtureModel(world);
    // Park the Agent's write halfway through its streamed arguments: while the tool is still
    // receiving them, the editor must already show a strict prefix of the file being written.
    const beforeMutation = await latestSeq(origin, s.storySession);
    mock.hold("write");
    const mutationTurn = promptSession(origin, s.storySession, agentMutationPrompt)
      .then(() => waitForCompletedTurn(origin, s.storySession, beforeMutation, world.turnTimeout));
    mutationTurn.catch(() => undefined);
    await mock.waitForHeld("write");
    const streamedEditor = documentEditor(page, agentMutationPath);
    const streamedValue = await waitForValue(() => streamedEditor.inputValue({ timeout: 1_000 }).catch(() => ""),
      (value) => value.length > 0 && value.length < agentMutationContent.length && agentMutationContent.startsWith(value),
      "Editor did not expose the Agent write while its arguments were still streaming", 20_000);
    mock.release("write");
    await approveUntilDone(page, mutationTurn);
    await page.getByText(agentMutationReply, { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
    const agentFileUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(s.storySession)}&path=${encodeURIComponent(agentMutationPath)}`;
    const agentFileResponse = await dshFetch(agentFileUrl);
    const agentFile = await agentFileResponse.json() as { readonly content?: string };
    if (!agentFileResponse.ok || agentFile.content !== agentMutationContent) {
      throw new Error(`Real DSH Agent write was not authoritative on disk: ${JSON.stringify(agentFile)}`);
    }
    await openSourceAfterWrite(page, agentMutationPath);
    await waitForValue(() => streamedEditor.inputValue(), (value) => value === agentMutationContent,
      `Editor did not settle on the finished Agent write after showing ${String(streamedValue.length)} streamed characters`);
    const agentTreeFile = page.locator(`button[data-file-path=${JSON.stringify(agentMutationPath)}]`);
    await agentTreeFile.waitFor({ state: "visible", timeout: 10_000 });
    // The tree button becomes visible one render before follow-the-agent sets aria-current, so read
    // the attribute through an auto-retrying locator instead of a single racy getAttribute().
    try {
      await page.locator(`button[data-file-path=${JSON.stringify(agentMutationPath)}][aria-current="page"]`)
        .waitFor({ state: "visible", timeout: 10_000 });
    } catch {
      throw new Error("Agent write did not automatically select its file in the tree.");
    }
    // The second write has a valid base version. Saving its partial preview would truncate the file.
    await waitForValue(() => streamedEditor.isEditable(), Boolean, "The finished Agent file stayed read-only");
    const beforeRewrite = await latestSeq(origin, s.storySession);
    mock.hold("write");
    const rewrite = promptSession(origin, s.storySession, agentMutationPrompt)
      .then(() => waitForCompletedTurn(origin, s.storySession, beforeRewrite, world.turnTimeout));
    rewrite.catch(() => undefined);
    await mock.waitForHeld("write");
    await waitForValue(() => streamedEditor.inputValue(), (value) => value === streamedValue,
      "The Agent rewrite did not expose the same streamed prefix");
    const saves: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url() === agentFileUrl) saves.push(request.url());
    });
    await streamedEditor.press("Control+s");
    await streamedEditor.press("Meta+s");
    if (await streamedEditor.isEditable() || saves.length > 0
      || ((await (await dshFetch(agentFileUrl)).json()) as { content?: string }).content !== agentMutationContent) {
      throw new Error("A streamed Agent preview could overwrite an existing file.");
    }
    mock.release("write");
    await approveUntilDone(page, rewrite);
    await waitForValue(() => streamedEditor.isEditable(), Boolean, "The rewritten document never became editable");
    if (saves.length > 0) throw new Error("A save shortcut submitted a partial Agent preview.");
    await selectFile(page, chapterPath);
    const agentFolder = page.locator(".oh-story-file-folder > summary").filter({ hasText: /^角色\d+$/u }).first();
    await agentFolder.click();
    await page.waitForFunction((path) => {
      const button = document.querySelector(`button[data-file-path=${JSON.stringify(path)}]`);
      return button === null || !button.checkVisibility();
    }, agentMutationPath);
    const officialWriteFile = page.locator(`${SESSION_SLOT} button`).filter({ hasText: new RegExp(`^${agentMutationPath}$`, "u") }).first();
    // DSH 0.1.2 keeps off-screen Chat flow items at zero height, so bring the row in before reading it.
    await expandTurnProcesses(page);
    await officialWriteFile.waitFor({ state: "visible", timeout: 10_000 });
    await officialWriteFile.click();
    await agentTreeFile.waitFor({ state: "visible", timeout: 10_000 });
    if (await agentTreeFile.getAttribute("aria-current") !== "page") throw new Error("Official Chat tool file did not expand and locate the Agent-written file.");

    await selectFile(page, chapterPath);
    await page.getByRole("tab", { name: "编辑", exact: true }).click();
    const protectedEditor = documentEditor(page, chapterPath);
    const protectedDraft = `${chapter.content}\n<!-- focused human draft -->\n`;
    await protectedEditor.fill(protectedDraft);
    await protectedEditor.focus();
    const repliesBefore = await page.getByText(agentMutationReply, { exact: true }).count();
    // The second write streams at the fixture's normal cadence: the tree marks the Agent's target
    // while its arguments arrive, and that mark must not take the creator's focus.
    const beforeConcurrent = await latestSeq(origin, s.storySession);
    const concurrentTurn = promptSession(origin, s.storySession, agentMutationPrompt)
      .then(() => waitForCompletedTurn(origin, s.storySession, beforeConcurrent, world.turnTimeout));
    concurrentTurn.catch(() => undefined);
    await page.waitForFunction((path) => document.querySelector(`button[data-file-path=${JSON.stringify(path)}][data-agent-target]`)?.checkVisibility() === true, agentMutationPath);
    const protectedSelected = page.locator(`button[data-file-path=${JSON.stringify(chapterPath)}]`);
    if (await protectedSelected.getAttribute("aria-current") !== "page" || !await protectedEditor.evaluate((element) => document.activeElement === element)) {
      throw new Error("Agent auto-follow interrupted a focused human draft.");
    }
    await protectedEditor.pressSequentially("继续输入");
    if (!await protectedEditor.inputValue().then((value) => value.endsWith("继续输入"))) {
      throw new Error("Typing after a concurrent Agent write did not stay in the human draft.");
    }
    // No approval is answered here: clicking it would take focus from the draft under test.
    await concurrentTurn;
    await waitForValue(() => page.getByText(agentMutationReply, { exact: true }).count(), (count) => count > repliesBefore,
      "The concurrent Agent write did not settle", 20_000);
    const concurrentAgentFile = await (await dshFetch(agentFileUrl)).json() as { readonly content?: string };
    if (concurrentAgentFile.content !== agentMutationContent || !await protectedEditor.inputValue().then((value) => value.endsWith("继续输入"))) {
      throw new Error("Concurrent Agent and human edits did not remain isolated.");
    }

    await rm(join(world.storyRoot, agentMutationPath));
    const refreshAnimation = await page.getByRole("button", { name: "刷新项目文件", exact: true }).evaluate(async (button: HTMLElement) => {
      button.click();
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      return getComputedStyle(button.querySelector("svg")!).animationName;
    });
    if (refreshAnimation !== "oh-spin") throw new Error(`Refreshing the project files gave no visible feedback: ${refreshAnimation}`);
    await agentTreeFile.waitFor({ state: "detached", timeout: 10_000 });

    const mixedMarker = join(world.storyRoot, "short-drama.json");
    await writeFile(mixedMarker, '{"title":"mixed-workspace-smoke"}\n');
    await page.getByRole("button", { name: "刷新项目文件", exact: true }).click();
    const switcher = workbenchSwitcher(page);
    await switcher.waitFor({ state: "visible", timeout: 10_000 });
    await switcher.focus();
    await switcher.press("ArrowDown");
    const menu = page.getByRole("menu", { name: "创作工作台", exact: true });
    await menu.waitFor({ state: "visible", timeout: 10_000 });
    const storyItem = menu.getByRole("menuitemradio", { name: "小说", exact: true });
    const dramaItem = menu.getByRole("menuitemradio", { name: "短剧", exact: true });
    await assertElementFocused(storyItem, "Opening the workbench switcher menu did not focus the active workbench.");
    await storyItem.press("ArrowDown");
    await assertElementFocused(dramaItem, "Workbench switcher menu did not support ArrowDown navigation.");
    await dramaItem.press("ArrowUp");
    await assertElementFocused(storyItem, "Workbench switcher menu did not support ArrowUp navigation.");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached", timeout: 10_000 });
    await rm(mixedMarker);
    await page.getByRole("button", { name: "刷新项目文件", exact: true }).click();
    await selectWorkbenchMode(page, "短剧");
    await page.getByText("从第一集开始创作", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    await page.getByRole("button", { name: "和 AI 讨论第一集", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    await selectWorkbenchMode(page, "小说");
    await page.getByRole("navigation", { name: "小说项目文件" }).waitFor({ state: "visible", timeout: 10_000 });
  }
  await prepareDemoSurface(page);
  const previewTab = page.getByRole("tab", { name: "预览" });
  await previewTab.waitFor({ state: "visible", timeout: 10_000 });
  if (await page.getByRole("button", { name: "已保存", exact: true }).count() !== 0) throw new Error("Editor header still renders a redundant saved button.");
  if (await page.locator(".oh-story-meta").count() !== 0) throw new Error("Workbench still renders the redundant project meta row.");
  await selectFile(page, chapterPath);
  await documentPreview(page, chapterPath).waitFor({ state: "visible", timeout: 10_000 });
  await captureDemoFrame(page, "story", 1);
  await assertCopyAndDiscuss(page);
  await page.locator(`button[data-file-path=${JSON.stringify(chapterPath)}]`).click({ button: "right" });
  const addToChat = page.getByRole("menuitem", { name: /^(?:添加到对话|Add to chat)$/u });
  await addToChat.waitFor({ state: "visible", timeout: 10_000 });
  await page.keyboard.press("Escape");
  await addToChat.waitFor({ state: "detached", timeout: 10_000 });
  await page.getByRole("button", { name: "按文件名查找", exact: true }).click();
  await page.keyboard.type("1");
  await page.getByRole("status").filter({ hasText: /^\d+ 个结果$/u }).waitFor({ state: "visible", timeout: 10_000 });
  await page.keyboard.press("Escape");
  const sourceTab = page.getByRole("tab", { name: "编辑", exact: true });
  await previewTab.focus();
  await previewTab.press("End");
  await assertTabFocused(sourceTab, "Editor tabs did not support End-key navigation.");
  await sourceTab.press("Home");
  await assertTabFocused(previewTab, "Editor tabs did not support Home-key navigation.");
  await sourceTab.click();
  const chapterEditor = documentEditor(page, chapterPath);
  await chapterEditor.waitFor({ state: "visible", timeout: 10_000 });
  const editorPosition = await chapterEditor.evaluate((node) => {
    const element = node as HTMLTextAreaElement;
    element.focus();
    element.setSelectionRange(420, 438);
    element.scrollTop = 5_000;
    return { scrollTop: element.scrollTop, selectionStart: element.selectionStart, selectionEnd: element.selectionEnd };
  });
  await previewTab.click();
  await sourceTab.click();
  const restoredPosition = await chapterEditor.evaluate((node) => {
    const element = node as HTMLTextAreaElement;
    return { scrollTop: element.scrollTop, selectionStart: element.selectionStart, selectionEnd: element.selectionEnd };
  });
  if (Math.abs(restoredPosition.scrollTop - editorPosition.scrollTop) > 1
    || restoredPosition.selectionStart !== editorPosition.selectionStart
    || restoredPosition.selectionEnd !== editorPosition.selectionEnd) {
    throw new Error(`Editor preview/source toggle lost its position: ${JSON.stringify({ editorPosition, restoredPosition })}`);
  }
  // Reading on in 预览 moves 编辑 along, and coming back lands on the same paragraph.
  await previewTab.click();
  const chapterPreview = documentPreview(page, chapterPath);
  await chapterPreview.evaluate(async (element) => {
    element.scrollTop = 900;
    await new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve); }); });
  });
  await sourceTab.click();
  const followedSource = await chapterEditor.evaluate((element) => element.scrollTop);
  // 复制全文 and 讨论 stand between the tabs and the text.
  for (let step = 0; step < 3; step += 1) await page.keyboard.press("Tab");
  const caret = await chapterEditor.evaluate((node) => {
    const element = node as HTMLTextAreaElement;
    return { focused: document.activeElement === element, start: element.selectionStart, end: element.selectionEnd };
  });
  if (!caret.focused || caret.start !== caret.end || caret.start === 0) {
    throw new Error(`Reading on left an old selection active: ${JSON.stringify(caret)}`);
  }
  await previewTab.click();
  const followedPreview = await chapterPreview.evaluate((element) => element.scrollTop);
  if (followedSource <= 0 || Math.abs(followedSource - editorPosition.scrollTop) <= 1 || Math.abs(followedPreview - 900) > 2) {
    throw new Error(`Preview scrolling did not carry over to the source view: ${JSON.stringify({ editorPosition, followedSource, followedPreview })}`);
  }
  // The surface is laid out again on the way back; the text must not creep with each trip.
  for (const mode of ["游戏", "短剧"] as const) {
    await selectWorkbenchMode(page, mode);
    await selectWorkbenchMode(page, "小说");
  }
  await waitForValue(() => chapterPreview.evaluate((element) => element.scrollTop), (top) => Math.abs(top - 900) <= 2, "The preview lost its place after visiting other workbenches");
  await sourceTab.click();
  const draftChapter = `${chapter.content}\n<!-- session draft smoke -->\n`;
  await chapterEditor.fill(draftChapter);
  const warnsBeforeUnload = () => page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  await selectSession(page, s.dramaWorkspace.title, dramaSessionTitle);
  await page.locator('.oh-story-split-surface[data-workbench="drama"]').waitFor({ state: "visible" });
  if (!await warnsBeforeUnload()) throw new Error("Switching Sessions left an unsaved draft without an unload warning.");
  await selectSession(page, s.storyWorkspace.title, storySessionTitle);
  const restoredDraft = documentEditor(page, chapterPath);
  await restoredDraft.waitFor({ state: "visible", timeout: 10_000 });
  if (await restoredDraft.inputValue() !== draftChapter) {
    throw new Error("Switching DSH Sessions discarded the unsaved editor draft.");
  }
  const editedChapter = `${chapter.content}\n<!-- native DSH editor smoke -->\n`;
  await restoredDraft.fill(editedChapter);
  const saveButton = page.getByRole("button", { name: "保存", exact: true });
  const browserChapterUrl = `${origin}/${apiPrefix}/file?sessionId=${encodeURIComponent(s.storySession)}&path=${encodeURIComponent(chapterPath)}`;
  const saveRequest = page.waitForResponse((response) => (
    response.request().method() === "POST"
    && response.url() === browserChapterUrl
  ));
  let browserSaves = 0;
  const countSave = (request: Request): void => { if (request.method() === "POST" && request.url() === browserChapterUrl) browserSaves += 1; };
  page.on("request", countSave);
  await restoredDraft.press("ControlOrMeta+s");
  const browserSaveResponse = await saveRequest;
  if (!browserSaveResponse.ok()) {
    throw new Error(`Browser editor save returned HTTP ${String(browserSaveResponse.status())}.`);
  }
  await saveButton.waitFor({ state: "hidden", timeout: 10_000 });
  page.off("request", countSave);
  if (browserSaves !== 1) throw new Error(`One press of the save shortcut sent ${String(browserSaves)} save requests.`);
  if (await warnsBeforeUnload()) throw new Error("The unload warning remained active after saving the last draft.");
  const savedResponse = await dshFetch(chapterUrl);
  const savedChapter = await savedResponse.json() as { readonly content?: string; readonly version?: string };
  if (!savedResponse.ok || savedChapter.content !== editedChapter || savedChapter.version === undefined) {
    throw new Error(`Browser editor did not save through the versioned route: ${JSON.stringify(savedChapter)}`);
  }
  const restoredResponse = await dshFetch(chapterUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: chapter.content, baseVersion: savedChapter.version })
  });
  if (!restoredResponse.ok) throw new Error(`Could not restore the editor smoke fixture: ${String(restoredResponse.status)}.`);

  await openGroup(page, "大纲");
  await selectFile(page, "大纲/细纲_第001章.md");
  await selectFile(page, chapterPath);
  await page.getByRole("tab", { name: "编辑", exact: true }).click();
  const conflictEditor = documentEditor(page, chapterPath);
  await conflictEditor.waitFor({ state: "visible", timeout: 10_000 });
  if (await conflictEditor.inputValue() !== chapter.content) throw new Error("Editor did not reconcile the authoritative restored file.");
  await conflictEditor.fill(`${chapter.content}\n${"雨一直下。\n".repeat(80)}<!-- local conflict draft -->`);
  await conflictEditor.press("ControlOrMeta+End");
  await conflictEditor.press("Enter");
  const conflictBaseResponse = await dshFetch(chapterUrl);
  const conflictBase = await conflictBaseResponse.json() as { readonly content?: string; readonly version?: string };
  if (!conflictBaseResponse.ok || conflictBase.content === undefined || conflictBase.version === undefined) throw new Error("Could not prepare browser conflict fixture.");
  const externalChapter = `${chapter.content}\n<!-- external conflict edit -->\n`;
  const externalResponse = await dshFetch(chapterUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: externalChapter, baseVersion: conflictBase.version })
  });
  const external = await externalResponse.json() as { readonly version?: string };
  if (!externalResponse.ok || external.version === undefined) throw new Error("Could not stage the external browser conflict.");
  // Pressed without taking the cursor out of the text, as when the change comes from the Agent.
  await page.getByRole("button", { name: "刷新项目文件", exact: true }).evaluate((button: HTMLElement) => { button.click(); });
  const conflictAlert = page.getByRole("alert").filter({ hasText: `「${documentTitle(chapterPath)}」刚被改过` });
  await conflictAlert.waitFor({ state: "visible", timeout: 10_000 });
  await assertElementFocused(conflictEditor, "The question about two versions took the cursor out of the text.");
  const hiddenBelow = await conflictEditor.evaluate((box) => box.scrollHeight - Number.parseFloat(getComputedStyle(box).paddingBottom) - box.scrollTop - box.clientHeight);
  if (hiddenBelow > 1) throw new Error(`The question about two versions pushed the line being written ${String(hiddenBelow)}px out of view.`);
  await selectFile(page, "大纲/细纲_第001章.md");
  if (await page.getByRole("alert").count() !== 0) throw new Error("A file conflict leaked into a different editor tab.");
  await selectFile(page, chapterPath);
  await conflictAlert.waitFor({ state: "visible", timeout: 10_000 });
  await page.getByRole("tab", { name: "编辑", exact: true }).click();
  const conflictDraft = await conflictEditor.inputValue();
  await page.getByRole("button", { name: "用新版本", exact: true }).click();
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  if (await conflictEditor.inputValue() !== conflictDraft) throw new Error("Taking back 用新版本 did not restore the draft.");
  await page.getByRole("button", { name: "用新版本", exact: true }).click();
  if (await documentEditor(page, chapterPath).inputValue() !== externalChapter) {
    throw new Error("Conflict resolution did not load the authoritative disk version.");
  }
  const conflictRestore = await dshFetch(chapterUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: chapter.content, baseVersion: external.version })
  });
  if (!conflictRestore.ok) throw new Error("Could not restore the browser conflict fixture.");
  await previewTab.click();
  await openGroup(page, "大纲");
  await selectFile(page, "大纲/细纲_第001章.md");
  const outline = documentPreview(page, "大纲/细纲_第001章.md");
  await outline.waitFor({ state: "visible", timeout: 10_000 });
  if (await outline.locator("h1, h2, h3").count() === 0 || await outline.locator("li").count() === 0) throw new Error("Markdown preview did not render the real outline structure.");
  await captureDemoFrame(page, "story", 2);
  await openGroup(page, "设定");
  await openFolder(page, "角色");
  await selectFile(page, "设定/角色/江晨.md");
  await documentPreview(page, "设定/角色/江晨.md").waitFor({ state: "visible", timeout: 10_000 });
  await captureDemoFrame(page, "story", 3);
  await openGroup(page, "追踪");
  await selectFile(page, "追踪/_tracking-state.json");
  await documentEditor(page, "追踪/_tracking-state.json").waitFor({ state: "visible", timeout: 10_000 });
  await captureDemoFrame(page, "story", 4);

  // Unified Novel toolbar: directory toggle and collapsible native Chat toggle.
  // The tree's edge moves by keyboard, and its width is this browser's until it is reset.
  const treeHandle = page.getByRole("separator", { name: "调整目录宽度", exact: true });
  const treeWidth = async (): Promise<number> => (await storyTree.boundingBox())?.width ?? 0;
  const treeWidthBefore = await treeWidth();
  await treeHandle.press("ArrowRight");
  await waitForValue(treeWidth, (width) => Math.abs(width - treeWidthBefore - 16) <= 1, "The arrow key did not widen the project tree by 16px");
  await treeHandle.dblclick();
  await waitForValue(treeWidth, (width) => Math.abs(width - treeWidthBefore) <= 1, "A double click did not reset the project tree's width");

  const hideDir = panelToggle(page, "目录", true);
  await hideDir.waitFor({ state: "visible", timeout: 10_000 });
  await hideDir.click();
  await storyTree.waitFor({ state: "hidden", timeout: 10_000 });
  const showDir = panelToggle(page, "目录", false);
  await showDir.click();
  await storyTree.waitFor({ state: "visible", timeout: 10_000 });

  const hideChat = panelToggle(page, "对话", true);
  await hideChat.waitFor({ state: "visible", timeout: 10_000 });
  if ((await hideDir.textContent())?.trim() !== "目录" || (await hideChat.textContent())?.trim() !== "对话") {
    throw new Error("Unified Novel toolbar did not render symmetrical 目录 / 对话 labels.");
  }
  await hideChat.click();
  await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-panes") === "studio");
  const showChat = panelToggle(page, "对话", false);
  await showChat.click();
  await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-panes") === "both");

  // DSH's right sidebar takes the room: Chat never becomes a sliver or disappears, and the work comes back with the room.
  const scrollerState = () => page.locator("[data-oh-story-scroller]").evaluate((element, seat) => ({
    layout: element.getAttribute("data-oh-story-layout"),
    panes: element.getAttribute("data-oh-panes"),
    composer: element.querySelector(seat)?.getBoundingClientRect().width ?? 0
  }), COMPOSER_SEAT);
  await page.getByRole("button", { name: /^(?:Open right sidebar|打开右侧边栏)$/u }).click();
  const closeRightSidebar = page.getByRole("button", { name: /^(?:Collapse right sidebar|收起右侧边栏)$/u });
  await closeRightSidebar.waitFor({ state: "visible", timeout: 10_000 });
  await waitForValue(scrollerState, ({ layout, panes, composer }) => composer >= 340 && panes === (layout === "compact" ? "chat" : "both"),
    "DSH's right sidebar left no usable Chat beside it");
  await closeRightSidebar.click();
  await waitForValue(scrollerState, ({ layout, panes }) => layout !== "compact" && panes === "both", "Closing DSH's right sidebar did not bring the document back");
});
