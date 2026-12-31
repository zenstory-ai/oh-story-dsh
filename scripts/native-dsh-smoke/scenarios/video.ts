/** Video Studio: preview versions, timeline rail, narration editing, pending builds and compact layout. */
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
  clearComposer,
  compactSwitchContract,
  compactSwitchHolds,
  compactWayBack,
  prepareDemoSurface,
  resizeTo,
  selectSession,
  selectWorkbenchMode,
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
  await selectWorkbenchMode(page, "视频");
  const videoStudio = page.locator(".oh-video-studio");
  await videoStudio.waitFor({ state: "visible", timeout: 10_000 });
  const videoProject = videoStudio.getByRole("combobox", { name: "视频项目", exact: true });
  if (await videoProject.getAttribute("data-value") !== "smoke-recap") {
    throw new Error(`Video Studio did not default to smoke-recap: ${String(await videoProject.getAttribute("data-value"))}`);
  }
  await videoProject.click();
  const videoProjectListbox = videoStudio.getByRole("listbox", { name: "视频项目", exact: true });
  await videoProjectListbox.waitFor({ state: "visible", timeout: 10_000 });
  const videoProjectValues = await videoProjectListbox.locator('[role="option"]').evaluateAll((options) => options.map((option) => option.getAttribute("data-value") ?? ""));
  if (!videoProjectValues.includes("smoke-recap") || !videoProjectValues.includes("smoke-recap-alt")) {
    throw new Error(`Video Studio did not discover the manifest-driven smoke project: ${JSON.stringify(videoProjectValues)}`);
  }
  await page.keyboard.press("Escape");
  await videoProjectListbox.waitFor({ state: "hidden", timeout: 10_000 });
  const videoTabs = videoStudio.getByRole("tablist", { name: "视频工作台", exact: true });
  for (const label of ["预览", "文稿"]) {
    if (await videoTabs.getByRole("tab", { name: label, exact: true }).count() !== 1) throw new Error(`Video Studio missed ${label}.`);
  }
  if (await videoTabs.getByRole("tab", { name: "创作画布", exact: true }).count() !== 0) {
    throw new Error("Video Studio still rendered the removed 创作画布 tab.");
  }
  const videoChatToggle = videoStudio.getByRole("button", { name: "对话", exact: true });
  if (await videoChatToggle.getAttribute("aria-expanded") !== "false" || (await videoChatToggle.innerText()).trim() !== "对话") {
    throw new Error("Video Studio did not start with symmetrical 对话 toggle collapsed.");
  }
  const recapPlayer = videoStudio.locator(".oh-video-player-stage > video");
  await recapPlayer.waitFor({ state: "visible", timeout: 10_000 });
  await page.waitForFunction(() => (document.querySelector(".oh-video-studio video") as HTMLVideoElement | null)?.readyState !== 0);
  if (await page.locator(WORKBENCH_SCROLLER).getAttribute("data-oh-story-workbench") !== "video") throw new Error("Video Studio did not claim the native conversation layout.");
  await prepareDemoSurface(page);
  await captureDemoFrame(page, "video", 1);
  const previewText = await videoStudio.innerText();
  if (/视频解说|段落概览|在画布里看故事|讨论这一段|边看画面|文稿用于定位|完整文稿|已载入/u.test(previewText) || await videoStudio.locator(".oh-video-player-caption").count() !== 0) {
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
  if (await videoStudio.getByRole("link", { name: "导出视频", exact: true }).count() !== 0) {
    throw new Error("Video preview offered to export the original footage.");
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

  const timelineRail = videoStudio.locator(".oh-video-timeline-rail");
  await timelineRail.waitFor({ state: "visible", timeout: 10_000 });
  const timelineBlocks = timelineRail.locator(".oh-video-timeline-block");
  if (await timelineBlocks.count() < 1 || await timelineRail.locator(".oh-video-timeline-playhead").count() !== 1) {
    throw new Error("Video Studio did not render the timeline rail segments and playhead.");
  }
  const desktopVideoOverflow = await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - document.documentElement.clientWidth);
  if (desktopVideoOverflow > 1) {
    throw new Error(`Desktop Video Studio overflowed horizontally: ${String(desktopVideoOverflow)}px.`);
  }
  await timelineBlocks.first().click();
  await page.waitForFunction(() => {
    const element = document.querySelector(".oh-video-studio video") as HTMLVideoElement | null;
    const block = document.querySelector(".oh-video-timeline-block") as HTMLButtonElement | null;
    return element !== null && element.readyState >= 2 && !element.seeking && element.currentTime < 0.2 && block?.getAttribute("data-active") === "true";
  });
  if (await videoSegment.getAttribute("data-selected") !== "true") {
    throw new Error("Clicking a timeline rail block did not sync the selected script segment.");
  }
  await captureDemoFrame(page, "video", 2);

  const selectVideoProject = async (projectId: string): Promise<void> => {
    await videoProject.click();
    const listbox = videoStudio.getByRole("listbox", { name: "视频项目", exact: true });
    await listbox.waitFor({ state: "visible", timeout: 10_000 });
    await listbox.locator(`[role="option"][data-value="${projectId}"]`).click();
  };
  await selectVideoProject("smoke-recap-alt");
  await page.waitForFunction(() => document.querySelector('.oh-video-studio [role="combobox"][aria-label="视频项目"]')?.getAttribute("data-value") === "smoke-recap-alt");
  await videoStudio.locator("article.oh-video-script-segment").filter({ hasText: "另一个项目的解说。" }).waitFor({ state: "visible", timeout: 10_000 });
  await timelineRail.waitFor({ state: "visible", timeout: 10_000 });
  await selectVideoProject("smoke-recap");
  await videoSegment.waitFor({ state: "visible", timeout: 10_000 });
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

  // 改稿 opens the narration at the segment it was pressed on; reading mode follows for the editing checks below.
  await videoSegment.getByRole("button", { name: "改稿", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "第 1 段解说");
  await videoStudio.getByRole("button", { name: "阅读文稿", exact: true }).click();
  const videoDocuments = videoStudio.getByRole("navigation", { name: "视频创作文稿" });
  await videoDocuments.waitFor({ state: "visible", timeout: 10_000 });
  const documentPlayerState = {
    marker: await recapPlayer.getAttribute("data-video-native-smoke"),
    time: await recapPlayer.evaluate((element) => (element as HTMLVideoElement).currentTime),
    source: await recapPlayer.getAttribute("src")
  };
  if (documentPlayerState.marker !== "tabs-preserved" || Math.abs(documentPlayerState.time - 0.75) > 0.2) {
    throw new Error(`Preview/Documents switching remounted or reset the video element: ${JSON.stringify(documentPlayerState)}`);
  }
  await videoDocuments.getByRole("button", { name: /^解说稿(?:\s*未保存)?$/u }).click();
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
    await selectWorkbenchMode(videoStudio, label);
    await assertActiveWorkbench(page, mode);
    await selectWorkbenchMode(page, "视频");
    await assertActiveWorkbench(page, "video");
    await videoTabs.getByRole("tab", { name: "文稿", exact: true }).click();
    await videoDocuments.getByRole("button", { name: /^解说稿(?:\s*未保存)?$/u }).click();
    if (!await narrationEditor.isVisible()) await videoStudio.getByRole("button", { name: "编辑解说", exact: true }).click();
    if (await narrationEditor.inputValue() !== "视频工作台烟测改稿") throw new Error(`Video document draft was lost after visiting ${label}.`);
  }
  await videoStudio.getByRole("button", { name: "保存", exact: true }).click();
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
  await videoStudio.getByRole("button", { name: "保存", exact: true }).click();
  const narrationConflict = videoStudio.getByRole("alert").filter({ hasText: "「解说稿」刚被改过" });
  await narrationConflict.waitFor({ state: "visible", timeout: 10_000 });
  await videoStudio.getByRole("button", { name: "用新版本", exact: true }).click();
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
  if (!await retainedVideoContext.getByRole("button", { name: "复制讨论内容", exact: true }).isVisible()) throw new Error("The selected context was lost while preserving an existing Chat draft.");
  // The card belongs to the Chat column: right above the Composer, never over the workbench.
  const [retainedBox, videoPaneBox, composerSeatBox] = await Promise.all([retainedVideoContext, videoStudio, page.locator(COMPOSER_SEAT).first()].map((locator) => locator.boundingBox()));
  if (retainedBox == null || videoPaneBox == null || composerSeatBox == null
    || retainedBox.x < videoPaneBox.x + videoPaneBox.width || retainedBox.y + retainedBox.height > composerSeatBox.y) {
    throw new Error(`The retained discussion covers the workbench or the Composer: ${JSON.stringify({ retainedBox, videoPaneBox, composerSeatBox })}`);
  }
  await retainedVideoContext.getByRole("button", { name: "关闭讨论内容", exact: true }).click();
  await clearComposer(videoComposer);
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
  const [, compactVideoToolbar, compactVideoProject, compactVideoViews, compactVideoSwitch] = compactVideoBoxes;
  if (!compactVideoToolbar || !compactVideoProject || !compactVideoViews || !compactVideoSwitch
    || compactVideoToolbar.height > 100
    || compactVideoProject.width < 120
    || compactVideoProject.y < compactVideoSwitch.y + compactVideoSwitch.height - 1
    || Math.abs(compactVideoViews.y + compactVideoViews.height / 2 - compactVideoProject.y - compactVideoProject.height / 2) > 4) {
    throw new Error(`500px Video Studio took more than two toolbar rows: ${JSON.stringify(compactVideoBoxes)}`);
  }
  await compactVideoChatTab.focus();
  await compactVideoChatTab.press("Enter");
  await videoComposer.waitFor({ state: "visible", timeout: 10_000 });
  await videoComposer.fill("窄屏视频对话草稿");
  await compactWayBack(compactVideoTabs).press("Enter");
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
  await clearComposer(videoComposer);
  await compactWayBack(compactVideoTabs).press("Enter");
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
  await videoDetails.locator("summary").filter({ hasText: "环境诊断（高级）" }).click();
  await videoDetails.getByLabel("视频运行环境").getByText(/^Python /u).waitFor({ state: "visible", timeout: 10_000 });
  await videoDetails.locator("summary").filter({ hasText: "高级制作记录（JSON）" }).click();
  await videoDetails.getByRole("combobox", { name: "制作记录", exact: true }).selectOption("video-recaps/smoke-recap/work/recap_run_manifest.json");
  await videoDetails.getByText('"edit_mode": "cut"', { exact: false }).waitFor({ state: "visible", timeout: 10_000 });
  await captureDemoFrame(page, "video", 4);
  await videoDetails.getByRole("button", { name: "关闭", exact: true }).click();
  await selectWorkbenchMode(videoStudio, "小说");
  await storyTree.waitFor({ state: "visible", timeout: 10_000 });
});
