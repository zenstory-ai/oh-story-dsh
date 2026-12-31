/** Hidden workbench tabs are a per-workspace preference that survives new Sessions and reloads. */

import {
  CONVERSATION_CONTENT,
  CONVERSATION_SESSION_ATTRIBUTE,
  CONVERSATION_VARIANT_ATTRIBUTE
} from "../../../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import {
  captureDramaEvidence,
  resizeTo,
  selectSession,
  selectWorkbenchMode,
  visibleWorkbenchModesInMenu,
  workbenchSwitcher,
  workspaceInSidebar
} from "../browser.js";
import { plainSessionTitle, storySessionTitle } from "../fixtures.js";
import { browserScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const workbenchSettingsScenario = browserScenario<SmokeWorld>("workbench-settings", async (world, scope) => {
  const s = await world.sessions();
  const page = await scope.open();
  // #112: hiding tabs is workspace UI preference, not deletion or a global Skill switch.
  await selectSession(page, s.plainWorkspace.title, plainSessionTitle);
  // The settings dialog is checked where it is tightest: a 500px viewport. The Session is chosen
  // first, at full width, where DSH's sidebar is not a drawer.
  await resizeTo(page, { width: 500, height: 900 });
  const settingsButton = page.getByRole("button", { name: "工作台设置", exact: true });
  const settings = page.getByRole("dialog", { name: "工作台设置", exact: true });
  const switcher = workbenchSwitcher(page);
  const settingsLauncher = page.locator(".oh-workbench-header-toggle[aria-expanded='false']");
  await settingsButton.or(settingsLauncher).waitFor({ state: "visible", timeout: 10_000 });
  if (await settingsLauncher.isVisible()) await settingsLauncher.click();
  await settingsButton.click();
  await settings.waitFor({ state: "visible" });
  for (const label of ["小说", "游戏", "视频"]) await settings.getByRole("checkbox", { name: label, exact: true }).uncheck();
  if (!await settings.getByRole("checkbox", { name: "短剧", exact: true }).isDisabled()) {
    throw new Error("Workbench settings allowed hiding the last tab.");
  }
  const settingsBox = await settings.boundingBox();
  if (settingsBox === null || settingsBox.x < 0 || settingsBox.x + settingsBox.width > 500) {
    throw new Error(`Workbench settings escaped the compact viewport: ${JSON.stringify(settingsBox)}`);
  }
  await captureDramaEvidence(page, "workbench-settings-compact");
  await settings.press("Escape");
  await settings.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "工作台设置");
  if (JSON.stringify(await visibleWorkbenchModesInMenu(page)) !== JSON.stringify(["短剧"])
    || (await switcher.textContent())?.trim() !== "短剧") {
    throw new Error("Hiding the active tab did not switch to the remaining workbench.");
  }
  await switcher.press("ArrowDown");
  if ((await switcher.textContent())?.trim() !== "短剧" || await page.getByRole("menu", { name: "创作工作台" }).count() !== 0) {
    throw new Error("Workbench keyboard navigation reopened a hidden tab.");
  }
  // Compact modal behavior is covered above. Return to desktop before sidebar
  // navigation, whose compact sheet closes asynchronously after each selection.
  await resizeTo(page, { width: 1_440, height: 900 });
  await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === "wide");
  const preferenceWorkspace = await workspaceInSidebar(page, s.plainWorkspace.title);
  await preferenceWorkspace.hover();
  await page.getByRole("button", { name: `New session in ${s.plainWorkspace.title}`, exact: true })
    .or(page.getByRole("button", { name: `在“${s.plainWorkspace.title}”中新建会话`, exact: true })).click();
  // Blank Sessions have no Session hierarchy header. Observe the mounted
  // conversation identity and selected sidebar row instead.
  // The main Conversation, as dsh-dom-contract's isMainConversation decides it (inlined: this runs in the page).
  await page.waitForFunction(({ previousId, contentSelector, sessionAttribute, variantAttribute }) => {
    const content = Array.from(document.querySelectorAll<HTMLElement>(contentSelector))
      .find((element) => element.getAttribute(variantAttribute) === "main" && element.getClientRects().length > 0);
    const id = content?.getAttribute(sessionAttribute);
    return id !== undefined && id !== null && id !== previousId;
  }, { previousId: s.plainSession, contentSelector: CONVERSATION_CONTENT, sessionAttribute: CONVERSATION_SESSION_ATTRIBUTE, variantAttribute: CONVERSATION_VARIANT_ATTRIBUTE });
  await page.getByRole("treeitem", { selected: true }).filter({ hasText: /^(?:New Session|新会话)$/iu }).first()
    .waitFor({ state: "visible", timeout: 10_000 });
  await switcher.waitFor({ state: "visible", timeout: 10_000 });
  if ((await switcher.textContent())?.trim() !== "短剧"
    || JSON.stringify(await visibleWorkbenchModesInMenu(page)) !== JSON.stringify(["短剧"])) {
    throw new Error("A new Session ignored workspace tab preferences.");
  }
  await settingsButton.click();
  await settings.getByRole("checkbox", { name: "游戏", exact: true }).check();
  await settings.getByRole("checkbox", { name: "短剧", exact: true }).uncheck();
  await settings.press("Escape");
  await settings.waitFor({ state: "detached" });
  await selectSession(page, s.plainWorkspace.title, plainSessionTitle);
  await switcher.waitFor({ state: "visible", timeout: 10_000 });
  if ((await switcher.textContent())?.trim() !== "游戏"
    || JSON.stringify(await visibleWorkbenchModesInMenu(page)) !== JSON.stringify(["游戏"])) {
    throw new Error("Returning to Session A restored its stale tab preference instead of Session B's workspace choice.");
  }
  await scope.reload(page);
  await selectSession(page, s.plainWorkspace.title, plainSessionTitle);
  await switcher.waitFor({ state: "visible", timeout: 10_000 });
  if ((await switcher.textContent())?.trim() !== "游戏"
    || JSON.stringify(await visibleWorkbenchModesInMenu(page)) !== JSON.stringify(["游戏"])) {
    throw new Error("Hidden workbenches did not survive reload.");
  }
  await selectSession(page, s.storyWorkspace.title, storySessionTitle);
  await switcher.waitFor({ state: "visible", timeout: 10_000 });
  if ((await switcher.textContent())?.trim() !== "小说"
    || (await visibleWorkbenchModesInMenu(page)).length !== 4) {
    throw new Error("Tab preferences leaked to another workspace.");
  }
  await selectSession(page, s.plainWorkspace.title, plainSessionTitle);
  await settingsButton.click();
  await settings.getByRole("button", { name: "显示全部", exact: true }).click();
  await settings.getByRole("button", { name: "关闭工作台设置", exact: true }).click();
  await settings.waitFor({ state: "detached" });
  if ((await visibleWorkbenchModesInMenu(page)).length !== 4) throw new Error("Workbench settings did not restore all tabs.");
  if ((await switcher.textContent())?.trim() !== "游戏") throw new Error("Restoring hidden tabs revived a stale Session selection.");
  for (const label of ["游戏", "视频", "小说"] as const) {
    await selectWorkbenchMode(page, label);
    await settingsButton.click();
    await settings.waitFor({ state: "visible" });
    await settings.press("Escape");
    await settings.waitFor({ state: "detached" });
  }
});
