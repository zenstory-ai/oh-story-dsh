/**
 * Page helpers shared by the browser scenarios: navigation through DSH's sidebar, the plugin's
 * tree and tabs, layout synchronization, and the geometry contracts several workbenches assert.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";

import {
  CHAT_FLOW_KEY,
  CHAT_RUNNING,
  COMPOSER_SEAT,
  CONVERSATION_CONTENT,
  CONVERSATION_SESSION_ATTRIBUTE,
  CONVERSATION_VARIANT_ATTRIBUTE,
  OWNED,
  PROGRAM_CALL,
  STEP_PROCESS,
  STEP_PROCESS_CONTENT,
  owned
} from "../../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { documentTitle } from "../../packages/dsh-plugin/src/client/file-tree.js";

/** DSH's notice on a failed turn, in the two languages a scenario may run in. */
export const TURN_FAILED = /This turn failed|本轮运行失败/u;

/** ChatFlow may wrap rows in its slot; nested process rows do not belong to the main tail. */
export const CHAT_FLOW_ROW_SELECTOR = `:is(${CHAT_FLOW_KEY}, ${CHAT_RUNNING}):not(${STEP_PROCESS_CONTENT} *)`;
/** The scrollport, Composer seat, session slot and transcript column as the workbench bridge tags them. */
export const WORKBENCH_SCROLLER = owned(OWNED.scroller);
export const WORKBENCH_SESSION_SLOT = owned(OWNED.sessionSlot);

const demoFramesDirectory = process.env.OH_STORY_DEMO_FRAMES_DIR;
const gameEvidenceDirectory = process.env.OH_STORY_GAME_E2E_DIR;
const dramaEvidenceDirectory = process.env.OH_STORY_DRAMA_E2E_DIR;
export const capturingDemo = demoFramesDirectory !== undefined;

/**
 * Wait until the page has rendered `size` and every open workbench has finished the layout passes
 * that size causes: the plugin publishes `--oh-story-scroll-height` from each pass, and the Chat
 * keeps re-wrapping for a few frames after a resize, so the scrollport's geometry must also hold
 * still for three consecutive animation frames. This replaces fixed sleeps after `setViewportSize`.
 */
export async function settleLayout(page: Page, size?: { readonly width: number; readonly height: number }): Promise<void> {
  await page.evaluate(() => { (globalThis as { __ohSmokeSettle?: unknown }).__ohSmokeSettle = undefined; });
  await page.waitForFunction(({ width, height, scrollerAttribute, openAttribute }) => {
    if (width !== undefined && (window.innerWidth !== width || window.innerHeight !== height)) return false;
    const scrollers = [...document.querySelectorAll<HTMLElement>(`[${scrollerAttribute}]`)]
      .filter((element) => element.getBoundingClientRect().width > 0);
    const published = scrollers.every((element) => !element.hasAttribute(openAttribute)
      || element.style.getPropertyValue("--oh-story-scroll-height") === `${String(element.clientHeight)}px`);
    const signature = JSON.stringify([window.innerWidth, window.innerHeight, ...scrollers.map((element) => [
      element.clientWidth, element.clientHeight, element.scrollHeight, Math.round(element.scrollTop), element.dataset.ohStoryLayout ?? ""
    ])]);
    const state = globalThis as { __ohSmokeSettle?: { signature: string; frames: number } };
    if (state.__ohSmokeSettle?.signature === signature) state.__ohSmokeSettle.frames += 1;
    else state.__ohSmokeSettle = { signature, frames: 0 };
    return published && state.__ohSmokeSettle.frames >= 3;
  }, { width: size?.width, height: size?.height, scrollerAttribute: OWNED.scroller, openAttribute: OWNED.open }, { polling: "raf", timeout: 10_000 });
}

/** Resize, then wait for the layout that size produces; see {@link settleLayout}. */
export async function resizeTo(page: Page, size: { readonly width: number; readonly height: number }): Promise<void> {
  await page.setViewportSize(size);
  await settleLayout(page, size);
}

/** Wait for webfonts and a settled layout, so a capture shows the frame a reader would see. */
async function settleForCapture(page: Page): Promise<void> {
  await page.evaluate(async () => { await document.fonts.ready; });
  await settleLayout(page);
}

export async function captureDemoFrame(page: Page, workbench: "story" | "drama" | "game" | "video", index: number): Promise<void> {
  if (demoFramesDirectory === undefined) return;
  await mkdir(demoFramesDirectory, { recursive: true });
  await settleForCapture(page);
  await page.screenshot({
    path: join(demoFramesDirectory, `${workbench}-${String(index).padStart(2, "0")}.png`),
    animations: "disabled"
  });
}

export async function captureGameEvidence(page: Page, name: string): Promise<void> {
  if (gameEvidenceDirectory === undefined) return;
  await mkdir(gameEvidenceDirectory, { recursive: true });
  const collapse = page.getByRole("button", { name: /^(?:Collapse sidebar|收起侧边栏)$/u }).first();
  if (await collapse.isVisible()) {
    await collapse.click();
    await page.getByRole("button", { name: /^(?:Open sidebar|打开侧边栏)$/u }).first().waitFor({ state: "visible", timeout: 10_000 });
  }
  await settleForCapture(page);
  await page.screenshot({ path: join(gameEvidenceDirectory, `${name}.png`), animations: "disabled" });
}

export async function captureDramaEvidence(page: Page, name: string): Promise<void> {
  if (dramaEvidenceDirectory === undefined) return;
  await mkdir(dramaEvidenceDirectory, { recursive: true });
  await settleForCapture(page);
  await page.screenshot({ path: join(dramaEvidenceDirectory, `${name}.png`), animations: "disabled" });
}

export async function prepareDemoSurface(page: Page): Promise<void> {
  if (demoFramesDirectory === undefined) return;
  const collapse = page.getByRole("button", { name: /^(?:Collapse sidebar|收起侧边栏)$/u }).first();
  const opened = page.getByRole("button", { name: /^(?:Open sidebar|打开侧边栏)$/u }).first();
  // Every workbench prepares the same surface, so later captures find it collapsed already.
  if (await opened.isVisible()) return;
  await collapse.waitFor({ state: "visible", timeout: 10_000 });
  await collapse.click();
  await opened.waitFor({ state: "visible", timeout: 10_000 });
  await settleLayout(page);
}

/**
 * The narrow-layout 制作/对话 switch is a group of two pressed-state toggles. The studio toggle
 * controls a plugin element; the conversation toggle controls nothing by id, because DSH's Chat
 * is not the plugin's to relabel — and the plugin leaves DSH's Chat root without tab semantics.
 * Beside Chat only the way back is left (`compactWayBack`).
 */
export async function compactSwitchContract(page: Page, studio: Locator, chat: Locator): Promise<Record<string, unknown>> {
  const controlled = await studio.getAttribute("aria-controls");
  const studioTarget = controlled === null ? null : page.locator(`[id=${JSON.stringify(controlled)}]`);
  // The pressed toggle must also look pressed: its fill, colour or weight differs from the other's.
  const look = (button: Locator): Promise<string> => button.evaluate((element) => {
    const style = getComputedStyle(element);
    return JSON.stringify([style.backgroundColor, style.color, style.fontWeight]);
  });
  return {
    studioControlsPlugin: studioTarget !== null && await studioTarget.evaluate((element) => element.closest(".oh-story-split-surface") !== null),
    chatControlsNothing: await chat.getAttribute("aria-controls") === null,
    pressed: [await studio.getAttribute("aria-pressed"), await chat.getAttribute("aria-pressed")],
    looks: [await look(studio), await look(chat)],
    chatRootUntouched: await page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)[role="tabpanel"]`).count() === 0
  };
}

/** The one button of the narrow switch while Chat fills the surface: 回到文稿 or 回到制作. */
export function compactWayBack(group: Locator): Locator {
  return group.getByRole("button", { name: /^回到(?:文稿|制作)$/u });
}

export function compactSwitchHolds(contract: Record<string, unknown>): boolean {
  const pressed = contract.pressed as readonly (string | null)[];
  const looks = contract.looks as readonly string[];
  return contract.studioControlsPlugin === true && contract.chatControlsNothing === true && contract.chatRootUntouched === true
    && pressed.filter((value) => value === "true").length === 1 && pressed.every((value) => value === "true" || value === "false")
    && looks.length === 2 && looks[0] !== looks[1];
}

/** The active workbench as the plugin publishes it on the scrollport, two frames after the switch. */
export async function assertActiveWorkbench(page: Page, expected: string): Promise<void> {
  await page.waitForFunction((mode) => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-workbench") === mode, expected);
  await page.evaluate(() => new Promise<void>((accept) => { requestAnimationFrame(() => { requestAnimationFrame(() => { accept(); }); }); }));
  const actual = await page.locator(WORKBENCH_SCROLLER).getAttribute("data-oh-story-workbench");
  if (actual !== expected) throw new Error(`A hidden document workspace stole navigation: expected ${expected}, got ${String(actual)}`);
}

/** The Composer's text, whether DSH renders a textarea or a contenteditable. */
export async function composerText(composer: Locator): Promise<string> {
  return composer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent ?? "");
}

export async function ensureOpen(summary: ReturnType<Page["locator"]>): Promise<void> {
  const details = summary.locator("..");
  const open = await details.evaluate((element) => (element as HTMLDetailsElement).open);
  if (!open) await summary.click();
}

export async function openGroup(page: Page, label: string): Promise<void> {
  const summary = page.locator(".oh-story-file-group > summary").filter({ hasText: new RegExp(`^${label}\\d+$`, "u") }).first();
  await summary.waitFor({ state: "visible", timeout: 10_000 });
  await ensureOpen(summary);
}

export async function openFolder(page: Page, label: string): Promise<void> {
  const summary = page.locator(".oh-story-file-folder > summary").filter({ hasText: new RegExp(`^${label}\\d+$`, "u") }).first();
  await summary.waitFor({ state: "visible", timeout: 10_000 });
  await ensureOpen(summary);
}

/** DSH 0.1.2 folds a completed Turn's tool calls behind a turn-process disclosure. */
export async function expandTurnProcesses(page: Page): Promise<void> {
  // DSH 0.1.7 also folds a Turn's tool rows into step-process groups whose header sits in a
  // wrapper that is hidden while the group is not grouped.
  const collapsed = page.locator([
    'button[data-turn-process][aria-expanded="false"]',
    `${STEP_PROCESS} > div:not([hidden]) > button[aria-controls][aria-expanded="false"]`,
    // Agent Mode keeps the file rows inside the program's own row.
    `${PROGRAM_CALL}:not(:has([aria-expanded="true"])) [aria-expanded="false"]`
  ].join(", "));
  // Each click re-renders the flow, so re-resolve the first collapsed toggle every round.
  for (let round = 0; round < 32 && await collapsed.count() > 0; round += 1) {
    await collapsed.first().click();
  }
}

/** Empty DSH's Composer. Its editor can miss a clear that comes before it has taken up the selection. */
export async function clearComposer(composer: Locator): Promise<void> {
  await expect(async () => {
    await composer.fill("");
    expect(await composer.evaluate((element) => element instanceof HTMLTextAreaElement ? element.value : element.textContent)).toBe("");
  }).toPass({ timeout: 10_000 });
}

export async function selectFile(page: Page, path: string): Promise<void> {
  const button = page.locator(`button[data-file-path=${JSON.stringify(path)}]`);
  await button.waitFor({ state: "visible", timeout: 10_000 });
  await button.click();
}

/** A document's rendered text; like every control that opens it, named by the title the creator sees. */
export function documentPreview(scope: Page | Locator, path: string): Locator {
  return scope.getByRole("article", { name: `${documentTitle(path)} 渲染预览`, exact: true });
}

export function documentEditor(scope: Page | Locator, path: string): Locator {
  return scope.getByRole("textbox", { name: documentTitle(path), exact: true });
}

/** The toolbar's 目录 or 对话 button while its panel is open or closed; the compact 对话 switch has no such state. */
export function panelToggle(scope: Page | Locator, name: "目录" | "对话", expanded: boolean): Locator {
  return scope.getByRole("button", { name, exact: true, expanded });
}

export async function workspaceInSidebar(page: Page, workspaceTitle: string): Promise<Locator> {
  const workspaceRow = page.getByRole("treeitem").filter({ hasText: workspaceTitle }).first();
  const open = page.getByRole("button", { name: /^(?:Open sidebar|打开侧边栏)$/u }).first();
  if (!await workspaceRow.isVisible() && await open.isVisible()) {
    try { await open.click({ timeout: 2_000 }); }
    catch (error) {
      // A responsive/sidebar transition can remove the Open button while the
      // click waits for stability. Accept only the already-open destination.
      if (!await workspaceRow.isVisible()) throw error;
    }
  }
  await workspaceRow.waitFor({ state: "visible", timeout: 10_000 });
  // DSH may expand the active Workspace on its own right after navigation, so a single
  // check-then-click can collapse a row that was just expanding. Converge on the expanded state.
  const expandedWithin = async (milliseconds: number): Promise<boolean> => {
    const deadline = Date.now() + milliseconds;
    do {
      if (await workspaceRow.getAttribute("aria-expanded") === "true") return true;
      await page.waitForTimeout(100);
    } while (Date.now() < deadline);
    return false;
  };
  for (let attempt = 0; !await expandedWithin(attempt === 0 ? 750 : 2_000); attempt += 1) {
    if (attempt === 4) throw new Error(`Workspace ${workspaceTitle} did not stay expanded in the DSH sidebar.`);
    await workspaceRow.click();
  }
  return workspaceRow;
}

/**
 * Wait until the main Conversation shows a Session other than `previousId` and return its id. A blank
 * Session has no hierarchy header to read it from. Which Conversation is the main one is decided as
 * dsh-dom-contract's isMainConversation does (inlined: this runs in the page).
 */
export async function waitForOtherSession(page: Page, previousId: string | null): Promise<string> {
  const shown = await page.waitForFunction(({ previousId, contentSelector, sessionAttribute, variantAttribute }) => {
    const content = Array.from(document.querySelectorAll<HTMLElement>(contentSelector))
      .find((element) => element.getAttribute(variantAttribute) === "main" && element.getClientRects().length > 0);
    const id = content?.getAttribute(sessionAttribute) ?? null;
    return id !== null && id !== previousId ? id : false;
  }, { previousId, contentSelector: CONVERSATION_CONTENT, sessionAttribute: CONVERSATION_SESSION_ATTRIBUTE, variantAttribute: CONVERSATION_VARIANT_ATTRIBUTE });
  const id = await shown.jsonValue();
  if (id === false) throw new Error("DSH showed no Session.");
  return id;
}

/** Open a blank Session in a workspace that was added after the page loaded, so this browser has not seen it before. */
export async function openBlankSession(page: Page, workspaceTitle: string): Promise<string> {
  const previousId = await page.locator(CONVERSATION_CONTENT).first()
    .getAttribute(CONVERSATION_SESSION_ATTRIBUTE, { timeout: 10_000 });
  await (await workspaceInSidebar(page, workspaceTitle)).hover();
  await page.getByRole("button", { name: `New session in ${workspaceTitle}`, exact: true })
    .or(page.getByRole("button", { name: `在“${workspaceTitle}”中新建会话`, exact: true })).click();
  return waitForOtherSession(page, previousId);
}

/** DSH's Composer, whether it renders a textarea or a contenteditable. */
export function composerInput(page: Page): Locator {
  return page.locator(`${COMPOSER_SEAT} textarea, ${COMPOSER_SEAT} [contenteditable="true"]`).first();
}

export async function selectSession(page: Page, workspaceTitle: string, sessionTitle: string): Promise<void> {
  await workspaceInSidebar(page, workspaceTitle);
  const sessionRow = page.getByRole("treeitem").filter({ hasText: sessionTitle }).first();
  // DSH lists a workspace's five most recent Sessions and folds the older ones.
  const foldedSessions = page.getByText(/^(?:Show \d+ more sessions|展开其余 \d+ 个会话)$/u).first();
  await sessionRow.or(foldedSessions).first().waitFor({ state: "visible", timeout: 10_000 });
  if (!await sessionRow.isVisible()) await foldedSessions.click();
  await sessionRow.waitFor({ state: "visible", timeout: 10_000 });
  await sessionRow.click();
  // The compact sidebar can close after navigation. Verify the destination in
  // the conversation header instead of requiring its sidebar row to stay visible.
  // DSH 0.1.7 renders the current Session as plain text there, no longer as a button.
  await page.getByRole("navigation", { name: /^(?:Session hierarchy|会话层级)$/u })
    .getByText(sessionTitle, { exact: true })
    .waitFor({ state: "visible", timeout: 10_000 });
}

export async function assertChatAnchorContract(
  page: Page,
  chat: Locator,
  scroller: Locator,
  composer: Locator,
  expectedLayout: "wide" | "medium" | "compact"
): Promise<void> {
  await page.waitForFunction((layout) => (
    document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === layout
  ), expectedLayout);
  const anchor = chat.locator(`${CHAT_FLOW_ROW_SELECTOR}:visible`).last();
  let measurement: {
    readonly anchorBox: Awaited<ReturnType<Locator["boundingBox"]>>;
    readonly composerBox: Awaited<ReturnType<Locator["boundingBox"]>>;
    readonly chatBox: Awaited<ReturnType<Locator["boundingBox"]>>;
    readonly scrollPaddingBottom: number;
  } | undefined;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await anchor.evaluate(async (element) => {
      element.scrollIntoView({ block: "end" });
      await new Promise<void>((accept) => { requestAnimationFrame(() => { requestAnimationFrame(() => { accept(); }); }); });
    });
    const [anchorBox, composerBox, chatBox, scrollPaddingBottom] = await Promise.all([
      anchor.boundingBox(), composer.boundingBox(), chat.boundingBox(),
      scroller.evaluate((element) => Number.parseFloat(getComputedStyle(element).scrollPaddingBottom))
    ]);
    measurement = { anchorBox, composerBox, chatBox, scrollPaddingBottom };
    if (anchorBox !== null && composerBox !== null && chatBox !== null
      && anchorBox.y + anchorBox.height <= composerBox.y - 15
      && scrollPaddingBottom >= composerBox.height + 15
      && composerBox.x >= chatBox.x - 1
      && composerBox.x + composerBox.width <= chatBox.x + chatBox.width + 1) return;
  }
  throw new Error(`Chat anchor contract failed in ${expectedLayout} layout: ${JSON.stringify(measurement)}`);
}

export function workbenchSwitcher(scope: Page | Locator): Locator {
  return scope.getByRole("button", { name: /^创作工作台：/u }).first();
}

export async function selectWorkbenchMode(scope: Page | Locator, label: "小说" | "短剧" | "游戏" | "视频"): Promise<void> {
  const trigger = workbenchSwitcher(scope);
  await trigger.waitFor({ state: "visible", timeout: 10_000 });
  if ((await trigger.textContent())?.trim() === label) return;
  if (await trigger.getAttribute("aria-expanded") !== "true") {
    await trigger.click();
  }
  const menu = scope.getByRole("menu", { name: "创作工作台", exact: true });
  await menu.waitFor({ state: "visible", timeout: 10_000 });
  await menu.getByRole("menuitemradio", { name: label, exact: true }).click();
}

export async function visibleWorkbenchModesInMenu(scope: Page | Locator): Promise<string[]> {
  const trigger = workbenchSwitcher(scope);
  await trigger.waitFor({ state: "visible", timeout: 10_000 });
  const current = (await trigger.textContent())?.trim() ?? "";
  if (await trigger.getAttribute("aria-haspopup") !== "menu") {
    return current === "" ? [] : [current];
  }
  await trigger.click();
  const menu = scope.getByRole("menu", { name: "创作工作台", exact: true });
  await menu.waitFor({ state: "visible", timeout: 10_000 });
  const labels = await menu.locator('[role="menuitemradio"] > span').allTextContents();
  await trigger.page().keyboard.press("Escape");
  await menu.waitFor({ state: "detached", timeout: 10_000 });
  return labels.map((item) => item.trim());
}

export async function assertElementFocused(locator: Locator, message: string, timeoutMs = 3_000): Promise<void> {
  await expect.poll(() => locator.evaluate((element) => document.activeElement === element), { message, timeout: timeoutMs }).toBe(true);
}

export async function assertTabFocused(
  tab: Locator,
  message: string,
  requireTabIndexZero = false,
  timeoutMs = 3_000
): Promise<void> {
  await expect.poll(async () => {
    const selected = await tab.getAttribute("aria-selected") === "true";
    const tabIndexOk = !requireTabIndexZero || await tab.getAttribute("tabindex") === "0";
    const focused = await tab.evaluate((element) => document.activeElement === element);
    return selected && tabIndexOk && focused;
  }, { message, timeout: timeoutMs }).toBe(true);
}

/**
 * Poll `probe` until `accept` holds and return the accepted value; on timeout fail with the last
 * value read, so a layout or projection that never converged says where it stopped.
 */
/** Once an Agent's write ends, the document is back in its reading mode, as rendered text; then open 编辑 for the caller. */
export async function openSourceAfterWrite(page: Page, path: string): Promise<void> {
  await page.locator('.oh-story-editor-tabs button[aria-selected="true"]').filter({ hasText: "预览" }).waitFor({ state: "visible", timeout: 20_000 });
  const rendered = await page.locator(".oh-story-editor .oh-story-markdown").innerText();
  if (/^\s*#/mu.test(rendered)) throw new Error(`The finished chapter ${path} shows its Markdown source: ${JSON.stringify(rendered.slice(0, 200))}`);
  await page.getByRole("tab", { name: "编辑", exact: true }).click();
}

export async function waitForValue<T>(probe: () => Promise<T>, accept: (value: T) => boolean, describe: string, timeout = 10_000): Promise<T> {
  let last: T | undefined;
  let read = false;
  try {
    await expect.poll(async () => {
      last = await probe();
      read = true;
      return accept(last);
    }, { message: describe, timeout }).toBe(true);
  } catch (error) {
    throw new Error(`${describe}: ${read ? JSON.stringify(last) : "never read"}`, { cause: error });
  }
  return last as T;
}

/**
 * Wait for `turn` to finish, granting each workspace-write approval DSH asks for on the way. The
 * active preset may allow writes without asking; whether it asks is DSH's call, so the approval is
 * raced against the Turn instead of sampled with a timeout that hides a stuck Turn.
 */
export async function approveUntilDone<T>(page: Page, turn: Promise<T>): Promise<T> {
  const approval = page.getByRole("button", { name: /^(?:Allow once|允许一次)$/u }).first();
  let done = false;
  const finished = turn.then(() => { done = true; }, () => { done = true; });
  while (!done) {
    const appeared = approval.waitFor({ state: "visible", timeout: 0 }).then(() => true, () => false);
    if (!await Promise.race([finished.then(() => false), appeared]) || done) break;
    await approval.click();
    await Promise.race([finished, approval.waitFor({ state: "hidden", timeout: 0 }).catch(() => undefined)]);
  }
  return turn;
}
