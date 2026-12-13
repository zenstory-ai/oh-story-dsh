/** Video Studio: preview versions, narration editing, canvas, pending builds and compact layout. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { dshFetch } from "../../native-dsh-helpers.js";
import { COMPOSER_SEAT } from "../../../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { latestSeq, promptSession, waitForCompletedTurn } from "../api.js";
import {
  CHAT_FLOW_ROW_SELECTOR,
  WORKBENCH_SCROLLER,
  WORKBENCH_SESSION_SLOT,
  assertActiveWorkbench,
  captureDemoFrame,
  compactSwitchContract,
  compactSwitchHolds,
  prepareDemoSurface,
  resizeTo,
  selectSession,
  settleLayout
} from "../browser.js";
import {
  gameSessionTitle,
  videoSessionTitle,
  videoUpdatePath,
  videoUpdatePrompt
} from "../fixtures.js";
import { browserScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const videoScenario = browserScenario<SmokeWorld>("video", async (world, scope) => {
  const { origin } = world;
  const s = await world.sessions();
  const page = await scope.open();
  const storyTree = page.getByRole("navigation", { name: "小说项目文件" });
  // The correctness pass reaches Video Studio from the game Session; demo capture gives it its own.
  await selectSession(page, s.storyWorkspace.title, s.videoSession === undefined ? gameSessionTitle : videoSessionTitle);
  await page.getByRole("tablist", { name: "创作工作台" }).getByRole("tab", { name: "视频", exact: true }).click();
  const videoStudio = page.locator(".oh-video-studio");
  await videoStudio.waitFor({ state: "visible", timeout: 10_000 });
  const videoProject = videoStudio.getByRole("combobox", { name: "视频项目", exact: true });
  const videoProjectValues = await videoProject.locator("option").evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  if (await videoProject.inputValue() !== "smoke-recap" || !videoProjectValues.includes("smoke-recap") || !videoProjectValues.includes("smoke-recap-alt")) {
    throw new Error(`Video Studio did not discover the manifest-driven smoke project: ${JSON.stringify(videoProjectValues)}`);
  }
  const videoTabs = videoStudio.getByRole("tablist", { name: "视频工作台", exact: true });
  for (const label of ["预览", "创作画布", "文稿"]) {
    if (await videoTabs.getByRole("tab", { name: label, exact: true }).count() !== 1) throw new Error(`Video Studio missed ${label}.`);
  }
  const videoChatToggle = videoStudio.getByRole("button", { name: "Chat", exact: true });
  if (await videoChatToggle.getAttribute("aria-expanded") !== "false") throw new Error("Video Studio did not start with Chat collapsed.");
  const recapPlayer = videoStudio.locator(".oh-video-player-stage > video");
  await recapPlayer.waitFor({ state: "visible", timeout: 10_000 });
  await page.waitForFunction(() => (document.querySelector(".oh-video-studio video") as HTMLVideoElement | null)?.readyState !== 0);
  if (await page.locator(WORKBENCH_SCROLLER).getAttribute("data-oh-story-workbench") !== "video") throw new Error("Video Studio did not claim the native conversation layout.");
  await prepareDemoSurface(page);
  await captureDemoFrame(page, "video", 1);
  if (await videoStudio.getByText(/视频解说|段落概览|在画布里看故事|讨论这一段|边看画面|文稿用于定位|完整文稿|已载入/u).count() !== 0 || await videoStudio.locator(".oh-video-player-caption").count() !== 0) {
    throw new Error("Video preview kept a removed heading, information bar or explanatory line.");
  }
  for (const label of ["解说稿", "讨论当前画面", "全屏预览", "制作详情"]) {
    if (!await videoStudio.getByRole("button", { name: label, exact: true }).isVisible()) throw new Error(`Video preview lost its ${label} action.`);
  }
  if (!await videoStudio.getByRole("link", { name: "导出视频", exact: true }).isVisible()) throw new Error("Video preview lost its export action.");
  const scriptToggle = videoStudio.getByRole("button", { name: "解说稿", exact: true });
  const scriptPanel = videoStudio.getByRole("complementary", { name: "分段解说稿", exact: true });
  await scriptToggle.click();
  await scriptPanel.waitFor({ state: "hidden", timeout: 10_000 });
  await scriptToggle.click();
  await scriptPanel.waitFor({ state: "visible", timeout: 10_000 });
  const versionTabs = videoStudio.getByRole("tablist", { name: "预览版本", exact: true });
  for (const label of ["原片", "剪后片", "成片"]) {
    if (await versionTabs.getByRole("tab", { name: label, exact: true }).count() !== 1) throw new Error(`Video Studio missed ${label}.`);
  }

  const videoSegment = videoStudio.locator("article.oh-video-script-segment[data-segment-id]").first();
  await videoSegment.waitFor({ state: "visible", timeout: 10_000 });
  if (!await videoSegment.getByText("视频工作台烟测", { exact: true }).isVisible()
    || !await videoSegment.getByText("输出 00:00–00:02", { exact: true }).isVisible()) {
    throw new Error("Video Studio did not project the authoritative narration onto the output clock.");
  }
  await videoSegment.getByRole("button", { name: "原片 00:02–00:04", exact: true }).click();
  await page.waitForFunction(() => {
    const element = document.querySelector(".oh-video-studio video") as HTMLVideoElement | null;
    return element !== null && element.readyState >= 2 && !element.seeking && element.paused && Math.abs(element.currentTime - 2) < 0.2;
  });
  if (await versionTabs.getByRole("tab", { name: "原片", exact: true }).getAttribute("aria-selected") !== "true") {
    throw new Error("Source-time navigation did not load the source preview.");
  }
  await videoStudio.locator(".oh-video-player-caption").getByText("核对 00:02–00:04", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  if (await videoStudio.getByRole("button", { name: "讨论这一段", exact: true }).count() !== 0 || await videoStudio.getByText("正在核对这段解说").count() !== 0) {
    throw new Error("Locating a segment brought back the removed current-segment bar.");
  }
  await videoSegment.locator("button.oh-video-segment-jump").click();
  await page.waitForFunction(() => {
    const element = document.querySelector(".oh-video-studio video") as HTMLVideoElement | null;
    return element !== null && element.readyState >= 2 && !element.seeking && element.paused && element.currentTime < 0.2;
  });
  if (await versionTabs.getByRole("tab", { name: "成片", exact: true }).getAttribute("aria-selected") !== "true") {
    throw new Error("Output-time navigation did not return to the final preview.");
  }

  await recapPlayer.evaluate((element) => {
    element.setAttribute("data-video-native-smoke", "tabs-preserved");
    const video = element as HTMLVideoElement; video.currentTime = 0.75; video.pause();
  });
  await page.waitForFunction(() => {
    const element = document.querySelector(".oh-video-player-stage > video") as HTMLVideoElement | null;
    return element !== null && element.readyState >= 2 && !element.seeking && Math.abs(element.currentTime - 0.75) < 0.2;
  });
  await videoTabs.getByRole("tab", { name: "创作画布", exact: true }).click();
  const videoCanvas = videoStudio.getByRole("application", { name: "视频创作无限画布视野" });
  await videoCanvas.waitFor({ state: "visible", timeout: 10_000 });
  const canvasPlayerState = {
    marker: await recapPlayer.getAttribute("data-video-native-smoke"),
    time: await recapPlayer.evaluate((element) => (element as HTMLVideoElement).currentTime),
    source: await recapPlayer.getAttribute("src")
  };
  if (canvasPlayerState.marker !== "tabs-preserved" || Math.abs(canvasPlayerState.time - 0.75) > 0.2) {
    throw new Error(`Preview/Canvas switching remounted or reset the video element: ${JSON.stringify(canvasPlayerState)}`);
  }
  const videoCanvasNodes = videoCanvas.locator("article.oh-game-canvas-node");
  if (await videoCanvasNodes.count() !== 4) throw new Error(`Video canvas did not project its four evidence-backed nodes: ${String(await videoCanvasNodes.count())}.`);
  const narrationNode = videoCanvasNodes.filter({ hasText: "解说第 1 段" });
  await narrationNode.waitFor({ state: "visible", timeout: 10_000 });
  const narrationNodeBox = await narrationNode.boundingBox();
  if (narrationNodeBox === null) throw new Error("Video narration node could not be dragged.");
  const narrationLeftBefore = await narrationNode.evaluate((element) => (element as HTMLElement).style.left);
  await page.mouse.move(narrationNodeBox.x + 24, narrationNodeBox.y + 24);
  await page.mouse.down();
  await page.mouse.move(narrationNodeBox.x + 104, narrationNodeBox.y + 64, { steps: 4 });
  await page.mouse.up();
  const narrationLeftAfter = await narrationNode.evaluate((element) => (element as HTMLElement).style.left);
  if (narrationLeftAfter === narrationLeftBefore) throw new Error("Pointer dragging did not move the video canvas node.");
  await captureDemoFrame(page, "video", 2);

  await videoProject.selectOption("smoke-recap-alt");
  await page.waitForFunction(() => (document.querySelector('.oh-video-studio select[aria-label="视频项目"]') as HTMLSelectElement | null)?.value === "smoke-recap-alt");
  const alternateNarrationNode = videoCanvas.locator("article.oh-game-canvas-node").filter({ hasText: "解说第 1 段" });
  await alternateNarrationNode.waitFor({ state: "visible", timeout: 10_000 });
  if (await alternateNarrationNode.evaluate((element) => (element as HTMLElement).style.left) === narrationLeftAfter) {
    throw new Error("Video canvas positions leaked into another project.");
  }
  await videoProject.selectOption("smoke-recap");
  await narrationNode.waitFor({ state: "visible", timeout: 10_000 });
  if (await narrationNode.evaluate((element) => (element as HTMLElement).style.left) !== narrationLeftAfter) {
    throw new Error("Video canvas did not restore the project's own node positions.");
  }
  // Changing projects deliberately remounts VideoWorkspace. Establish a new
  // baseline before checking that tabs within this project preserve its player.
  await recapPlayer.evaluate((element) => {
    element.setAttribute("data-video-native-smoke", "tabs-preserved");
    const video = element as HTMLVideoElement; video.currentTime = 0.75; video.pause();
  });
  await page.waitForFunction(() => {
    const element = document.querySelector(".oh-video-player-stage > video") as HTMLVideoElement | null;
    return element !== null && element.readyState >= 2 && !element.seeking && Math.abs(element.currentTime - 0.75) < 0.2;
  });

  await videoTabs.getByRole("tab", { name: "文稿", exact: true }).click();
  const videoDocuments = videoStudio.getByRole("navigation", { name: "视频创作文稿" });
  await videoDocuments.waitFor({ state: "visible", timeout: 10_000 });
  const documentPlayerState = {
    marker: await recapPlayer.getAttribute("data-video-native-smoke"),
    time: await recapPlayer.evaluate((element) => (element as HTMLVideoElement).currentTime),
    source: await recapPlayer.getAttribute("src")
  };
  if (documentPlayerState.marker !== "tabs-preserved" || Math.abs(documentPlayerState.time - 0.75) > 0.2) {
    throw new Error(`Preview/Canvas/Documents switching remounted or reset the video element: ${JSON.stringify(documentPlayerState)}`);
  }
  await videoDocuments.getByRole("button", { name: /^解说稿(?:\s*尚未保存)?$/u }).click();
  await videoStudio.getByRole("button", { name: "编辑解说", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  await videoStudio.getByRole("button", { name: "编辑解说", exact: true }).click();
  const narrationEditor = videoStudio.getByRole("textbox", { name: "第 1 段解说", exact: true });
  await narrationEditor.waitFor({ state: "visible", timeout: 10_000 });
  const narrationPath = "video-recaps/smoke-recap/work/narration.json";
  const narrationFile = join(world.storyRoot, narrationPath);
  const originalNarrationContent = await readFile(narrationFile, "utf8");
  const originalNarration = JSON.parse(originalNarrationContent) as readonly Record<string, unknown>[];
  await narrationEditor.fill("视频工作台烟测改稿");
  for (const [mode, label] of [["story", "小说"], ["drama", "短剧"], ["game", "游戏"]] as const) {
    await videoStudio.getByRole("tab", { name: label, exact: true }).click();
    await assertActiveWorkbench(page, mode);
    await page.getByRole("tablist", { name: "创作工作台", exact: true }).getByRole("tab", { name: "视频", exact: true }).click();
    await assertActiveWorkbench(page, "video");
    await videoTabs.getByRole("tab", { name: "文稿", exact: true }).click();
    await videoDocuments.getByRole("button", { name: /^解说稿(?:\s*尚未保存)?$/u }).click();
    if (!await narrationEditor.isVisible()) await videoStudio.getByRole("button", { name: "编辑解说", exact: true }).click();
    if (await narrationEditor.inputValue() !== "视频工作台烟测改稿") throw new Error(`Video document draft was lost after visiting ${label}.`);
  }
  await videoStudio.getByRole("button", { name: "保存文稿", exact: true }).click();
  await videoStudio.getByText("改稿草稿 · 尚未保存", { exact: true }).waitFor({ state: "detached", timeout: 10_000 });
  const savedNarration = JSON.parse(await readFile(narrationFile, "utf8")) as readonly Record<string, unknown>[];
  if (savedNarration[0]?.narration !== "视频工作台烟测改稿"
    || JSON.stringify({ ...savedNarration[0], narration: originalNarration[0]?.narration }) !== JSON.stringify(originalNarration[0])) {
    throw new Error(`Narration editing changed timing or metadata: ${JSON.stringify(savedNarration)}`);
  }

  const activeVideoSessionId = s.videoSession ?? s.gameSession;
  const narrationUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(activeVideoSessionId)}&path=${encodeURIComponent(narrationPath)}`;
  const narrationConflictBaseResponse = await dshFetch(narrationUrl);
  const narrationConflictBase = await narrationConflictBaseResponse.json() as { readonly content?: string; readonly version?: string };
  if (!narrationConflictBaseResponse.ok || narrationConflictBase.content === undefined || narrationConflictBase.version === undefined) throw new Error("Could not prepare video narration conflict fixture.");
  await narrationEditor.fill("本地视频冲突草稿");
  const externalNarration = JSON.parse(narrationConflictBase.content) as Record<string, unknown>[];
  externalNarration[0] = { ...externalNarration[0], narration: "磁盘并发视频改稿" };
  const externalNarrationContent = `${JSON.stringify(externalNarration, null, 2)}\n`;
  const externalNarrationResponse = await dshFetch(narrationUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: externalNarrationContent, baseVersion: narrationConflictBase.version })
  });
  const externalNarrationPayload = await externalNarrationResponse.json() as { readonly version?: string };
  if (!externalNarrationResponse.ok || externalNarrationPayload.version === undefined) throw new Error("Could not stage a concurrent video narration update.");
  await videoStudio.getByRole("button", { name: "保存文稿", exact: true }).click();
  const narrationConflict = videoStudio.getByRole("alert").filter({ hasText: narrationPath });
  await narrationConflict.waitFor({ state: "visible", timeout: 10_000 });
  await narrationConflict.getByRole("button", { name: "载入磁盘版本", exact: true }).click();
  await narrationConflict.getByRole("button", { name: "确认覆盖本地草稿", exact: true }).click();
  if (await narrationEditor.inputValue() !== "磁盘并发视频改稿") throw new Error("Narration conflict resolution did not load the authoritative disk version.");
  const externalNarrationRow = JSON.parse(await readFile(narrationFile, "utf8")) as readonly Record<string, unknown>[];
  if (JSON.stringify({ ...externalNarrationRow[0], narration: originalNarration[0]?.narration }) !== JSON.stringify(originalNarration[0])) {
    throw new Error("Concurrent narration update did not preserve unknown metadata.");
  }
  const restoreNarration = await dshFetch(narrationUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: originalNarrationContent, baseVersion: externalNarrationPayload.version })
  });
  if (!restoreNarration.ok) throw new Error("Could not restore the video narration conflict fixture.");
  await captureDemoFrame(page, "video", 3);

  await videoTabs.getByRole("tab", { name: "预览", exact: true }).click();
  if (await recapPlayer.getAttribute("data-video-native-smoke") !== "tabs-preserved") throw new Error("Returning to Preview replaced the loaded video.");
  await videoChatToggle.click();
  const nativeVideoChat = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`).first();
  await nativeVideoChat.waitFor({ state: "visible", timeout: 10_000 });
  const videoComposer = page.locator(`${COMPOSER_SEAT} textarea, ${COMPOSER_SEAT} [contenteditable="true"]`).first();
  await videoComposer.fill("先保留这段视频讨论草稿");
  await videoChatToggle.click();
  await videoSegment.getByRole("button", { name: "讨论第 1 段", exact: true }).click();
  await nativeVideoChat.waitFor({ state: "visible", timeout: 10_000 });
  const retainedVideoDraft = await videoComposer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent);
  if (retainedVideoDraft !== "先保留这段视频讨论草稿") throw new Error("Continuing a video segment in Chat overwrote the user's existing draft.");
  const retainedVideoContext = page.getByRole("complementary", { name: "带到 Chat 的讨论内容", exact: true });
  await retainedVideoContext.waitFor({ state: "visible", timeout: 10_000 });
  await retainedVideoContext.getByRole("button", { name: "关闭讨论内容", exact: true }).click();
  await videoComposer.fill("");
  await videoChatToggle.click();

  await recapPlayer.evaluate((element) => {
    element.setAttribute("data-video-native-smoke", "pending-preserved");
    const video = element as HTMLVideoElement; video.currentTime = 0.65; video.pause();
  });
  await page.waitForFunction(() => {
    const element = document.querySelector(".oh-video-player-stage > video") as HTMLVideoElement | null;
    return element !== null && element.readyState >= 2 && !element.seeking && Math.abs(element.currentTime - 0.65) < 0.2;
  });
  if (!world.useRealDeepSeek) {
    const assemblyUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(activeVideoSessionId)}&path=${encodeURIComponent(videoUpdatePath)}`;
    const assemblyBaseResponse = await dshFetch(assemblyUrl);
    const assemblyBase = await assemblyBaseResponse.json() as { readonly content?: string; readonly version?: string };
    if (!assemblyBaseResponse.ok || assemblyBase.content === undefined || assemblyBase.version === undefined) throw new Error("Could not prepare the pending video version fixture.");
    const stagedAssemblyResponse = await dshFetch(assemblyUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: assemblyBase.content.replace("recap_smoke.mp4", "recap_smoke_v2.mp4"), baseVersion: assemblyBase.version })
    });
    if (!stagedAssemblyResponse.ok) throw new Error(`Could not stage the pending video version: ${String(stagedAssemblyResponse.status)}.`);
    const beforeVideoUpdate = await latestSeq(origin, activeVideoSessionId);
    await promptSession(origin, activeVideoSessionId, videoUpdatePrompt);
    await waitForCompletedTurn(origin, activeVideoSessionId, beforeVideoUpdate, world.turnTimeout);
    const tabAfterVideoUpdate = await videoTabs.getByRole("tab", { selected: true }).allTextContents();
    const playerAfterVideoUpdate = {
      marker: await recapPlayer.getAttribute("data-video-native-smoke"),
      time: await recapPlayer.evaluate((element) => (element as HTMLVideoElement).currentTime),
      source: await recapPlayer.getAttribute("src")
    };
    const updatedAssemblyResponse = await dshFetch(assemblyUrl);
    const updatedAssembly = await updatedAssemblyResponse.json() as { readonly content?: string };
    const updatedWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(activeVideoSessionId)}`);
    const updatedWorkspace = await updatedWorkspaceResponse.json() as { readonly videos?: readonly { readonly id: string; readonly previews: readonly { readonly role: string; readonly path: string }[] }[] };
    const updatedFinal = updatedWorkspace.videos?.find((item) => item.id === "smoke-recap")?.previews.find((item) => item.role === "final");
    if (!updatedAssemblyResponse.ok || !updatedAssembly.content?.includes("recap_smoke_v2.mp4")
      || !updatedWorkspaceResponse.ok || updatedFinal?.path !== "video-recaps/smoke-recap/outputs/recap_smoke_v2.mp4") {
      throw new Error(`Video update did not reach the authoritative project: ${JSON.stringify({ tabAfterVideoUpdate, playerAfterVideoUpdate, updatedAssembly, updatedFinal })}`);
    }
    if (JSON.stringify(tabAfterVideoUpdate) !== JSON.stringify(["预览"])) {
      throw new Error(`A video build preempted the active workspace tab: ${JSON.stringify({ tabAfterVideoUpdate, playerAfterVideoUpdate })}`);
    }
    await videoStudio.getByText("新版本已准备好", { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
    const oldVideoSource = await recapPlayer.getAttribute("src") ?? "";
    if (!oldVideoSource.includes("recap_smoke.mp4") || oldVideoSource.includes("recap_smoke_v2.mp4")
      || await recapPlayer.getAttribute("data-video-native-smoke") !== "pending-preserved"
      || Math.abs(await recapPlayer.evaluate((element) => (element as HTMLVideoElement).currentTime) - 0.65) > 0.2) {
      throw new Error("A pending video build replaced or reset the loaded player before explicit consent.");
    }
    await videoStudio.getByRole("button", { name: "载入新版本", exact: true }).click();
    await page.waitForFunction(() => ((document.querySelector(".oh-video-studio video") as HTMLVideoElement | null)?.src ?? "").includes("recap_smoke_v2.mp4"));
    if (await recapPlayer.getAttribute("data-video-native-smoke") !== null) throw new Error("Explicit video version loading did not replace the old player DOM.");
  }

  await recapPlayer.evaluate((element) => { element.setAttribute("data-video-native-smoke", "compact-preserved"); });
  await resizeTo(page, { width: 500, height: 900 });
  await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === "compact");
  const compactVideoTabs = page.getByRole("group", { name: "窄屏视频工作台" });
  await compactVideoTabs.waitFor({ state: "visible", timeout: 10_000 });
  const compactVideoStudioTab = compactVideoTabs.getByRole("button", { name: "制作", exact: true });
  const compactVideoChatTab = compactVideoTabs.getByRole("button", { name: "对话", exact: true });
  const compactVideoAria = await compactSwitchContract(page, compactVideoStudioTab, compactVideoChatTab);
  const compactVideoOverflow = await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - document.documentElement.clientWidth);
  const compactVideoBoxes = await Promise.all([videoStudio.boundingBox(), videoStudio.locator(".oh-video-toolbar").boundingBox(), videoProject.boundingBox(), videoTabs.boundingBox(), compactVideoTabs.boundingBox()]);
  if (!compactSwitchHolds(compactVideoAria) || compactVideoOverflow > 1 || compactVideoBoxes.some((box) => box === null)
    || compactVideoBoxes.some((box) => box !== null && (box.x < -1 || box.x + box.width > 501))) {
    throw new Error(`500px Video Studio clipped controls or broke its tab contract: ${JSON.stringify({ compactVideoAria, compactVideoOverflow, compactVideoBoxes })}`);
  }
  if (await videoChatToggle.isVisible()) throw new Error("500px Video Studio repeated the 制作/对话 switch with a Chat button.");
  const [, compactVideoToolbar, compactVideoProject, compactVideoViews] = compactVideoBoxes;
  if (!compactVideoToolbar || !compactVideoProject || !compactVideoViews || compactVideoToolbar.height > 110 || Math.abs(compactVideoProject.y + compactVideoProject.height / 2 - compactVideoViews.y - compactVideoViews.height / 2) > 4) {
    throw new Error(`500px Video Studio stacked its project and view controls: ${JSON.stringify(compactVideoBoxes)}`);
  }
  await compactVideoChatTab.focus();
  await compactVideoChatTab.press("Enter");
  await videoComposer.waitFor({ state: "visible", timeout: 10_000 });
  await videoComposer.fill("窄屏视频对话草稿");
  await compactVideoStudioTab.press("Enter");
  await videoStudio.waitFor({ state: "visible", timeout: 10_000 });
  await compactVideoChatTab.press("Enter");
  // 对话 keeps the switch pinned while the transcript scrolls, and the first line starts below it.
  const compactVideoScroller = page.locator(WORKBENCH_SCROLLER);
  await compactVideoScroller.evaluate((element) => { element.scrollTo({ top: 0 }); });
  await settleLayout(page);
  const firstVideoChatRow = page.locator(`${WORKBENCH_SESSION_SLOT} ${CHAT_FLOW_ROW_SELECTOR}`).first();
  const [switchAtTop, firstRowAtTop] = await Promise.all([compactVideoTabs.boundingBox(), firstVideoChatRow.boundingBox()]);
  await compactVideoScroller.evaluate((element) => { element.scrollTo({ top: element.scrollHeight }); });
  await settleLayout(page);
  const [switchAtEnd, scrollerAtEnd] = await Promise.all([compactVideoTabs.boundingBox(), compactVideoScroller.boundingBox()]);
  if (switchAtTop === null || firstRowAtTop === null || switchAtEnd === null || scrollerAtEnd === null
    || firstRowAtTop.y < switchAtTop.y + switchAtTop.height - 1
    || switchAtEnd.y < scrollerAtEnd.y - 1 || switchAtEnd.y + switchAtEnd.height > scrollerAtEnd.y + 80) {
    throw new Error(`500px video 对话 hid its first line under the switch or scrolled the switch away: ${JSON.stringify({ switchAtTop, firstRowAtTop, switchAtEnd, scrollerAtEnd })}`);
  }
  await compactVideoScroller.evaluate((element) => { element.scrollTo({ top: 0 }); });
  if (await videoComposer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent) !== "窄屏视频对话草稿") {
    throw new Error("500px 制作/对话 switching lost the video Composer draft.");
  }
  await videoComposer.fill("");
  await compactVideoStudioTab.press("Enter");
  await videoStudio.waitFor({ state: "visible", timeout: 10_000 });
  if (await recapPlayer.getAttribute("data-video-native-smoke") !== "compact-preserved") throw new Error("Compact Video Studio/Chat switching remounted the video player.");
  await resizeTo(page, { width: 1_440, height: 900 });
  await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === "wide");
  await videoTabs.getByRole("tab", { name: "预览", exact: true }).click();
  if (await videoChatToggle.getAttribute("aria-expanded") !== "true") await videoChatToggle.click();
  await videoComposer.waitFor({ state: "visible", timeout: 10_000 });
  const chatOpenScriptToggle = videoStudio.getByRole("button", { name: "解说稿", exact: true });
  if (!await chatOpenScriptToggle.isVisible() || await videoStudio.getByRole("complementary", { name: "分段解说稿", exact: true }).isVisible()) {
    throw new Error("Opening native Chat did not collapse the script panel while keeping its toggle.");
  }
  await videoChatToggle.click();

  await videoStudio.getByRole("button", { name: "制作详情", exact: true }).click();
  const videoDetails = page.getByRole("dialog", { name: "视频制作详情" });
  await videoDetails.waitFor({ state: "visible", timeout: 10_000 });
  await videoDetails.locator("summary").filter({ hasText: "运行环境" }).click();
  await videoDetails.getByLabel("视频运行环境").getByText(/^Python /u).waitFor({ state: "visible", timeout: 10_000 });
  await videoDetails.getByRole("combobox", { name: "制作记录", exact: true }).selectOption("video-recaps/smoke-recap/work/recap_run_manifest.json");
  await videoDetails.getByText('"edit_mode": "cut"', { exact: false }).waitFor({ state: "visible", timeout: 10_000 });
  await captureDemoFrame(page, "video", 4);
  await videoDetails.getByRole("button", { name: "关闭", exact: true }).click();
  await videoStudio.getByRole("tab", { name: "小说", exact: true }).click();
  await storyTree.waitFor({ state: "visible", timeout: 10_000 });
});
