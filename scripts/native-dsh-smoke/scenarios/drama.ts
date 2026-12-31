/** The short-drama workbench: canvas, documents, the Chat tail across resizes, and production tasks against running Turns. */
import { cp, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Locator } from "@playwright/test";

import { dshFetch, rpc, sessionEvents } from "../../native-dsh-helpers.js";
import {
  CHAT_FLOW,
  CHAT_FLOW_KEY,
  COMPOSER_SEAT,
  SESSION_SLOT
} from "../../../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { latestSeq, waitForCompletedTurn } from "../api.js";
import {
  CHAT_FLOW_ROW_SELECTOR,
  WORKBENCH_SCROLLER,
  WORKBENCH_SESSION_SLOT,
  captureDemoFrame,
  captureDramaEvidence,
  openFolder,
  prepareDemoSurface,
  resizeTo,
  selectFile,
  selectSession,
  selectWorkbenchMode,
  visibleWorkbenchModesInMenu,
  waitForValue,
  workbenchSwitcher
} from "../browser.js";
import {
  dramaPrompt,
  dramaReply,
  dramaSessionTitle,
  ensureProductionMedia,
  keyframeV2MediaFixture,
  longReplyPrompt,
  longReplyTail,
  productionIntentArgs,
  productionMediaPath,
  todoLayoutPrompt,
  videoMediaFixture
} from "../fixtures.js";
import { browserScenario } from "../harness.js";
import { fixtureModel, type SmokeWorld } from "../world.js";

async function selectPopoverOption(trigger: Locator, value: string): Promise<void> {
  if (await trigger.getAttribute("data-value") === value) return;
  await trigger.click();
  const label = await trigger.getAttribute("aria-label");
  const listbox = label === null ? trigger.page().getByRole("listbox") : trigger.page().getByRole("listbox", { name: label, exact: true });
  await listbox.waitFor({ state: "visible", timeout: 10_000 });
  await listbox.locator(`[role="option"][data-value=${JSON.stringify(value)}]`).click();
}

export const dramaScenario = browserScenario<SmokeWorld>("drama", async (world, scope) => {
  const { origin } = world;
  const s = await world.sessions();
  await ensureProductionMedia(world.dramaRoot);
  const page = await scope.open();
  await selectSession(page, s.dramaWorkspace.title, dramaSessionTitle);
  // Reading drama files with a real model does not select a UI workbench.
  await selectWorkbenchMode(page, "短剧");
  const dramaSwitcher = workbenchSwitcher(page);
  await dramaSwitcher.waitFor({ state: "visible", timeout: 10_000 });
  const dramaModes = await visibleWorkbenchModesInMenu(page);
  if ((await dramaSwitcher.textContent())?.trim() !== "短剧"
    || JSON.stringify(dramaModes) !== JSON.stringify(["小说", "短剧", "游戏", "视频"])) {
    throw new Error(`Drama workspace did not expose all four persistent creation workbenches: ${JSON.stringify(dramaModes)}`);
  }
  const dramaWorkspaceTabs = page.getByRole("tablist", { name: "短剧工作区" });
  const productionTabs = page.getByRole("tablist", { name: "短剧生产视图" });
  const episodeSelector = page.getByRole("combobox", { name: "选择短剧剧集" });
  const dramaSurface = page.locator('.oh-story-split-surface[data-workbench="drama"]');
  const dramaTreeShell = dramaSurface.locator(".oh-story-tree");
  const dramaScroller = page.locator(`${WORKBENCH_SCROLLER}[data-oh-story-workbench="drama"]`);
  const nativeDramaChat = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`).first();
  await productionTabs.waitFor({ state: "visible", timeout: 10_000 });
  await dramaScroller.waitFor({ state: "attached", timeout: 10_000 });
  await nativeDramaChat.waitFor({ state: "attached", timeout: 10_000 });
  await nativeDramaChat.evaluate((element) => { element.dataset.nativeSmokeMount = "persistent"; });
  if (!world.useRealDeepSeek && await productionTabs.getByRole("tab", { name: "分镜", exact: true }).getAttribute("aria-selected") !== "true") {
    throw new Error("The explicit Agent focus_target intent did not open its requested shots tab.");
  }
  if (!world.useRealDeepSeek && await page.locator(".oh-story-shot-card").filter({ hasText: productionIntentArgs.targetId }).first().getAttribute("data-selected") === null) {
    throw new Error("Agent production intent did not focus the requested semantic shot target.");
  }
  await dramaWorkspaceTabs.getByRole("tab", { name: "制作", exact: true }).click();
  const closedCanvasBox = await page.locator(".oh-story-production").boundingBox();
  if (await dramaWorkspaceTabs.getByRole("tab", { name: "制作", exact: true }).getAttribute("aria-selected") !== "true"
    || await episodeSelector.getAttribute("data-value") !== "剧集/EP001"
    || await dramaTreeShell.getAttribute("aria-hidden") !== "true"
    || await page.getByRole("button", { name: "展开项目文稿", exact: true }).getAttribute("aria-expanded") !== "false"
    || await page.getByRole("button", { name: "展开原生 Chat", exact: true }).getAttribute("aria-expanded") !== "false"
    || await productionTabs.getByRole("tab").allTextContents().then((labels) => JSON.stringify(labels) !== JSON.stringify(["概况", "设定", "分镜", "成片", "画布"]))
    || await productionTabs.getByRole("tab", { name: "概况", exact: true }).getAttribute("aria-selected") !== "true"
    || await page.locator(".oh-drama-overview").count() !== 1
    || await page.locator(".oh-drama-stage-row").count() !== 5
    || closedCanvasBox === null) {
    throw new Error("Drama did not open on the redesigned episode Overview with files and native Chat collapsed.");
  }
  await captureDramaEvidence(page, "01-default-overview");
  await productionTabs.getByRole("tab", { name: "画布", exact: true }).click();
  if (await page.locator(".oh-story-canvas article").count() < 12
    || await page.locator(".oh-story-canvas img.oh-story-media-preview").count() < 1
    || await page.locator(".oh-story-canvas video.oh-story-media-preview").count() < 1) {
    throw new Error("Drama canvas tab did not project real episode cards and workspace media.");
  }
  // Picking an episode keeps the section the creator is in.
  await selectPopoverOption(episodeSelector, "剧集/EP002");
  await page.locator('.oh-story-canvas article[title="来源条目：SHOT-EP002-001"]').waitFor({ state: "visible", timeout: 10_000 });
  if (await page.locator(".oh-story-canvas .oh-story-media-preview").count() !== 0) {
    throw new Error("The episode selector leaked EP001 media into the EP002 canvas.");
  }
  await selectPopoverOption(episodeSelector, "剧集/EP001");
  await page.locator('.oh-story-canvas article[title="来源条目：SHOT-EP001-001"]').waitFor({ state: "visible", timeout: 10_000 });

  await page.getByRole("button", { name: "展开原生 Chat", exact: true }).click();
  const openedCanvasBox = await page.locator(".oh-story-production").boundingBox();
  if (openedCanvasBox === null || closedCanvasBox.width <= openedCanvasBox.width
    || await nativeDramaChat.getAttribute("data-native-smoke-mount") !== "persistent") {
    throw new Error(`Collapsing native Chat did not preserve its DOM while giving canvas more room: ${JSON.stringify({ closedCanvasBox, openedCanvasBox })}`);
  }
  const dramaComposer = page.locator(`${COMPOSER_SEAT} textarea, ${COMPOSER_SEAT} [contenteditable="true"]`).first();
  await dramaComposer.waitFor({ state: "visible", timeout: 10_000 });
  const protectedChatDraft = "保留这段创作草稿，不要让画布操作覆盖";
  await dramaComposer.fill(protectedChatDraft);
  await page.getByRole("button", { name: "收起原生 Chat", exact: true }).click();
  // The explicit Agent focus may have panned to shot 008; frame the canvas
  // before selecting its first story card rather than trying to scroll it.
  await page.getByRole("button", { name: "适应", exact: true }).click();
  await page.locator(".oh-story-canvas article").first().click();
  await page.getByRole("button", { name: "在对话中继续", exact: true }).click();
  await page.getByRole("button", { name: "收起原生 Chat", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  const preservedChatDraft = await dramaComposer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent ?? "");
  if (await nativeDramaChat.getAttribute("data-native-smoke-mount") !== "persistent"
    || preservedChatDraft !== protectedChatDraft) {
    throw new Error("Continuing from canvas remounted native Chat or overwrote its existing draft.");
  }
  await captureDramaEvidence(page, "02-chat-expanded");
  await dramaComposer.fill("");

  await page.getByRole("button", { name: "展开项目文稿", exact: true }).click();
  const dramaTree = page.getByRole("navigation", { name: "短剧项目文件" });
  await dramaTree.waitFor({ state: "visible", timeout: 10_000 });
  await selectFile(page, "剧集/EP001/剧本.md");
  if (await dramaWorkspaceTabs.getByRole("tab", { name: "文稿", exact: true }).getAttribute("aria-selected") !== "true") {
    throw new Error("Opening a drama file did not switch from canvas to the document workspace.");
  }
  await selectPopoverOption(episodeSelector, "剧集/EP002");
  await page.locator('.oh-story-editor-path[title="剧集/EP002/剧本.md"]').waitFor({ state: "visible", timeout: 10_000 });
  if (await dramaWorkspaceTabs.getByRole("tab", { name: "文稿", exact: true }).getAttribute("aria-selected") !== "true") {
    throw new Error("Selecting an episode left the document workspace.");
  }
  await selectWorkbenchMode(page, "小说");
  await selectWorkbenchMode(page, "短剧");
  await page.locator('.oh-story-editor-path[title="剧集/EP002/剧本.md"]').waitFor({ state: "visible", timeout: 10_000 });
  await selectPopoverOption(episodeSelector, "剧集/EP001");
  await page.getByRole("tab", { name: "预览", exact: true }).click();
  await page.getByRole("article", { name: "剧集/EP001/剧本.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
  await page.getByText(dramaPrompt, { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
  if (!world.useRealDeepSeek) await page.getByText(dramaReply, { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  if (await page.getByText("This turn failed", { exact: false }).isVisible()) throw new Error("Drama Chat contains a failed turn.");
  if (!world.useRealDeepSeek) {
    const scroller = page.locator(WORKBENCH_SCROLLER);
    await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    // A long answer read to the end must stay readable across a resize. The
    // seat overlaps the Chat column, so a reader carried out of the tail by a
    // reflow does not merely lose the bottom — the lines land behind the
    // Composer (#26).
    await rpc(origin, "session/prompt", { request: { requestId: crypto.randomUUID(), sessionId: s.dramaSession, mode: "queue", content: [{ type: "text", text: longReplyPrompt }] } });
    await page.getByText(longReplyTail, { exact: false }).last().waitFor({ state: "visible", timeout: 30_000 });
    for (const size of [{ width: 1_440, height: 900 }, { width: 1_000, height: 900 }, { width: 1_200, height: 640 }, { width: 600, height: 800 }, { width: 1_440, height: 900 }]) {
      await resizeTo(page, size);
      const tail = await page.evaluate((marker) => {
        const scroll = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
          .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
        const seat = scroll === undefined
          ? undefined
          : Array.from(scroll.children).find((element): element is HTMLElement => element instanceof HTMLElement && element.hasAttribute("data-oh-story-composer"));
        const flow = scroll?.querySelector<HTMLElement>("[data-oh-story-chat-flow]");
        if (scroll === undefined || seat === undefined || flow == null) return { found: false };
        const marked = Array.from(flow.querySelectorAll<HTMLElement>("*"))
          .find((element) => element.children.length === 0 && (element.textContent ?? "").includes(marker));
        if (marked === undefined) return { found: false };
        const tailBox = marked.getBoundingClientRect();
        const seatBox = seat.getBoundingClientRect();
        return {
          found: true,
          coveredBySeat: tailBox.bottom > seatBox.top + 1,
          belowViewport: tailBox.bottom > scroll.getBoundingClientRect().bottom + 1,
          clearance: Number.parseFloat(getComputedStyle(flow).paddingBottom) - seatBox.height,
          distanceFromBottom: scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight
        };
      }, longReplyTail);
      if (!tail.found || tail.coveredBySeat === true || tail.belowViewport === true || (tail.clearance ?? 0) < 15) {
        throw new Error(`Long answer lost its tail at ${String(size.width)}x${String(size.height)}: ${JSON.stringify(tail)}`);
      }
    }
    // The same carry must not become a leash: a reader who scrolled up to
    // re-read stays where they put themselves when the layout changes.
    const held = await page.evaluate(() => {
      const scroll = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
        .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
      if (scroll === undefined) return undefined;
      scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: -600, bubbles: true }));
      scroll.scrollTop = Math.max(0, scroll.scrollTop - 600);
      return Math.round(scroll.scrollTop);
    });
    await resizeTo(page, { width: 1_200, height: 820 });
    const stillHeld = await page.evaluate(() => {
      const scroll = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
        .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
      return scroll === undefined ? undefined : { top: Math.round(scroll.scrollTop), fromBottom: Math.round(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight) };
    });
    if (held === undefined || stillHeld === undefined || stillHeld.fromBottom < 100) {
      throw new Error(`Resize dragged a reader back to the tail: ${JSON.stringify({ held, stillHeld })}`);
    }
    await resizeTo(page, { width: 1_440, height: 900 });
    // DSH 0.1.7 keeps a reader who scrolled up where they are when a new Turn starts (only a
    // Composer submission returns to the tail), so come back down the way that reader would
    // before checking what the streaming Todo covers.
    await page.evaluate(() => {
      const scroll = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
        .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
      if (scroll === undefined) return;
      scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: 100_000, bubbles: true }));
      scroll.scrollTop = scroll.scrollHeight;
    });
    await page.waitForFunction(() => {
      const scroll = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
        .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
      return scroll !== undefined && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 8;
    });
    await rpc(origin, "session/prompt", { request: { requestId: crypto.randomUUID(), sessionId: s.dramaSession, mode: "queue", content: [{ type: "text", text: todoLayoutPrompt }] } });
    const todo = page.locator('[data-testid="todo-panel"]');
    await todo.waitFor({ state: "visible", timeout: 30_000 });
    await todo.getByRole("button").click();
    await todo.locator("li").last().waitFor({ state: "attached", timeout: 20_000 });
    const measureTodoLayout = () => page.evaluate(({ rowSelector, flowSelector, flowKeyAttribute }) => {
      const scroller = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
        .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
      const flow = scroller?.querySelector<HTMLElement>("[data-oh-story-chat-flow]");
      const seat = scroller === undefined
        ? undefined
        : Array.from(scroller.children).find((element): element is HTMLElement => element instanceof HTMLElement && element.hasAttribute("data-oh-story-composer"));
      // DSH may retain hidden/folding rows or auxiliary nodes at the end.
      // Measure the final rendered row in this flow, including its running status.
      const tail = flow === null || flow === undefined ? undefined : Array.from(
        flow.querySelectorAll<HTMLElement>(rowSelector)
      ).filter((element) => element.closest(flowSelector) === flow
        && element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0).at(-1);
      if (!(tail instanceof HTMLElement) || seat === undefined || flow === null || flow === undefined || scroller === undefined) {
        return { ready: false, scroller: scroller !== undefined, flow: flow !== null && flow !== undefined, seat: seat !== undefined, tail: tail?.tagName };
      }
      const tailBox = tail.getBoundingClientRect();
      const seatBox = seat.getBoundingClientRect();
      const scrollBox = scroller.getBoundingClientRect();
      const clearance = Number.parseFloat(getComputedStyle(flow).paddingBottom);
      return {
        ready: clearance >= seatBox.height + 15
          && tailBox.top >= scrollBox.top - 1 && tailBox.bottom <= seatBox.top + 1
          && tailBox.bottom <= scrollBox.bottom + 1,
        clearance,
        seatHeight: Math.round(seatBox.height),
        seatTop: Math.round(seatBox.top),
        tailTop: Math.round(tailBox.top),
        tailBottom: Math.round(tailBox.bottom),
        viewportTop: Math.round(scrollBox.top),
        viewportBottom: Math.round(scrollBox.bottom),
        tailFlowKey: tail.getAttribute(flowKeyAttribute),
        tail: `${tail.tagName}.${tail.className}`,
        fromBottom: Math.round(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight)
      };
    }, { rowSelector: CHAT_FLOW_ROW_SELECTOR, flowSelector: CHAT_FLOW, flowKeyAttribute: CHAT_FLOW_KEY.slice(1, -1) });
    await waitForValue(measureTodoLayout, (layout) => layout.ready, "Streaming Todo left the Chat tail behind the Composer");
  }
  await prepareDemoSurface(page);
  await selectFile(page, "剧集/EP001/剧本.md");
  await page.getByRole("article", { name: "剧集/EP001/剧本.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
  await captureDemoFrame(page, "drama", 1);
  await selectFile(page, "剧集/EP001/视觉设定.md");
  await page.getByRole("article", { name: "剧集/EP001/视觉设定.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
  await captureDemoFrame(page, "drama", 2);
  await selectFile(page, "剧集/EP001/图片提示词.md");
  await page.getByRole("article", { name: "剧集/EP001/图片提示词.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
  await selectFile(page, "剧集/EP001/分镜.md");
  await page.getByRole("article", { name: "剧集/EP001/分镜.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
  await captureDemoFrame(page, "drama", 3);
  const productionTab = dramaWorkspaceTabs.getByRole("tab", { name: "制作", exact: true });
  await productionTab.click();
  await productionTabs.waitFor({ state: "visible", timeout: 10_000 });
  await productionTabs.getByRole("tab", { name: "分镜", exact: true }).click();
  if (await page.locator(".oh-story-shot-card").count() !== 22
    || await page.locator(".oh-story-shot-card img.oh-story-media-preview").count() < 1
    || await page.locator(".oh-story-shot-card video.oh-story-media-preview").count() < 1
    || await productionTabs.getByRole("tab").allTextContents().then((labels) => JSON.stringify(labels) !== JSON.stringify(["概况", "设定", "分镜", "成片", "画布"]))) {
    throw new Error("Production shot board did not project the creator-first documents and DSH workspace media.");
  }
  // Bring the lazy first keyframe into view and await decode before measuring, so this asserts
  // fixture realism independently of whichever canvas or shot selection preceded this board visit.
  const keyframePreview = page.locator(".oh-story-shot-card img.oh-story-media-preview").first();
  await keyframePreview.scrollIntoViewIfNeeded();
  await keyframePreview.evaluate(async (element) => {
    const image = element as HTMLImageElement;
    if (!image.complete || image.naturalWidth === 0) await image.decode();
  });
  const keyframeMetadata = await keyframePreview.evaluate((element) => ({
    width: (element as HTMLImageElement).naturalWidth,
    height: (element as HTMLImageElement).naturalHeight
  }));
  const videoPreview = page.locator(".oh-story-shot-card video.oh-story-media-preview").first();
  const videoMetadata = await videoPreview.evaluate(async (element) => {
    const video = element as HTMLVideoElement;
    if (video.readyState === 0) await new Promise<void>((accept, reject) => {
      video.addEventListener("loadedmetadata", () => { accept(); }, { once: true });
      video.addEventListener("error", () => { reject(new Error("mock video metadata failed to load")); }, { once: true });
    });
    return { width: video.videoWidth, height: video.videoHeight, duration: video.duration };
  });
  if (keyframeMetadata.width < 500 || keyframeMetadata.height < 900
    || videoMetadata.width < 500 || videoMetadata.height < 900 || videoMetadata.duration < 4) {
    throw new Error(`Production mock media was not realistic: ${JSON.stringify({ keyframeMetadata, videoMetadata })}`);
  }
  const firstShotVersions = page.locator(".oh-story-shot-card").first().locator(".oh-story-version-strip").getByRole("button");
  if (await firstShotVersions.count() !== 2) throw new Error("Production image versions were not grouped under their shot.");
  await firstShotVersions.first().click();
  if (await firstShotVersions.first().getAttribute("data-selected") === null) throw new Error("Production version selection did not update the Session projection.");
  await page.locator(".oh-story-shot-card").first().locator("h3").click();
  await productionTabs.getByRole("tab", { name: "设定", exact: true }).click();
  if (await page.locator(".oh-story-asset-card").count() < 6) throw new Error("Production asset board omitted creator-facing assets.");
  if (await page.locator('.oh-story-asset-card[aria-label="素材 江晨"]').count() !== 0) {
    throw new Error("Production asset board duplicated 江晨 alongside 江晨角色板.");
  }
  if (await page.locator(".oh-story-media-library-grid > article").count() !== 3) {
    throw new Error("Project media library did not expose the three realistic workspace results.");
  }
  const reusableReference = page.locator(".oh-story-media-library-grid > article").filter({ has: page.locator(`strong[title=${JSON.stringify(productionMediaPath)}]`) })
    .getByRole("button", { name: /^(?:设为|取消) 攥紧的茶杯 的参考$/u });
  await reusableReference.click();
  await waitForValue(() => reusableReference.getAttribute("aria-pressed"), (pressed) => pressed === "true", "Project media could not be attached as an explicit shot reference");
  await page.locator(".oh-story-media-library").scrollIntoViewIfNeeded();
  await productionTabs.getByRole("tab", { name: "成片", exact: true }).click();
  if (await page.locator(".oh-story-sequence > ol > li").count() !== 22
    || await page.locator(".oh-story-sequence-summary").getByText("还差 20 个镜头的画面", { exact: true }).count() !== 1
    || await page.locator(".oh-story-sequence-issues li").count() !== 4
    || await page.getByRole("button", { name: "合成成片", exact: true }).isEnabled()) {
    throw new Error("Production sequence did not expose shot order and missing-media blockers.");
  }
  const explicitStillPath = "交付/EP001/IMG-ZHOUBOSEN-SHEET-select-smoke.png";
  await mkdir(dirname(join(world.dramaRoot, explicitStillPath)), { recursive: true });
  await cp(keyframeV2MediaFixture, join(world.dramaRoot, explicitStillPath));
  await page.getByRole("button", { name: "刷新项目文件", exact: true }).click();
  const stillSelector = page.getByRole("combobox", { name: "选择 攥紧的茶杯 成片素材", exact: true });
  const stillOption = stillSelector.getByRole("option", { name: /周薄森角色板 · 静帧/u });
  await stillOption.waitFor({ state: "attached", timeout: 10_000 });
  const stillVersionId = await stillOption.getAttribute("value");
  if (stillVersionId === null) throw new Error("Sequence did not expose the same-episode delivery IMG source.");
  await stillSelector.selectOption(stillVersionId);
  const selectedStill = page.locator(".oh-story-sequence > ol > li").first().locator("img");
  if (new URL((await selectedStill.getAttribute("src")) ?? "", origin).searchParams.get("path") !== explicitStillPath) {
    throw new Error("Explicit IMG composition source did not replace its automatic shot keyframe.");
  }
  await page.getByRole("button", { name: "下移 攥紧的茶杯", exact: true }).click();
  if (await page.locator(".oh-story-sequence > ol > li strong").first().getAttribute("title") !== "SHOT-EP001-002") {
    throw new Error("Production sequence did not apply an explicit shot reorder.");
  }
  await page.getByRole("button", { name: "上移 攥紧的茶杯", exact: true }).click();
  await productionTabs.getByRole("tab", { name: "画布", exact: true }).click();
  if (await page.locator(".oh-story-canvas article").count() < 12 || await page.locator(".oh-story-canvas path").count() < 8) {
    throw new Error("Production canvas omitted creator-document relationships.");
  }
  const firstCanvasNode = page.locator(".oh-story-canvas article").first();
  const leftBeforeKeyboardMove = Number.parseFloat(await firstCanvasNode.evaluate((element) => getComputedStyle(element).left));
  await firstCanvasNode.focus();
  await firstCanvasNode.press("ArrowRight");
  const leftAfterKeyboardMove = Number.parseFloat(await firstCanvasNode.evaluate((element) => getComputedStyle(element).left));
  if (leftAfterKeyboardMove !== leftBeforeKeyboardMove + 10) {
    throw new Error("Production canvas did not expose keyboard-operable Session layout controls.");
  }
  const canvasViewport = page.locator(".oh-story-canvas-viewport");
  const canvasWorld = page.locator(".oh-story-canvas");
  const canvasBox = await canvasViewport.boundingBox();
  if (canvasBox === null) throw new Error("Production canvas viewport is not laid out.");
  const canvasTransform = () => canvasWorld.evaluate((element) => (element as HTMLElement).style.transform);
  const canvasCorner = await canvasViewport.evaluate((element) => {
    const box = element.getBoundingClientRect();
    for (let y = box.bottom - 24; y > box.top + 24; y -= 24) {
      for (let x = box.right - 24; x > box.left + 24; x -= 24) {
        if (document.elementFromPoint(x, y) === element) return { x, y };
      }
    }
    throw new Error("Production canvas has no empty background to pan from.");
  });
  const transformBeforePan = await canvasTransform();
  await page.mouse.move(canvasCorner.x, canvasCorner.y);
  await page.mouse.down();
  await page.mouse.move(canvasCorner.x - 240, canvasCorner.y - 160, { steps: 8 });
  await page.mouse.up();
  const transformAfterPan = await canvasTransform();
  if (transformAfterPan === transformBeforePan || Number.parseFloat(await firstCanvasNode.evaluate((element) => getComputedStyle(element).left)) !== leftAfterKeyboardMove) {
    throw new Error(`Dragging the canvas background did not pan the view independently of node layout: ${transformBeforePan} -> ${transformAfterPan}`);
  }
  const zoomLabel = page.locator(".oh-story-canvas-controls .oh-canvas-zoom-readout");
  const zoomBeforeWheel = await zoomLabel.textContent();
  await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
  await page.mouse.wheel(0, -240);
  await page.waitForFunction((before) => document.querySelector(".oh-story-canvas-controls .oh-canvas-zoom-readout")?.textContent !== before, zoomBeforeWheel, { timeout: 5_000 });
  await page.getByRole("button", { name: "适应", exact: true }).click();
  const framedNodes = await page.locator(".oh-story-canvas article").evaluateAll((elements, box) => elements.every((element) => {
    const rect = element.getBoundingClientRect();
    return rect.left >= box.x - 1 && rect.right <= box.x + box.width + 1;
  }), canvasBox);
  if (!framedNodes) throw new Error("Canvas fit did not frame every node after panning and zooming.");
  await productionTabs.getByRole("tab", { name: "分镜", exact: true }).click();
  await page.locator(".oh-story-shot-card").first().getByRole("button", { name: "周薄森角色板", exact: true }).click();
  await page.getByRole("textbox", { name: "剧集/EP001/图片提示词.md" }).waitFor({ state: "visible", timeout: 10_000 });
  await selectFile(page, "剧集/EP001/分镜.md");
  await productionTab.click();
  await page.locator(".oh-story-shot-card").first().waitFor({ state: "visible", timeout: 10_000 });
  if (!world.useRealDeepSeek) {
    const mock = fixtureModel(world);
    const preflight = await (await dshFetch(`${origin}/api/oh-story/drama-preflight`)).json() as {
      readonly adapterConfig: { readonly generated: boolean };
      readonly adapters: readonly { readonly modality: string; readonly configured: boolean }[];
    };
    /** Presses a paid button. Without a service, nothing may reach Chat until 仍然继续 is chosen. */
    const requestGeneration = async (host: Locator, name: string, modality: "image" | "video"): Promise<void> => {
      const messages = async (): Promise<number> => (await sessionEvents(origin, s.dramaSession)).filter((event) => event.type === "user/message").length;
      const before = await messages();
      await host.getByRole("button", { name, exact: true }).click();
      if (!preflight.adapterConfig.generated || preflight.adapters.some((adapter) => adapter.modality === modality && adapter.configured)) return;
      const note = host.getByRole("group", { name: `还没连接${modality === "image" ? "图片" : "视频"}生成服务`, exact: true });
      await note.waitFor({ state: "visible", timeout: 10_000 });
      if (await messages() !== before) {
        throw new Error("A generation request without a connected service reached Chat before the creator chose to go on.");
      }
      await note.getByRole("button", { name: "仍然继续", exact: true }).click();
    };
    const beforeShotOne = await latestSeq(origin, s.dramaSession);
    await page.getByRole("button", { name: "收起原生 Chat", exact: true }).click();
    await productionTabs.getByRole("tab", { name: "画布", exact: true }).click();
    await page.getByRole("button", { name: "适应", exact: true }).click();
    const firstShotCanvasNode = page.locator('.oh-story-canvas article[title="来源条目：SHOT-EP001-001"]');
    await requestGeneration(firstShotCanvasNode, "重新生成关键帧", "image");
    await firstShotCanvasNode.locator(".oh-story-canvas-node-meta").getByText(/^(?:正在准备参数|等你确认)$/u)
      .waitFor({ state: "visible", timeout: 10_000 });
    await page.getByRole("button", { name: "收起原生 Chat", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    // Preparing a shot selects it and pans the canvas to it over a few frames; wait for where it lands.
    await waitForValue(async () => {
      const [selected, node, viewport] = await Promise.all([
        firstShotCanvasNode.getAttribute("data-selected").then((value) => value === "true"),
        firstShotCanvasNode.boundingBox(),
        canvasViewport.boundingBox()
      ]);
      return { selected, node, viewport };
    }, ({ selected, node, viewport }) => selected && node !== null && viewport !== null
      && node.x >= viewport.x - 1 && node.y >= viewport.y - 1
      && node.x + node.width <= viewport.x + viewport.width + 1
      && node.y + node.height <= viewport.y + viewport.height + 1,
    "Preparing production did not keep its selected shot visible on canvas", 5_000);
    if (await productionTabs.getByRole("tab", { name: "画布", exact: true }).getAttribute("aria-selected") !== "true"
      || await nativeDramaChat.getAttribute("data-native-smoke-mount") !== "persistent") {
      throw new Error("Preparing production left the canvas or remounted native Chat.");
    }
    await page.locator(".oh-story-tasks-trigger").click();
    await page.locator(".oh-story-task-board article").first().waitFor({ state: "visible", timeout: 10_000 });
    await page.locator(SESSION_SLOT).getByText("/short-drama-produce", { exact: false }).last()
      .waitFor({ state: "visible", timeout: 20_000 });
    await waitForCompletedTurn(origin, s.dramaSession, beforeShotOne, world.turnTimeout);
    // Only a finished Turn has shown the parameters the creator is asked to confirm.
    await page.getByText("等你确认", { exact: true })
      .waitFor({ state: "visible", timeout: 10_000 });

    const taskFor = (targetId: string) => page.locator(".oh-story-task-board article").filter({ hasText: targetId }).first();
    const shotCards = page.locator(".oh-story-shot-card");

    // Every production stage below is held open by the fixture model until the test releases it,
    // so 「停止当前生成」 and the queue are asserted against a Turn that is really running.
    const beforeShotTwo = await latestSeq(origin, s.dramaSession);
    mock.hold("production");
    await productionTabs.getByRole("tab", { name: "分镜", exact: true }).click();
    await requestGeneration(shotCards.nth(1), "生成关键帧", "image");
    const runningQueueRemovalTask = taskFor("SHOT-EP001-002");
    await runningQueueRemovalTask.getByRole("button", { name: "停止当前生成", exact: true })
      .waitFor({ state: "visible", timeout: 10_000 });
    await runningQueueRemovalTask.getByText("正在准备参数", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    await productionTabs.getByRole("tab", { name: "分镜", exact: true }).click();
    await requestGeneration(shotCards.nth(2), "生成关键帧", "image");
    const removedQueuedTask = taskFor("SHOT-EP001-003");
    const removeQueuedButton = removedQueuedTask.getByRole("button", { name: "从排队中取出", exact: true });
    await removeQueuedButton.waitFor({ state: "visible", timeout: 10_000 });
    await removeQueuedButton.click();
    await removedQueuedTask.getByText("已取消", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    mock.release("production");
    await runningQueueRemovalTask.getByText("等你确认", { exact: true })
      .waitFor({ state: "visible", timeout: 10_000 });
    // Business confirmation state is not a host Turn-completion barrier.
    await waitForCompletedTurn(origin, s.dramaSession, beforeShotTwo, world.turnTimeout);

    const productionRequests = (): number => mock.requests.filter((request) => request === "production").length;
    const productionRequestsBeforeCancel = productionRequests();
    mock.hold("production");
    await productionTabs.getByRole("tab", { name: "分镜", exact: true }).click();
    await requestGeneration(shotCards.nth(3), "生成关键帧", "image");
    const canceledRunningTask = taskFor("SHOT-EP001-004");
    await canceledRunningTask.getByRole("button", { name: "停止当前生成", exact: true })
      .waitFor({ state: "visible", timeout: 10_000 });
    // DSH reports the Session running before the Turn reaches the model. Cancel only once shot 4's
    // request is parked in the fixture, so the count below measures the queue, not the race.
    await mock.waitForRequests("production", productionRequestsBeforeCancel + 1);
    await mock.waitForHeld("production");
    await productionTabs.getByRole("tab", { name: "分镜", exact: true }).click();
    await requestGeneration(shotCards.nth(4), "生成关键帧", "image");
    const preservedQueuedTask = taskFor("SHOT-EP001-005");
    await preservedQueuedTask.getByRole("button", { name: "从排队中取出", exact: true })
      .waitFor({ state: "visible", timeout: 10_000 });
    await canceledRunningTask.getByRole("button", { name: "停止当前生成", exact: true }).click();
    await canceledRunningTask.getByText("已取消", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    await preservedQueuedTask.getByText("排队中", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    const preservedQueueRemove = preservedQueuedTask.getByRole("button", { name: "从排队中取出", exact: true });
    await preservedQueueRemove.waitFor({ state: "visible", timeout: 10_000 });
    const productionRequestsAfterCancel = productionRequests();
    if (productionRequestsAfterCancel !== productionRequestsBeforeCancel + 1) {
      throw new Error(`Canceling the current DSH Turn unexpectedly dropped or executed the preserved queued task (production requests ${String(productionRequestsBeforeCancel)} → ${String(productionRequestsAfterCancel)}).`);
    }
    await preservedQueueRemove.click();
    await preservedQueuedTask.getByText("已取消", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    if (productionRequests() !== productionRequestsBeforeCancel + 1) {
      throw new Error(`Removing the preserved queued task dispatched it anyway (production requests ${String(productionRequestsBeforeCancel)} → ${String(productionRequests())}).`);
    }

    const beforeBatch = await latestSeq(origin, s.dramaSession);
    await productionTabs.getByRole("tab", { name: "分镜", exact: true }).click();
    await requestGeneration(page.locator(".oh-story-production-actions"), "批量生成视频", "video");
    const batchTask = taskFor("BATCH-VIDEOS");
    await batchTask.getByRole("button", { name: "停止当前生成", exact: true })
      .waitFor({ state: "visible", timeout: 10_000 });
    const batchJobId = await batchTask.getAttribute("data-job-id");
    if (batchJobId === null) throw new Error("Batch production task did not expose its stable projection id.");
    const partialBatchOutput = `剧集/EP001/制作成果/SHOT-EP001-003/SHOT-EP001-003-${batchJobId}.mp4`;
    await mkdir(dirname(join(world.dramaRoot, partialBatchOutput)), { recursive: true });
    await cp(videoMediaFixture, join(world.dramaRoot, partialBatchOutput));
    const partialWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(s.dramaSession)}`);
    const partialWorkspace = await partialWorkspaceResponse.json() as { readonly files?: readonly { readonly path: string }[] };
    if (!partialWorkspaceResponse.ok || !partialWorkspace.files?.some((file) => file.path === partialBatchOutput)) {
      throw new Error(`Partial batch output was not visible through the Agent FileSystem: ${JSON.stringify({ batchJobId, partialBatchOutput, partialWorkspace })}`);
    }
    await page.getByRole("button", { name: "刷新项目文件", exact: true }).click();
    try {
      await batchTask.getByText("1/22 个结果", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    } catch (error) {
      const batchTaskCount = await batchTask.count();
      const productionSummary = page.locator(".oh-story-production-summary");
      const productionSummaryCount = await productionSummary.count();
      const main = page.locator("main");
      const mainCount = await main.count();
      const diagnostic = {
        batchJobId,
        partialBatchOutput,
        batchTaskCount,
        taskText: batchTaskCount === 0 ? undefined : await batchTask.innerText(),
        shotThreeVersions: await page.locator(".oh-story-version-strip[aria-label^='SHOT-EP001-003']").count(),
        productionSummary: productionSummaryCount === 0 ? undefined : await productionSummary.textContent(),
        selectedTabs: await page.getByRole("tab", { selected: true }).allTextContents(),
        mainText: mainCount === 0 ? undefined : (await main.innerText()).slice(0, 4_000),
        pageErrors: scope.tripwire.pageErrors
      };
      throw new Error(`Partial batch output did not reconcile in the Browser projection: ${JSON.stringify(diagnostic)}`, { cause: error });
    }
    // The partial result is reconciled while the Turn still runs; the finished-Turn notice needs it ended.
    mock.release("production");
    await waitForCompletedTurn(origin, s.dramaSession, beforeBatch, world.turnTimeout);
    await batchTask.getByText("这一轮已结束，找到 1/22 个生成结果。先刷新看看，避免重复扣费。", { exact: true })
      .waitFor({ state: "visible", timeout: 15_000 });

    // Fill all videos; the explicitly selected delivery IMG must still win
    // over shot one's new video and dispatch a genuine mixed sequence.
    const readyVideoPaths = Array.from({ length: 22 }, (_, index) => {
      const shotId = `SHOT-EP001-${String(index + 1).padStart(3, "0")}`;
      return `剧集/EP001/制作成果/${shotId}/${shotId}-ready-smoke.mp4`;
    });
    await Promise.all(readyVideoPaths.map(async (path) => {
      await mkdir(dirname(join(world.dramaRoot, path)), { recursive: true });
      await cp(videoMediaFixture, join(world.dramaRoot, path));
    }));
    await page.getByRole("button", { name: "刷新项目文件", exact: true }).click();
    await productionTabs.getByRole("tab", { name: "成片", exact: true }).click();
    await page.getByText("已可合成", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    const composeButton = page.getByRole("button", { name: "合成成片", exact: true });
    if (!await composeButton.isEnabled()) throw new Error("A complete mixed sequence still blocked composition.");
    const sequenceRows = page.locator(".oh-story-sequence > ol > li");
    if (await sequenceRows.first().locator("img").count() !== 1 || await sequenceRows.nth(1).locator("video").count() !== 1) {
      throw new Error("Mixed composition did not preview its actual image and video source types.");
    }
    if (new URL((await sequenceRows.first().locator("img").getAttribute("src")) ?? "", origin).searchParams.get("path") !== explicitStillPath) {
      throw new Error("A new video silently replaced the creator's explicit static IMG source.");
    }
    await page.getByRole("button", { name: "收起原生 Chat", exact: true }).click();
    await resizeTo(page, { width: 500, height: 900 });
    const sequenceOverflow = await page.locator(".oh-story-sequence").evaluate((element) => element.scrollWidth - element.clientWidth);
    if (sequenceOverflow > 1) throw new Error(`500px sequence source controls overflowed by ${String(sequenceOverflow)}px.`);
    const compactSourcePicker = page.getByRole("combobox", { name: "选择 攥紧的茶杯 成片素材" });
    await compactSourcePicker.scrollIntoViewIfNeeded();
    const compactSourcePickerBox = await compactSourcePicker.boundingBox();
    if (!await compactSourcePicker.isVisible() || compactSourcePickerBox === null || compactSourcePickerBox.width < 100 || compactSourcePickerBox.height < 20) {
      throw new Error(`500px sequence source selector is not usable: ${JSON.stringify(compactSourcePickerBox)}`);
    }
    await resizeTo(page, { width: 1_440, height: 900 });
    await page.getByRole("button", { name: "展开原生 Chat", exact: true }).click();
    const beforeComposition = await latestSeq(origin, s.dramaSession);
    mock.hold("production");
    await composeButton.click();
    await page.locator(SESSION_SLOT).getByText("IMG-ZHOUBOSEN-SHEET · 静帧", { exact: false }).last()
      .waitFor({ state: "visible", timeout: 10_000 });
    const compositionTask = page.locator(".oh-story-task-board article").filter({ hasText: "成片" }).first();
    await compositionTask.getByRole("button", { name: "停止当前生成", exact: true })
      .waitFor({ state: "visible", timeout: 10_000 });
    const compositionJobId = await compositionTask.getAttribute("data-job-id");
    if (compositionJobId === null) throw new Error("Composition task did not expose its stable projection id.");
    // Every composition renders to the same upstream path, so a second one dispatched now
    // would be completed by this one's cut.
    await productionTabs.getByRole("tab", { name: "成片", exact: true }).click();
    if (await composeButton.isEnabled()) throw new Error("合成成片 stayed available while the first assembly was still in flight.");
    await page.locator(".oh-story-tasks-trigger").click();
    // short-drama-edit renders to this fixed path; the job correlates on the deliverable.
    const compositionOutput = "剧集/EP001/制作成果/成片/成片.mp4";
    await mkdir(dirname(join(world.dramaRoot, compositionOutput)), { recursive: true });
    await cp(videoMediaFixture, join(world.dramaRoot, compositionOutput));
    await page.getByRole("button", { name: "刷新项目文件", exact: true }).click();
    await compositionTask.getByText("已完成", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
    mock.release("production");
    await waitForCompletedTurn(origin, s.dramaSession, beforeComposition, world.turnTimeout);
  }
  await dramaWorkspaceTabs.getByRole("tab", { name: "文稿", exact: true }).click();
  await selectFile(page, "剧集/EP001/视频提示词.md");
  await page.getByRole("article", { name: "剧集/EP001/视频提示词.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
  await captureDemoFrame(page, "drama", 4);
  await openFolder(page, "EP002");
  await selectFile(page, "剧集/EP002/分镜.md");
  await page.getByRole("article", { name: "剧集/EP002/分镜.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
  await productionTab.click();
  await productionTabs.getByRole("tab", { name: "分镜", exact: true }).click();
  await page.locator(".oh-story-shot-card").first().waitFor({ state: "visible", timeout: 10_000 });
  if (await page.locator(".oh-story-shot-card").count() !== 22
    || await page.locator(".oh-story-shot-card").first().getByText("SHOT-EP002-001", { exact: true }).count() !== 1
    || await page.locator(".oh-story-shot-card .oh-story-media-preview").count() !== 0) {
    throw new Error("EP002 production projection leaked EP001 media or task state.");
  }
  await page.locator(".oh-story-shot-card").first().locator("h3").click();
  await productionTabs.getByRole("tab", { name: "设定", exact: true }).click();
  const crossEpisodeMedia = page.locator(".oh-story-media-library-grid > article").filter({ has: page.locator('strong[title^="剧集/EP001/"]') });
  if (await crossEpisodeMedia.count() < 3) throw new Error("EP002 could not discover reusable EP001 project media.");
  const ep2Reference = crossEpisodeMedia.filter({ has: page.locator(`strong[title=${JSON.stringify(productionMediaPath)}]`) })
    .getByRole("button", { name: /^(?:设为|取消) 攥紧的茶杯 的参考$/u });
  await ep2Reference.click();
  await waitForValue(() => ep2Reference.getAttribute("aria-pressed"), (pressed) => pressed === "true", "EP002 could not attach an EP001 image as an explicit cross-episode reference");
  await productionTabs.getByRole("tab", { name: "画布", exact: true }).click();
  const secondEpisodeCanvasLeft = Number.parseFloat(await page.locator(".oh-story-canvas article").first().evaluate((element) => getComputedStyle(element).left));
  if (secondEpisodeCanvasLeft !== 80) throw new Error("EP002 inherited EP001 canvas coordinates.");
  await dramaWorkspaceTabs.getByRole("tab", { name: "文稿", exact: true }).click();
  await openFolder(page, "EP001");
  await selectFile(page, "剧集/EP001/分镜.md");
  await productionTab.click();
  await page.locator(".oh-story-tasks-trigger").click();
  if (!world.useRealDeepSeek && await page.locator(".oh-story-task-board article").count() < 6) {
    throw new Error("EP001 task projection was not restored after switching episodes.");
  }
  await productionTabs.getByRole("tab", { name: "画布", exact: true }).click();
  const restoredFirstEpisodeCanvasLeft = Number.parseFloat(await page.locator(".oh-story-canvas article").first().evaluate((element) => getComputedStyle(element).left));
  if (restoredFirstEpisodeCanvasLeft !== leftAfterKeyboardMove) throw new Error("EP001 canvas coordinates were not restored after switching episodes.");
  await productionTabs.getByRole("tab", { name: "分镜", exact: true }).click();
  if (await page.locator(".oh-story-shot-card").first().locator(".oh-story-version-strip").getByRole("button").first().getAttribute("data-selected") === null) {
    throw new Error("EP001 media-version selection was not restored after switching episodes.");
  }
  await dramaWorkspaceTabs.getByRole("tab", { name: "文稿", exact: true }).click();
  await selectFile(page, "剧集/EP001/视频提示词.md");
  await page.getByRole("article", { name: "剧集/EP001/视频提示词.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
  if (await page.getByRole("complementary", { name: "Agent 工作详情" }).count() !== 0) {
    throw new Error("Novel workspace still duplicates the official Agent activity UI.");
  }
}, { dependsOn: ["agent-tools"] });
