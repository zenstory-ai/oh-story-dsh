/** Three-column geometry and the Chat anchor contract at wide, medium and compact widths. */

import { dshAtLeast } from "../../native-dsh-helpers.js";
import { COMPOSER_SEAT, SESSION_PANEL_RESERVE_PROBE } from "../../../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import {
  WORKBENCH_SCROLLER,
  WORKBENCH_SESSION_SLOT,
  assertChatAnchorContract,
  assertTabFocused,
  compactWayBack,
  openFolder,
  openGroup,
  resizeTo,
  selectFile,
  selectSession,
  selectWorkbenchMode,
  settleLayout,
  documentEditor,
  documentPreview,
  panelToggle
} from "../browser.js";
import { dramaSessionTitle } from "../fixtures.js";
import { browserScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const dramaLayoutScenario = browserScenario<SmokeWorld>("drama-layout", async (world, scope) => {
  const s = await world.sessions();
  const page = await scope.open();
  // The drama workbench with its documents and native Chat both open: the three-column layout.
  await selectSession(page, s.dramaWorkspace.title, dramaSessionTitle);
  await selectWorkbenchMode(page, "短剧");
  const dramaWorkspaceTabs = page.getByRole("tablist", { name: "短剧工作区" });
  await dramaWorkspaceTabs.waitFor({ state: "visible", timeout: 10_000 });
  await panelToggle(page, "目录", false).click();
  await page.getByRole("navigation", { name: "短剧项目文件" }).waitFor({ state: "visible", timeout: 10_000 });
  await panelToggle(page, "对话", false).click();
  await panelToggle(page, "对话", true).waitFor({ state: "visible", timeout: 10_000 });
  await openGroup(page, "剧集");
  await openFolder(page, "EP001");
  await selectFile(page, "剧集/EP001/视频提示词.md");
  await documentPreview(page, "剧集/EP001/视频提示词.md").waitFor({ state: "visible", timeout: 10_000 });
  await settleLayout(page);
  const treeBox = await page.locator(".oh-story-tree").boundingBox();
  const editorBox = await page.locator(".oh-story-editor").boundingBox();
  const chatLocator = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`);
  const chatBox = await chatLocator.boundingBox();
  const composerLocator = page.locator(COMPOSER_SEAT);
  const composerBox = await composerLocator.boundingBox();
  if (treeBox === null || editorBox === null || chatBox === null || composerBox === null) throw new Error("Missing three-column layout box.");
  const geometry = {
    ordered: treeBox.x + treeBox.width <= editorBox.x + 1 && editorBox.x + editorBox.width <= chatBox.x + 1,
    composerInsideChat: composerBox.x >= chatBox.x - 1 && composerBox.x + composerBox.width <= chatBox.x + chatBox.width + 1,
    widths: [treeBox.width, editorBox.width, chatBox.width]
  };
  if (!geometry.ordered || !geometry.composerInsideChat || geometry.widths.some((width) => width < 120)) {
    throw new Error(`Invalid three-column geometry: ${JSON.stringify(geometry)}`);
  }
  const scrollerLocator = page.locator(WORKBENCH_SCROLLER);
  // 0.2.3-alpha.4+ docks the Session panel by default (a fresh DSH home has no stored preference),
  // and the docked panel asks DSH to pad the scrollport's end. The workbench cancels that inset:
  // at 1440×900 the Chat column must reach the scrollport's end edge instead of leaving a blank strip.
  if (dshAtLeast(world.dshVersion, "0.2.3-alpha.4")) {
    const reserving = await page.locator(SESSION_PANEL_RESERVE_PROBE).count();
    if (reserving === 0) throw new Error("The docked Session panel did not ask for an end reserve; the 1440px reserve check would prove nothing.");
  }
  const endReserve = await scrollerLocator.evaluate((element) => ({
    paddingInlineEnd: Number.parseFloat(getComputedStyle(element).paddingInlineEnd),
    contentRight: element.getBoundingClientRect().left + element.clientLeft + element.clientWidth
  }));
  if (endReserve.paddingInlineEnd > 0.5 || chatBox.x + chatBox.width < endReserve.contentRight - 2 || chatBox.width < 320) {
    throw new Error(`The Session panel's end reserve squeezed the workbench at 1440px: ${JSON.stringify({ endReserve, chatBox })}`);
  }
  if (await scrollerLocator.getAttribute("data-oh-story-layout") !== "wide") {
    throw new Error("Workbench did not derive its wide layout from the conversation container.");
  }
  await assertChatAnchorContract(page, chatLocator, scrollerLocator, composerLocator, "wide");
  const scrollViewport = await scrollerLocator.boundingBox();
  if (scrollViewport === null) throw new Error("Missing conversation scroll viewport.");
  const priorMinHeight = await chatLocator.evaluate((element) => element.style.minHeight);
  const viewportHeight = await scrollerLocator.evaluate((element) => element.clientHeight);
  await chatLocator.evaluate((element, height) => { element.style.minHeight = height; }, `${String(viewportHeight * 4)}px`);
  const scrollHeight = await scrollerLocator.evaluate((element) => element.scrollHeight);
  const composerScroll: { readonly top: number; readonly visible: boolean }[] = [];
  for (const top of [0, (scrollHeight - viewportHeight) / 2, scrollHeight]) {
    await scrollerLocator.evaluate((element, nextTop) => { element.scrollTo({ top: nextTop }); }, top);
    await settleLayout(page);
    const input = await composerLocator.boundingBox();
    if (input === null) throw new Error("Official Composer disappeared while scrolling.");
    composerScroll.push({
      top: input.y,
      visible: input.y >= scrollViewport.y - 1 && input.y + input.height <= scrollViewport.y + scrollViewport.height + 1
    });
  }
  await chatLocator.evaluate((element, height) => { element.style.minHeight = height; }, priorMinHeight);
  await scrollerLocator.evaluate((element) => { element.scrollTo({ top: 0 }); });
  if (composerScroll.some((sample) => !sample.visible) || Math.max(...composerScroll.map((sample) => sample.top)) - Math.min(...composerScroll.map((sample) => sample.top)) > 1) {
    throw new Error(`Official Composer did not remain fixed while Chat scrolled: ${JSON.stringify(composerScroll)}`);
  }
  // DSH's navigation/sidebar width differs by platform and font metrics.
  // Calibrate the browser until the conversation center itself is just wide
  // enough for the work beside Chat (720px) instead of guessing a viewport.
  let narrowViewportWidth = 942;
  let narrowScroller = { clientWidth: 0, scrollWidth: 0 };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await resizeTo(page, { width: narrowViewportWidth, height: 900 });
    narrowScroller = await scrollerLocator.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth
    }));
    if (narrowScroller.clientWidth >= 720 && narrowScroller.clientWidth < 860) break;
    narrowViewportWidth += 740 - narrowScroller.clientWidth;
  }
  // Three columns no longer fit: the tree is a drawer over the document.
  const narrowTreeColumn = await page.locator(".oh-story-tree").boundingBox();
  await panelToggle(page, "目录", false).click();
  const narrowTree = await page.locator(".oh-story-tree").boundingBox();
  const narrowEditor = await page.locator(".oh-story-editor").boundingBox();
  const narrowChat = await chatLocator.boundingBox();
  const narrowWorkbench = await page.locator(".oh-story-split-surface").evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth
  }));
  if (narrowTreeColumn !== null || narrowTree === null || narrowEditor === null || narrowChat === null
    || narrowScroller.clientWidth < 720
    || await scrollerLocator.getAttribute("data-oh-story-layout") !== "medium"
    || narrowWorkbench.scrollWidth > narrowWorkbench.clientWidth + 1
    || narrowTree.width < 180 || narrowEditor.width < 319 || narrowChat.width < 359) {
    throw new Error(`Workbench overflowed the minimum DSH center width: ${JSON.stringify({ narrowViewportWidth, narrowScroller, narrowWorkbench, narrowTreeColumn, narrowTree, narrowEditor, narrowChat })}`);
  }
  await assertChatAnchorContract(page, chatLocator, scrollerLocator, composerLocator, "medium");
  await openGroup(page, "剧集");
  await openFolder(page, "EP001");
  const compactPath = "剧集/EP001/分镜.md";
  await selectFile(page, compactPath);
  await documentPreview(page, compactPath).waitFor({ state: "visible", timeout: 10_000 });
  await resizeTo(page, { width: 500, height: 900 });
  // A narrower window keeps the document; 对话 gives Chat the whole surface. One switch holds all three panes.
  const dramaCompactSwitch = page.getByRole("group", { name: "窄屏短剧工作台" });
  if (await dramaWorkspaceTabs.isVisible()) throw new Error("500px drama workbench repeated 制作 in its toolbar and in the pane switch.");
  await dramaCompactSwitch.getByRole("button", { name: "对话", exact: true }).click();
  await composerLocator.waitFor({ state: "visible", timeout: 10_000 });
  const compactScroller = await scrollerLocator.evaluate((element) => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }));
  const compactChatBoxes = await Promise.all([
    chatLocator.boundingBox(), composerLocator.boundingBox(),
    composerLocator.getByRole("button", { name: /^(?:Select model|选择模型)/u }).boundingBox(),
    composerLocator.getByRole("button", { name: /^(?:Send message|发送消息)$/u }).boundingBox()
  ]);
  if (compactChatBoxes.some((box) => box === null)) throw new Error("Compact Chat mode lost native DSH controls.");
  const compactVisible = (compactChatBoxes as Exclude<(typeof compactChatBoxes)[number], null>[])
    .every((box) => box.x >= -1 && box.x + box.width <= 501);
  const compactEditorWhileChatOpen = await page.locator(".oh-story-editor").boundingBox();
  const compactTreeWhileChatOpen = await page.locator(".oh-story-tree").boundingBox();
  const pageOverflow = await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - document.documentElement.clientWidth);
  if (!compactVisible || compactEditorWhileChatOpen !== null || compactTreeWhileChatOpen !== null
    || await scrollerLocator.getAttribute("data-oh-story-layout") !== "compact" || pageOverflow > 1) {
    throw new Error(`500px Chat mode did not give the native conversation the compact surface: ${JSON.stringify({ compactScroller, compactChatBoxes, compactEditorWhileChatOpen, compactTreeWhileChatOpen, pageOverflow })}`);
  }
  await assertChatAnchorContract(page, chatLocator, scrollerLocator, composerLocator, "compact");
  await compactWayBack(dramaCompactSwitch).click();
  await page.locator(".oh-story-editor").waitFor({ state: "visible", timeout: 10_000 });
  await panelToggle(page, "目录", false).click();
  const compactFileTextWidth = await page.locator(`button[data-file-path=${JSON.stringify(compactPath)}]`).evaluate((element) => {
    const style = getComputedStyle(element);
    return element.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
  });
  const compactHeaderWidth = await page.locator(".oh-story-editor-path > strong").evaluate((element) => element.getBoundingClientRect().width);
  if (compactFileTextWidth < 32 || compactHeaderWidth < 40) {
    throw new Error(`500px document mode made the project tree or editor unreadable: ${JSON.stringify({ compactFileTextWidth, compactHeaderWidth })}`);
  }
  await panelToggle(page, "目录", true).click();
  await dramaCompactSwitch.getByRole("button", { name: "制作", exact: true }).click();
  await page.getByRole("tab", { name: "分镜", exact: true }).click();
  await page.locator(".oh-story-shot-card").first().waitFor({ state: "visible", timeout: 10_000 });
  const compactShotHeadingWidth = await page.getByRole("heading", { name: "攥紧的茶杯", exact: true }).first().evaluate((element) => element.getBoundingClientRect().width);
  const compactProductionOverflow = await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - document.documentElement.clientWidth);
  const compactProduction = await page.locator(".oh-story-production").evaluate((element) => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }));
  if (compactShotHeadingWidth < 32 || compactProductionOverflow > 1 || compactProduction.scrollWidth > compactProduction.clientWidth + 1) {
    throw new Error(`500px production view overflowed or made its shot list unreadable: ${JSON.stringify({ compactShotHeadingWidth, compactProductionOverflow, compactProduction })}`);
  }
  // The tabs of the wide toolbar answer to the arrow keys.
  await resizeTo(page, { width: 1_440, height: 900 });
  const dramaProductionTab = dramaWorkspaceTabs.getByRole("tab", { name: "制作", exact: true });
  const dramaDocumentsTab = dramaWorkspaceTabs.getByRole("tab", { name: "文稿", exact: true });
  await dramaProductionTab.focus();
  await dramaProductionTab.press("ArrowRight");
  await assertTabFocused(dramaDocumentsTab, "ArrowRight did not move the drama workspace tabs to 文稿.", true);
  await dramaDocumentsTab.press("ArrowLeft");
  await assertTabFocused(dramaProductionTab, "ArrowLeft did not move the drama workspace tabs to 制作.", true);
  await dramaProductionTab.press("ArrowRight");
  await assertTabFocused(dramaDocumentsTab, "ArrowRight did not return the drama workspace tabs to 文稿.", true);
  await resizeTo(page, { width: 500, height: 900 });
  await panelToggle(page, "目录", false).waitFor({ state: "visible", timeout: 10_000 });
  await page.getByRole("tab", { name: "编辑" }).click();
  const compactSource = documentEditor(page, compactPath);
  await compactSource.press("End");
  await compactSource.type(" ");
  const compactHeaderControls = await page.locator(".oh-story-editor-actions").evaluate((element) => {
    const editor = element.closest(".oh-story-editor")?.getBoundingClientRect();
    const tabs = element.querySelector(".oh-story-editor-tabs")?.getBoundingClientRect();
    const save = element.querySelector(".oh-story-save")?.getBoundingClientRect();
    const discuss = element.querySelector(".oh-document-discuss")?.getBoundingClientRect();
    return { editor, tabs, save, discuss };
  });
  if (compactHeaderControls.editor === undefined || compactHeaderControls.tabs === undefined || compactHeaderControls.save === undefined || compactHeaderControls.discuss === undefined
    || compactHeaderControls.save.right > compactHeaderControls.tabs.left + 1
    || compactHeaderControls.save.left < compactHeaderControls.editor.left - 1
    || compactHeaderControls.tabs.right > compactHeaderControls.discuss.left + 1
    || compactHeaderControls.discuss.right > compactHeaderControls.editor.right + 1) {
    throw new Error(`500px dirty editor controls overlapped or escaped the editor: ${JSON.stringify(compactHeaderControls)}`);
  }
});
