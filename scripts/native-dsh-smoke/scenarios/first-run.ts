/** A fresh DSH home: the onboarding notice, the welcome guide before any workspace exists, its compact layout, and the guide's blank-Session lifecycle. */
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";

import { dshAtLeast, dshFetch, rpc } from "../../native-dsh-helpers.js";
import {
  CONVERSATION_CONTENT,
  CONVERSATION_SESSION_ATTRIBUTE,
  MODULE_STYLE_PATH_ATTRIBUTE,
  MODULE_STYLE_PLUGIN_ATTRIBUTE
} from "../../../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { prepareSession } from "../api.js";
import {
  WORKBENCH_SESSION_SLOT,
  selectSession,
  settleLayout,
  waitForValue
} from "../browser.js";
import { dramaSessionTitle, storySessionTitle } from "../fixtures.js";
import { browserScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const firstRunScenario = browserScenario<SmokeWorld>("first-run", async (world, scope) => {
  const { origin } = world;
  // A real first launch has no workspace or Session, so this page loads before the fixtures exist.
  const firstRunPage = await scope.newPage();
  const firstRunErrors = scope.tripwire.pageErrors;
  const stylesheetRequests: string[] = [];
  firstRunPage.on("request", (request) => { if (new URL(request.url()).pathname.endsWith("/api/oh-story/workbench.css")) stylesheetRequests.push(request.url()); });
  await firstRunPage.goto(world.tokenUrl, { waitUntil: "networkidle" });
  // The fresh Host always shows this notice, but its settings arrive after
  // the page loads. Wait for it instead of skipping a not-yet-mounted dialog.
  await firstRunPage.getByRole("button", { name: /^(?:Continue|继续)$/u }).click({ timeout: 20_000 });
  await firstRunPage.getByRole("dialog").waitFor({ state: "detached", timeout: 10_000 });
  const welcome = firstRunPage.getByRole("region", { name: "Oh Story 使用引导" });
  await welcome.waitFor({ state: "visible", timeout: 20_000 });
  const apiPrefix = "api/oh-story";
  // DSH 0.2.3-alpha.4+ installs the registration's meta().stylesheets as <style data-plugin data-path>,
  // and the client then drops the index-injected link; 0.2.2-rc.5 ignores meta and keeps the link.
  const metaStylesheets = dshAtLeast(world.dshVersion, "0.2.3-alpha.4");
  const installedStyle = firstRunPage.locator(`style[${MODULE_STYLE_PLUGIN_ATTRIBUTE}="@oh-story/dsh"][${MODULE_STYLE_PATH_ATTRIBUTE}="workbench.css"]`);
  const workbenchLink = firstRunPage.locator("link#oh-story-workbench-css");
  if (metaStylesheets) {
    const styleLength = await installedStyle.evaluate((element) => element.textContent.length, undefined, { timeout: 10_000 });
    if (styleLength < 10_000 || await workbenchLink.count() !== 0) {
      throw new Error(`Expected the renderer-installed workbench <style> and no link, found ${String(styleLength)} chars and ${String(await workbenchLink.count())} link(s).`);
    }
    // Those Hosts install the stylesheet from the registration's meta, so the page never downloads it again.
    if (stylesheetRequests.length !== 0) throw new Error(`DSH ${world.dshVersion} still requested the workbench stylesheet: ${JSON.stringify(stylesheetRequests)}`);
  } else {
    const workbenchStylesheetHref = await workbenchLink.getAttribute("href");
    if (workbenchStylesheetHref === null || !workbenchStylesheetHref.includes(`${apiPrefix}/workbench.css`) || await installedStyle.count() !== 0) {
      throw new Error(`Expected static workbench stylesheet link (${apiPrefix}/workbench.css) in head, found: ${String(workbenchStylesheetHref)}`);
    }
    if (stylesheetRequests.length === 0) throw new Error("DSH 0.2.2-rc.5 ignores meta().stylesheets, yet the page never requested the workbench stylesheet.");
  }
  const stylesheetResponse = await dshFetch(`${origin}/${apiPrefix}/workbench.css`);
  if (!stylesheetResponse.ok || !(stylesheetResponse.headers.get("content-type") ?? "").includes("text/css")) {
    throw new Error(`Expected /${apiPrefix}/workbench.css to return text/css, got ${String(stylesheetResponse.status)} (${String(stylesheetResponse.headers.get("content-type"))}).`);
  }
  const welcomeText = await welcome.innerText();
  if (!welcomeText.includes("Oh Story 创作工作台") || !welcomeText.includes("Minimal") || welcomeText.includes("Oh Story 已加载")) {
    throw new Error(`First launch did not state the workbench and skill-preset boundary honestly: ${welcomeText}`);
  }
  await welcome.getByRole("button", { name: "关闭欢迎引导", exact: true }).waitFor({ state: "visible", timeout: 5_000 });
  // Check compact layout on a separate page so resizing does not switch the
  // desktop page's sidebar into a drawer while fixture Sessions arrive.
  const compactFirstRunPage = await scope.newPage();
  await compactFirstRunPage.setViewportSize({ width: 500, height: 900 });
  await compactFirstRunPage.goto(world.tokenUrl, { waitUntil: "networkidle" });
  const compactWelcome = compactFirstRunPage.getByRole("region", { name: "Oh Story 使用引导" });
  await compactWelcome.waitFor({ state: "visible", timeout: 20_000 });
  // The guide lays out over several frames after it mounts (webfonts, the drawer sidebar); judge
  // the layout it settles into, not the first frame it appears in.
  await settleLayout(compactFirstRunPage, { width: 500, height: 900 });
  await waitForValue(() => compactWelcome.boundingBox(),
    (bounds) => bounds !== null && bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= 500,
    "First-launch guide overflowed the compact viewport");
  await compactFirstRunPage.close();
  // The fixture workspaces and Sessions arrive only now, as they would for a creator who opens a project.
  const s = await world.sessions();
  // No game example ships with the plugin, so the guide offers none.
  if (await welcome.getByRole("button", { name: /内置示例/u }).count() !== 0) {
    throw new Error("The first-launch guide still offers a bundled game example.");
  }
  await welcome.waitFor({ state: "visible", timeout: 10_000 });


  // Reuse the fixture Session to test the transition without reloading or
  // leaving extra workspaces and Sessions in the rest of the smoke run.
  try {
    await selectSession(firstRunPage, s.storyWorkspace.title, storySessionTitle);
  } catch (error) {
    throw new Error(`First-launch navigation failed: ${String(error)}\nBrowser errors: ${JSON.stringify(firstRunErrors)}\n${await firstRunPage.locator("body").ariaSnapshot()}`, { cause: error });
  }
  await firstRunPage.getByRole("tablist", { name: "创作工作台" }).waitFor({ state: "visible", timeout: 20_000 });
  await welcome.waitFor({ state: "detached", timeout: 10_000 });
  // DSH 0.1.7 opens a fresh home straight into a blank Session in its default workspace, so the
  // guide belongs to that blank state: it returns with that Session and retires once it starts.
  if (!world.useRealDeepSeek) {
    const profilePatchPath = join(world.dshHome, "profiles", "web", "cordis.patch.yml");
    // New Session may retain earlier blank Sessions. Bind the assertion to the
    // guide's currently selected conversation and its default-workspace directory.
    await firstRunPage.getByRole("treeitem").filter({ hasText: /^(?:Default workspace|默认工作区)/u }).first().hover();
    await firstRunPage.getByRole("button", { name: /^(?:New session in Default workspace|在“默认工作区”中新建会话)$/u }).click();
    await welcome.waitFor({ state: "visible", timeout: 10_000 });
    const selectedSessionId = await welcome.evaluate((guide, [content, attribute]) =>
      guide.closest(content)?.getAttribute(attribute), [CONVERSATION_CONTENT, CONVERSATION_SESSION_ATTRIBUTE] as const);
    const firstRunSessions = await rpc<{ readonly items: readonly { readonly sessionId: string; readonly blank: boolean; readonly cwd?: string }[] }>(origin, "session/list", { _request: {} });
    const selectedSession = firstRunSessions.items.find((item) => item.sessionId === selectedSessionId);
    const defaultWorkspacePath = await realpath(join(world.temporaryRoot, "documents", "deepseek-harness", "default-workspace"));
    if (selectedSession?.blank !== true || selectedSession.cwd === undefined || await realpath(selectedSession.cwd) !== defaultWorkspacePath) {
      throw new Error(`Expected the guide's selected blank Session in the default workspace: ${JSON.stringify({ selectedSessionId, selectedSession, defaultWorkspacePath })}`);
    }

    // Dismissing the welcome guide persists welcomeGuide: false to the profile patch,
    // keeps blank Sessions clean across reloads, and leaves creative project workbenches intact.
    await welcome.getByRole("button", { name: "关闭欢迎引导", exact: true }).click();
    await welcome.waitFor({ state: "detached", timeout: 10_000 });
    await waitForValue(() => readFile(profilePatchPath, "utf8").catch(() => ""), (patch) => /welcomeGuide:\s*false\b/u.test(patch),
      `Expected welcomeGuide: false in ${profilePatchPath}`, 5_000);
    await scope.reload(firstRunPage);
    await firstRunPage.locator(CONVERSATION_CONTENT).first().waitFor({ state: "visible", timeout: 20_000 });
    if (await welcome.count() !== 0) {
      throw new Error("Welcome guide reappeared on a blank Session after welcomeGuide was disabled and the page reloaded.");
    }
    await selectSession(firstRunPage, s.storyWorkspace.title, storySessionTitle);
    await firstRunPage.getByRole("tablist", { name: "创作工作台" }).waitFor({ state: "visible", timeout: 20_000 });

    // Re-enabling from Sidebar -> Plugins -> @oh-story/dsh updates the profile patch and restores blank-Session guidance.
    const openSidebar = firstRunPage.getByRole("button", { name: /^(?:Open sidebar|打开侧边栏)$/u }).first();
    if (await openSidebar.isVisible()) await openSidebar.click();
    await firstRunPage.getByRole("button", { name: /^(?:Plugins|插件)$/u }).first().click();
    const pluginCardButton = firstRunPage.locator('[data-plugin-package="@oh-story/dsh"] button').first();
    await pluginCardButton.waitFor({ state: "visible", timeout: 20_000 });
    // The card title comes from the package's locale/<lang>.json meta, not the npm name.
    const pluginCardText = await firstRunPage.locator('[data-plugin-package="@oh-story/dsh"]').first().innerText();
    if (!/Oh Story (?:创作工作台|creative workbenches)/u.test(pluginCardText)) {
      throw new Error(`Plugins card does not show the locale display title: ${JSON.stringify(pluginCardText.slice(0, 200))}`);
    }
    await pluginCardButton.click();
    const welcomeSwitch = firstRunPage.locator('[data-plugin-detail="@oh-story/dsh"] [data-plugin-config]')
      .getByRole("switch", { name: "空白会话欢迎引导" });
    await welcomeSwitch.waitFor({ state: "visible", timeout: 10_000 });
    if (await welcomeSwitch.getAttribute("aria-checked") !== "false") {
      throw new Error("Expected @oh-story/dsh plugin config switch to reflect welcomeGuide: false.");
    }
    await welcomeSwitch.click();
    await firstRunPage.waitForFunction(
      () => document.querySelector('[data-plugin-detail="@oh-story/dsh"] [data-plugin-config] [role="switch"]:not([disabled])[aria-checked="true"]') !== null,
      undefined,
      { timeout: 10_000 }
    );
    const reenabledPatch = await readFile(profilePatchPath, "utf8");
    if (/welcomeGuide:\s*false\b/u.test(reenabledPatch)) {
      throw new Error(`Expected welcomeGuide to be re-enabled in ${profilePatchPath}, found:\n${reenabledPatch}`);
    }

    await firstRunPage.getByRole("treeitem").filter({ hasText: /^(?:Default workspace|默认工作区)/u }).first().hover();
    await firstRunPage.getByRole("button", { name: /^(?:New session in Default workspace|在“默认工作区”中新建会话)$/u }).click();
    await welcome.waitFor({ state: "visible", timeout: 10_000 });
    const reenabledSessionId = await welcome.evaluate((guide, [content, attribute]) =>
      guide.closest(content)?.getAttribute(attribute), [CONVERSATION_CONTENT, CONVERSATION_SESSION_ATTRIBUTE] as const);
    if (reenabledSessionId === null || reenabledSessionId === undefined) {
      throw new Error("Expected a Session id on the re-enabled blank Session's Conversation.");
    }
    await prepareSession(origin, world.dshVersion, reenabledSessionId, "你好", "通用 · 首次启动", world.turnTimeout);
    await welcome.waitFor({ state: "detached", timeout: 10_000 });
  }
  await selectSession(firstRunPage, s.dramaWorkspace.title, dramaSessionTitle);
  await firstRunPage.getByRole("tablist", { name: "创作工作台" }).getByRole("tab", { name: "短剧", exact: true }).click();
  const firstRunDramaViews = firstRunPage.getByRole("tablist", { name: "短剧工作区" });
  const firstRunProductionTabs = firstRunPage.getByRole("tablist", { name: "短剧生产视图" });
  await firstRunProductionTabs.waitFor({ state: "visible", timeout: 10_000 });
  if (await firstRunDramaViews.getByRole("tab", { name: "制作", exact: true }).getAttribute("aria-selected") !== "true"
    || await firstRunProductionTabs.getByRole("tab", { name: "画布", exact: true }).getAttribute("aria-selected") !== "true"
    || await firstRunPage.getByRole("button", { name: "展开项目文稿", exact: true }).getAttribute("aria-expanded") !== "false"
    || await firstRunPage.getByRole("button", { name: "展开原生 Chat", exact: true }).getAttribute("aria-expanded") !== "false"
    || await firstRunPage.locator(".oh-story-canvas article").count() < 12
    || await firstRunPage.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`).count() !== 1) {
    throw new Error("A drama Session without Agent UI intent did not default to canvas with files and native Chat collapsed.");
  }
  try {
    await firstRunPage.waitForFunction(() => {
      const viewport = document.querySelector(".oh-story-canvas-viewport");
      if (viewport === null) return false;
      const bounds = viewport.getBoundingClientRect();
      const kinds = [...viewport.querySelectorAll<HTMLElement>("article[data-node-type]")].filter((card) => {
        const box = card.getBoundingClientRect();
        return box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom;
      }).map((card) => card.dataset.nodeType);
      return kinds.includes("story") && kinds.includes("shot");
    }, undefined, { timeout: 5_000 });
  } catch (error) {
    const diag = await firstRunPage.evaluate(() => {
      const viewport = document.querySelector(".oh-story-canvas-viewport");
      const bounds = viewport?.getBoundingClientRect();
      const cards = [...(viewport?.querySelectorAll<HTMLElement>("article[data-node-type]") ?? [])].slice(0, 10).map((card) => ({
        type: card.dataset.nodeType,
        box: card.getBoundingClientRect()
      }));
      const shell = document.querySelector(".oh-story-canvas-shell")?.getBoundingClientRect();
      const split = document.querySelector(".oh-story-split-surface")?.getBoundingClientRect();
      const sessionSlot = document.querySelector("[data-oh-story-session-slot]")?.getBoundingClientRect();
      return { bounds, shell, split, sessionSlot, cards, innerWidth: window.innerWidth, innerHeight: window.innerHeight };
    });
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nCanvas diagnostics: ${JSON.stringify(diag)}`, { cause: error });
  }
  await selectSession(firstRunPage, s.storyWorkspace.title, storySessionTitle);
  if (firstRunErrors.length > 0) throw new Error(`First-launch browser errors: ${JSON.stringify(firstRunErrors)}`);
});
