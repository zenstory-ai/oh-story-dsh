/** Game Studio: playable previews, documents, canvas, compact layout and explicit new-build loading. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Locator } from "@playwright/test";

import { dshFetch } from "../../native-dsh-helpers.js";
import { COMPOSER_SEAT, SESSION_SLOT } from "../../../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { latestSeq, promptSession, waitForCompletedTurn } from "../api.js";
import {
  WORKBENCH_SCROLLER,
  WORKBENCH_SESSION_SLOT,
  assertActiveWorkbench,
  assertElementFocused,
  captureDemoFrame,
  captureGameEvidence,
  clearComposer,
  compactSwitchContract,
  compactSwitchHolds,
  prepareDemoSurface,
  resizeTo,
  selectSession,
  selectWorkbenchMode,
  settleLayout,
  workbenchSwitcher
} from "../browser.js";
import {
  altGameId,
  altGameTitle,
  existingPlaytestNotes,
  gameSessionTitle,
  gameUpdatePrompt,
  generatedGameId,
  generatedGameProject
} from "../fixtures.js";
import { browserScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

async function selectPopoverOption(trigger: Locator, value: string): Promise<void> {
  if (await trigger.getAttribute("data-value") === value) return;
  await trigger.click();
  const label = await trigger.getAttribute("aria-label");
  const listbox = label === null ? trigger.page().getByRole("listbox") : trigger.page().getByRole("listbox", { name: label, exact: true });
  await listbox.waitFor({ state: "visible", timeout: 10_000 });
  await listbox.locator(`[role="option"][data-value=${JSON.stringify(value)}]`).click();
}

export const gameScenario = browserScenario<SmokeWorld>("game", async (world, scope) => {
  const { origin } = world;
  const s = await world.sessions();
  const page = await scope.open();
  const gamePreviewResponses: { readonly status: number; readonly url: string }[] = [];
  page.on("response", (response) => {
    if (response.url().includes("/oh-story/game-preview/")) gamePreviewResponses.push({ status: response.status(), url: response.url() });
  });
  const pageErrors = scope.tripwire.pageErrors;
  const storyTree = page.getByRole("navigation", { name: "小说项目文件" });
  await selectSession(page, s.storyWorkspace.title, gameSessionTitle);
  if (!world.useRealDeepSeek) await page.getByText("Game Studio 已就绪。", { exact: false }).waitFor({ state: "visible", timeout: 10_000 });
  await selectWorkbenchMode(page, "游戏");
  const gameStudio = page.locator(".oh-game-studio");
  await gameStudio.waitFor({ state: "visible", timeout: 20_000 });
  const gameTabs = gameStudio.getByRole("tablist", { name: "游戏工作台", exact: true });
  await gameTabs.getByRole("tab", { name: "试玩", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  if (JSON.stringify(await gameTabs.getByRole("tab").allTextContents()) !== JSON.stringify(["试玩", "文稿"])
    || await gameTabs.getByRole("tab", { name: "创作画布", exact: true }).count() !== 0
    || await gameTabs.getByRole("tab", { name: "QA", exact: true }).count() !== 0 || await page.locator(".oh-game-qa").count() !== 0) {
    throw new Error("Game Studio did not expose only 试玩 and 文稿 tabs.");
  }
  const projectSelect = page.getByRole("combobox", { name: "游戏项目" });
  await selectPopoverOption(projectSelect, generatedGameId);
  const generatedFrame = page.frameLocator('iframe[title="《DSH Game Studio Smoke》可试玩预览"]');
  const generatedPlay = generatedFrame.getByRole("button", { name: "试玩成功", exact: true });
  try { await generatedPlay.waitFor({ state: "visible", timeout: 20_000 }); }
  catch (error) {
    const iframe = page.locator('iframe[title="《DSH Game Studio Smoke》可试玩预览"]');
    const iframeCount = await iframe.count();
    const diagnostics = {
      project: await projectSelect.getAttribute("data-value"),
      label: (await projectSelect.textContent())?.trim(),
      studio: (await gameStudio.innerText()).slice(0, 2_000),
      iframeCount,
      iframeSrc: iframeCount === 0 ? undefined : await iframe.getAttribute("src"),
      iframeTitles: await page.locator("iframe").evaluateAll((frames) => (frames as HTMLIFrameElement[]).map((frame) => ({ title: frame.title, src: frame.src }))),
      frames: page.frames().map((frame) => frame.url()),
      responses: gamePreviewResponses,
      pageErrors
    };
    throw new Error(`Generated workspace game was not playable: ${JSON.stringify(diagnostics)}`, { cause: error });
  }
  const generatedIframe = page.locator('iframe[title="《DSH Game Studio Smoke》可试玩预览"]');
  await generatedFrame.locator("#play:enabled").waitFor({ state: "visible", timeout: 10_000 });
  await generatedIframe.evaluate((element) => {
    element.setAttribute("data-e2e-instance", "generated-preserved");
    element.closest("[data-oh-story-session-slot]")?.setAttribute("data-e2e-anchor", "game-before-input");
    element.closest(".oh-story-split-surface")?.setAttribute("data-e2e-surface", "game-before-input");
  });
  const nativeGameChat = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`).first();
  await nativeGameChat.waitFor({ state: "attached", timeout: 10_000 });
  await nativeGameChat.evaluate((element) => { element.setAttribute("data-game-native-smoke", "persistent"); });
  const closeGameChat = gameStudio.getByRole("button", { name: "收起原生 Chat", exact: true });
  await closeGameChat.click();
  await gameStudio.getByRole("button", { name: "展开原生 Chat", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  if (await nativeGameChat.getAttribute("data-game-native-smoke") !== "persistent"
    || await generatedIframe.getAttribute("data-e2e-instance") !== "generated-preserved") {
    throw new Error("Collapsing native Game Chat remounted Chat or the active game iframe.");
  }
  await gameStudio.getByRole("button", { name: "展开原生 Chat", exact: true }).click();
  await closeGameChat.waitFor({ state: "visible", timeout: 10_000 });
  const generatedInputState = async () => {
    const frame = page.frames().find((candidate) => candidate.url().includes("/oh-story/game-preview/"));
    const button = await generatedFrame.locator("#play").boundingBox();
    return {
      browserVersion: world.browser.version(),
      button,
      parentHit: button === null ? null : await page.evaluate(({ x, y, width, height }) => {
        const point = { x: x + width / 2, y: y + height / 2 };
        return {
          point,
          elements: document.elementsFromPoint(point.x, point.y).slice(0, 6).map((element) => ({
            tag: element.tagName, id: element.id, class: element.className,
            title: element.getAttribute("title"), bounds: element.getBoundingClientRect().toJSON()
          }))
        };
      }, button),
      project: await projectSelect.getAttribute("data-value"),
      tabs: await gameTabs.getByRole("tab", { selected: true }).allTextContents(),
      anchors: await page.locator(SESSION_SLOT).evaluateAll((elements) => elements.map((element) => element.getAttribute("data-e2e-anchor"))),
      surfaces: await page.locator(".oh-story-split-surface").evaluateAll((elements) => elements.map((element) => element.getAttribute("data-e2e-surface"))),
      frames: await page.locator("iframe").evaluateAll((elements) => (elements as HTMLIFrameElement[]).map((element) => ({
        src: element.src, marker: element.getAttribute("data-e2e-instance"), title: element.title,
        bounds: element.getBoundingClientRect().toJSON(), display: getComputedStyle(element).display
      }))),
      responses: gamePreviewResponses.slice(-12),
      inner: await frame?.evaluate(() => ({
        instance: document.body.dataset.fixtureInstance, clicks: document.body.dataset.clicks,
        readyState: document.readyState, text: document.querySelector("#play")?.textContent,
        disabled: document.querySelector<HTMLButtonElement>("#play")?.disabled
      }))
    };
  };
  // Collapsing and reopening Chat just moved the iframe. A click aimed at where the button was a
  // frame ago lands beside it, so let the layout settle before clicking into the preview.
  await settleLayout(page);
  let inputBeforeClick = await generatedInputState();
  const requireGeneratedInput = async (phase: string): Promise<void> => {
    try { await generatedFrame.getByRole("button", { name: "输入已验证", exact: true }).waitFor({ state: "visible", timeout: 10_000 }); }
    catch (error) {
      const after = await generatedInputState().then(
        (value) => ({ ok: true, value }),
        (diagnosticError) => ({ ok: false, error: String(diagnosticError) })
      );
      throw new Error(`Generated game input failed ${phase}: ${JSON.stringify({ error: String(error), before: inputBeforeClick, after, pageErrors })}`, { cause: error });
    }
  };
  await generatedPlay.click();
  await requireGeneratedInput("after initial click");

  const gameComposer = page.locator(`${COMPOSER_SEAT} textarea, ${COMPOSER_SEAT} [contenteditable="true"]`).first();
  const protectedGameDraft = "先保留这段游戏讨论草稿";
  await gameComposer.fill(protectedGameDraft);
  if (await gameStudio.getByText(/试玩笔记|正在创作|看看创作画布|Oh Story/u).count() !== 0) {
    throw new Error("Game preview kept a removed notes entry or repeated heading.");
  }
  await gameTabs.getByRole("tab", { name: "文稿", exact: true }).click();
  // Notes written by an earlier version stay on disk and open as an ordinary project file.
  const existingNotesPath = `game-adaptations/${generatedGameId}/PLAYTEST_NOTES.md`;
  await gameStudio.locator("nav summary").filter({ hasText: "更多项目文件" }).click();
  await gameStudio.getByRole("button", { name: existingNotesPath, exact: true }).click();
  await gameStudio.getByText("第一次结算后，按钮反馈太弱。", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  const removedNotesRoute = await dshFetch(`${origin}/api/oh-story/game-notes?sessionId=${encodeURIComponent(s.gameSession)}&project=${encodeURIComponent(generatedGameProject)}`);
  if (removedNotesRoute.status !== 404) throw new Error(`The removed playtest notes route still responds: ${String(removedNotesRoute.status)}.`);
  if (await readFile(join(world.storyRoot, generatedGameProject, "PLAYTEST_NOTES.md"), "utf8") !== existingPlaytestNotes) throw new Error("Existing playtest notes on disk changed.");
  await gameStudio.getByRole("button", { name: "讨论这份文稿", exact: true }).click();
  if (await gameComposer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent ?? "") !== protectedGameDraft) {
    throw new Error("Taking a game document to Chat overwrote the creator's existing Composer draft.");
  }
  const retainedGameContext = page.getByRole("complementary", { name: "带到 Chat 的讨论内容", exact: true });
  await retainedGameContext.waitFor({ state: "visible", timeout: 10_000 });
  if (!await retainedGameContext.getByRole("button", { name: "复制讨论内容", exact: true }).isVisible()) throw new Error("The selected context was lost while preserving an existing Chat draft.");
  // The card belongs to the Chat column: right above the Composer, never over the game workbench.
  const [retainedBox, gamePaneBox, composerSeatBox] = await Promise.all([retainedGameContext, gameStudio, page.locator(COMPOSER_SEAT).first()].map((locator) => locator.boundingBox()));
  if (retainedBox == null || gamePaneBox == null || composerSeatBox == null
    || retainedBox.x < gamePaneBox.x + gamePaneBox.width || retainedBox.y + retainedBox.height > composerSeatBox.y) {
    throw new Error(`The retained discussion covers the workbench or the Composer: ${JSON.stringify({ retainedBox, gamePaneBox, composerSeatBox })}`);
  }
  await retainedGameContext.getByRole("button", { name: "关闭讨论内容", exact: true }).click();
  await clearComposer(gameComposer);

  await gameTabs.getByRole("tab", { name: "文稿", exact: true }).click();
  const gameDocuments = gameStudio.getByRole("navigation", { name: "游戏创作文稿" });
  await gameDocuments.waitFor({ state: "visible", timeout: 10_000 });
  const gameDesignPath = `game-adaptations/${generatedGameId}/design/GAME_DESIGN.md`;
  const gameDesignButton = gameDocuments.getByRole("button", { name: gameDesignPath, exact: true });
  if (await gameDesignButton.getAttribute("title") !== gameDesignPath) throw new Error("Game document navigation hid its authoritative project path.");
  await gameDesignButton.click();
  await gameStudio.getByRole("heading", { name: "选择与玩法", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  await gameStudio.getByRole("button", { name: "编辑文稿", exact: true }).click();
  const gameDesignEditor = gameStudio.getByRole("textbox", { name: gameDesignPath, exact: true });
  const originalGameDesign = await gameDesignEditor.inputValue();
  const savedGameDesign = `${originalGameDesign}\n<!-- game document native smoke -->\n`;
  await gameDesignEditor.fill(savedGameDesign);
  for (const [mode, label] of [["story", "小说"], ["drama", "短剧"], ["video", "视频"]] as const) {
    await selectWorkbenchMode(gameStudio, label);
    await assertActiveWorkbench(page, mode);
    await selectWorkbenchMode(page, "游戏");
    await assertActiveWorkbench(page, "game");
    await gameTabs.getByRole("tab", { name: "文稿", exact: true }).click();
    await gameDesignButton.click();
    if (!await gameDesignEditor.isVisible()) await gameStudio.getByRole("button", { name: "编辑文稿", exact: true }).click();
    if (await gameDesignEditor.inputValue() !== savedGameDesign) throw new Error(`Game document draft was lost after visiting ${label}.`);
  }
  const saveGameDocument = gameStudio.getByRole("button", { name: "保存文稿", exact: true });
  await saveGameDocument.click();
  await gameStudio.getByText("本地草稿 · 尚未保存", { exact: true }).waitFor({ state: "detached", timeout: 10_000 });
  if (await readFile(join(world.storyRoot, gameDesignPath), "utf8") !== savedGameDesign) throw new Error("Game document save did not reach the project file.");

  const gameDesignUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(s.gameSession)}&path=${encodeURIComponent(gameDesignPath)}`;
  const conflictGameDesignResponse = await dshFetch(gameDesignUrl);
  const conflictGameDesign = await conflictGameDesignResponse.json() as { readonly content?: string; readonly version?: string };
  if (!conflictGameDesignResponse.ok || conflictGameDesign.version === undefined) throw new Error("Could not prepare game document conflict fixture.");
  await gameDesignEditor.fill(`${savedGameDesign}\n本地冲突草稿\n`);
  const externalGameDesign = `${savedGameDesign}\n磁盘并发修改\n`;
  const externalGameDesignResponse = await dshFetch(gameDesignUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: externalGameDesign, baseVersion: conflictGameDesign.version })
  });
  const externalGameDesignPayload = await externalGameDesignResponse.json() as { readonly version?: string };
  if (!externalGameDesignResponse.ok || externalGameDesignPayload.version === undefined) throw new Error("Could not stage a concurrent game document update.");
  await gameStudio.getByRole("button", { name: "保存文稿", exact: true }).click();
  const gameConflict = gameStudio.getByRole("alert").filter({ hasText: gameDesignPath });
  await gameConflict.waitFor({ state: "visible", timeout: 10_000 });
  await gameConflict.getByRole("button", { name: "载入磁盘版本", exact: true }).click();
  await gameConflict.getByRole("button", { name: "确认覆盖本地草稿", exact: true }).click();
  if (await gameDesignEditor.inputValue() !== externalGameDesign) throw new Error("Game document conflict resolution did not use the authoritative disk version.");
  const restoredGameDesignResponse = await dshFetch(gameDesignUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: originalGameDesign, baseVersion: externalGameDesignPayload.version })
  });
  if (!restoredGameDesignResponse.ok) throw new Error("Could not restore the game document conflict fixture.");

  await gameTabs.getByRole("tab", { name: "试玩", exact: true }).click();
  if (await generatedIframe.getAttribute("data-e2e-instance") !== "generated-preserved") {
    throw new Error("Preview/Canvas/Document switching remounted the generated game iframe.");
  }
  await requireGeneratedInput("after Preview/Design restoration");
  const generatedBrowserFrame = page.frames().find((frame) => frame.url().includes("/oh-story/game-preview/"));
  if (generatedBrowserFrame === undefined) throw new Error("Generated workspace game frame was not attached.");
  const previewEscapeBlocked = await generatedBrowserFrame.evaluate(async (sessionId) => {
    try {
      await fetch(`/api/oh-story/workspace?sessionId=${encodeURIComponent(sessionId)}`);
      return false;
    } catch { return true; }
  }, s.gameSession);
  if (!previewEscapeBlocked) throw new Error("Generated game CSP allowed access to the workspace API outside its preview asset prefix.");
  await selectPopoverOption(projectSelect, altGameId);
  if (await projectSelect.getAttribute("data-value") !== altGameId) {
    throw new Error("Game Studio did not select the second workspace game.");
  }
  await gameTabs.getByRole("tab", { name: "文稿", exact: true }).click();
  const altBriefPath = `game-adaptations/${altGameId}/PRODUCT_BRIEF.md`;
  await gameDocuments.getByRole("button", { name: altBriefPath, exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  if (await gameDocuments.getByRole("button", { name: gameDesignPath, exact: true }).count() !== 0) {
    throw new Error("Switching game projects leaked generated-project documents into the second game.");
  }
  await gameTabs.getByRole("tab", { name: "试玩", exact: true }).click();
  const gameFrame = page.frameLocator(`iframe[title="《${altGameTitle}》可试玩预览"]`);
  const startGame = gameFrame.locator("#start:enabled");
  await startGame.waitFor({ state: "visible", timeout: 30_000 });
  const gameScroller = page.locator(WORKBENCH_SCROLLER);
  const gameChat = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`);
  const expandGameChat = gameStudio.getByRole("button", { name: "展开原生 Chat", exact: true });
  if (await expandGameChat.isVisible()) await expandGameChat.click();
  await gameStudio.getByRole("button", { name: "收起原生 Chat", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  const [studioBox, gameChatBox] = await Promise.all([gameStudio.boundingBox(), gameChat.boundingBox()]);
  if (studioBox === null || gameChatBox === null
    || await gameScroller.getAttribute("data-oh-story-workbench") !== "game"
    || studioBox.x + studioBox.width > gameChatBox.x + 1
    || studioBox.width <= gameChatBox.width) {
    throw new Error(`Game Studio did not render as preview-left/chat-right: ${JSON.stringify({ studioBox, gameChatBox })}`);
  }
  await prepareDemoSurface(page);
  await captureGameEvidence(page, "game-studio-title");
  await captureDemoFrame(page, "game", 1);
  // Let the cross-origin preview iframe commit a painted frame after returning from hidden before clicking inside it.
  await startGame.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(); }); });
  }));
  await startGame.click();
  // A real game's quick-save goes through the sandboxed preview's localStorage.
  const gameOpening = gameFrame.locator("#text");
  await gameOpening.filter({ hasText: "第一幕" }).waitFor({ state: "visible", timeout: 10_000 });
  await gameFrame.getByRole("button", { name: "快存", exact: true }).click();
  await gameOpening.click();
  await gameOpening.click();
  await gameOpening.filter({ hasText: "第三幕" }).waitFor({ state: "visible", timeout: 10_000 });
  await gameFrame.getByRole("button", { name: "快读", exact: true }).click();
  await gameOpening.filter({ hasText: "第一幕" }).waitFor({ state: "visible", timeout: 10_000 });
  const gameIframe = page.locator(`iframe[title="《${altGameTitle}》可试玩预览"]`);
  await gameIframe.evaluate((element) => { element.setAttribute("data-e2e-instance", "alt-game-preserved"); });
  const focusHint = gameStudio.getByText("点一下画面即可操作", { exact: true });
  await focusHint.waitFor({ state: "detached", timeout: 10_000 });
  await captureGameEvidence(page, "game-studio-playable");
  await captureDemoFrame(page, "game", 2);
  await gameTabs.getByRole("tab", { name: "文稿", exact: true }).click();
  await gameStudio.locator(".oh-game-documents").waitFor({ state: "visible", timeout: 10_000 });
  await captureGameEvidence(page, "game-studio-design");
  await captureDemoFrame(page, "game", 3);
  await gameTabs.getByRole("tab", { name: "试玩", exact: true }).click();
  if (await gameIframe.getAttribute("data-e2e-instance") !== "alt-game-preserved") {
    throw new Error("Preview/Design switching remounted the second game's iframe.");
  }
  await gameOpening.waitFor({ state: "visible", timeout: 10_000 });
  const fullscreenButton = gameStudio.getByRole("button", { name: "全屏试玩", exact: true });
  await fullscreenButton.click();
  await page.waitForFunction(() => document.fullscreenElement?.classList.contains("oh-game-preview-shell") === true);
  await page.evaluate(async () => { await document.exitFullscreen(); });
  await page.waitForFunction(() => document.fullscreenElement === null);
  await assertElementFocused(fullscreenButton, "Exiting fullscreen did not restore focus to the fullscreen control.");
  await focusHint.waitFor({ state: "visible", timeout: 10_000 });
  // 对话 is behind a fullscreen game: discussing it leaves fullscreen and hands the focus to the Composer.
  await fullscreenButton.click();
  await page.waitForFunction(() => document.fullscreenElement !== null);
  await gameStudio.getByRole("button", { name: "讨论试玩", exact: true }).click();
  await page.waitForFunction(() => document.fullscreenElement === null);
  await page.waitForFunction((seat) => {
    const composer = document.querySelector(`${seat} textarea, ${seat} [contenteditable="true"]`);
    const text = composer instanceof HTMLTextAreaElement ? composer.value : composer?.textContent;
    return composer !== null && composer === document.activeElement && text?.includes("我刚试玩了") === true;
  }, COMPOSER_SEAT, { timeout: 10_000 });
  await clearComposer(gameComposer);

  await resizeTo(page, { width: 500, height: 900 });
  await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === "compact");
  const compactGameTabs = page.getByRole("group", { name: "窄屏游戏工作台" });
  await compactGameTabs.waitFor({ state: "visible", timeout: 10_000 });
  const compactStudioTab = compactGameTabs.getByRole("button", { name: "制作", exact: true });
  const compactChatTab = compactGameTabs.getByRole("button", { name: "对话", exact: true });
  // Discussing the game above left 对话 as the narrow pane.
  await compactStudioTab.click();
  const compactAria = await compactSwitchContract(page, compactStudioTab, compactChatTab);
  const compactGameOverflow = await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - document.documentElement.clientWidth);
  const compactGameBoxes = await Promise.all([
    gameStudio.boundingBox(),
    gameStudio.locator(".oh-game-toolbar").boundingBox(),
    projectSelect.boundingBox(),
    gameTabs.boundingBox(),
    compactGameTabs.boundingBox()
  ]);
  if (!compactSwitchHolds(compactAria) || compactGameOverflow > 1 || compactGameBoxes.some((box) => box === null)
    || compactGameBoxes.some((box) => box !== null && (box.x < -1 || box.x + box.width > 501))) {
    throw new Error(`500px Game Studio clipped controls or broke its tab contract: ${JSON.stringify({ compactAria, compactGameOverflow, compactGameBoxes })}`);
  }
  if (await gameStudio.locator(".oh-game-chat-toggle").isVisible()) throw new Error("500px Game Studio repeated the 制作/对话 switch with a Chat button.");
  const [, compactGameToolbar, compactGameProject, compactGameViews] = compactGameBoxes;
  if (!compactGameToolbar || !compactGameProject || !compactGameViews || compactGameToolbar.height > 100 || Math.abs(compactGameProject.y + compactGameProject.height / 2 - compactGameViews.y - compactGameViews.height / 2) > 4) {
    throw new Error(`500px Game Studio stacked its project and view controls: ${JSON.stringify(compactGameBoxes)}`);
  }
  const compactGameModeTabs = workbenchSwitcher(gameStudio);
  const compactSwitcher = await compactGameTabs.boundingBox();
  const compactModes = await compactGameModeTabs.boundingBox();
  if (compactSwitcher === null || compactModes === null || compactModes.x + compactModes.width > compactSwitcher.x) throw new Error("500px workbench tabs ran under the 制作/对话 switch.");
  await gameTabs.getByRole("tab", { name: "文稿", exact: true }).click();
  const documentPicker = gameStudio.getByRole("combobox", { name: "选择游戏创作文稿", exact: true });
  await selectPopoverOption(documentPicker, altBriefPath);
  await gameStudio.getByRole("heading", { name: "我们想做的游戏", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  if (await gameDocuments.isVisible()) throw new Error("500px Game documents kept the file list beside the text.");
  await gameTabs.getByRole("tab", { name: "试玩", exact: true }).click();
  await compactChatTab.click();
  const composer = page.locator(`${COMPOSER_SEAT} textarea, ${COMPOSER_SEAT} [contenteditable="true"]`).first();
  await composer.waitFor({ state: "visible", timeout: 10_000 });
  await composer.fill("窄屏对话草稿");
  if (!await composer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value === "窄屏对话草稿" : element.textContent === "窄屏对话草稿")) {
    throw new Error("500px Game Studio Chat pane did not accept Composer input.");
  }
  await compactStudioTab.click();
  await gameStudio.waitFor({ state: "visible", timeout: 10_000 });
  await compactChatTab.click();
  if (!await composer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value === "窄屏对话草稿" : element.textContent === "窄屏对话草稿")) {
    throw new Error("500px 制作/对话 switching lost the Composer draft.");
  }
  await clearComposer(composer);
  await compactStudioTab.click();
  await gameStudio.waitFor({ state: "visible", timeout: 10_000 });
  if (await gameIframe.getAttribute("data-e2e-instance") !== "alt-game-preserved"
    || await nativeGameChat.getAttribute("data-game-native-smoke") !== "persistent") {
    throw new Error("Compact Studio/Chat switching remounted the game iframe or native Chat.");
  }
  await gameOpening.waitFor({ state: "visible", timeout: 10_000 });
  await captureGameEvidence(page, "game-studio-compact");
  await resizeTo(page, { width: 1_440, height: 900 });
  await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === "wide");
  await selectWorkbenchMode(gameStudio, "小说");
  await storyTree.waitFor({ state: "visible", timeout: 10_000 });
  await selectWorkbenchMode(page, "游戏");
  await gameStudio.waitFor({ state: "visible", timeout: 10_000 });
  if (await gameIframe.getAttribute("data-e2e-instance") !== "alt-game-preserved"
    || await nativeGameChat.getAttribute("data-game-native-smoke") !== "persistent") {
    throw new Error("Novel/Game switching remounted the active game iframe or native Chat.");
  }
  await gameOpening.waitFor({ state: "visible", timeout: 10_000 });
  if (!world.useRealDeepSeek) {
    await selectPopoverOption(projectSelect, generatedGameId);
    await generatedFrame.getByRole("button", { name: "试玩成功", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    await generatedFrame.locator("#play:enabled").waitFor({ state: "visible", timeout: 10_000 });
    await Promise.all([
      page.evaluate(() => new Promise<void>((accept) => { requestAnimationFrame(() => { requestAnimationFrame(() => { accept(); }); }); })),
      generatedFrame.locator("#play:enabled").evaluate(() => new Promise<void>((accept) => { requestAnimationFrame(() => { requestAnimationFrame(() => { accept(); }); }); }))
    ]);
    // Selecting a different project intentionally creates a fresh iframe.
    // Diagnose this click against that instance, not the discarded first one.
    await generatedIframe.evaluate((element) => {
      element.setAttribute("data-e2e-instance", "generated-return-input");
      element.closest("[data-oh-story-session-slot]")?.setAttribute("data-e2e-anchor", "game-return-input");
      element.closest(".oh-story-split-surface")?.setAttribute("data-e2e-surface", "game-return-input");
    });
    await settleLayout(page);
    inputBeforeClick = await generatedInputState();
    await generatedFrame.getByRole("button", { name: "试玩成功", exact: true }).click();
    await requireGeneratedInput("after returning from the second game");
    await generatedIframe.evaluate((element) => { element.setAttribute("data-e2e-instance", "new-build-preserved"); });
    inputBeforeClick = await generatedInputState();
    const beforeGameUpdate = await latestSeq(origin, s.gameSession);
    await promptSession(origin, s.gameSession, gameUpdatePrompt);
    await waitForCompletedTurn(origin, s.gameSession, beforeGameUpdate, world.turnTimeout);
    await page.getByText("新版本已就绪 · 由你决定何时载入", { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
    if (await generatedIframe.getAttribute("data-e2e-instance") !== "new-build-preserved") {
      throw new Error("A newly built preview silently remounted after the game iframe lost focus.");
    }
    await requireGeneratedInput("after pending build completion");
    await gameStudio.getByRole("button", { name: "载入新版本", exact: true }).click();
    await generatedFrame.getByRole("button", { name: "试玩成功", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    if (await generatedIframe.getAttribute("data-e2e-instance") !== null) {
      throw new Error("Explicit new-version loading did not replace the generated game iframe.");
    }
  }
});
