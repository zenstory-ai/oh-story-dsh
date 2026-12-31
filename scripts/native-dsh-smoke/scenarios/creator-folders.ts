/**
 * Folders as creators have them, not as the demo projects lay them out: loose chapters, a drama one
 * level down, a film that has been redone. Each workspace is added while the page is open, so its
 * blank Session is new to this browser and nothing here needs the model.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";

import { importChaptersStarter } from "../../../packages/dsh-plugin/src/client/creative-starters.js";
import { CONVERSATION_CONTENT, CONVERSATION_SESSION_ATTRIBUTE } from "../../../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { CHINESE } from "../../../packages/dsh-plugin/src/client/i18n.js";
import { dshFetch, rpc } from "../../native-dsh-helpers.js";
import { createWorkspace } from "../api.js";
import {
  WORKBENCH_SCROLLER,
  assertElementFocused,
  clearComposer,
  compactWayBack,
  composerInput,
  composerText,
  documentEditor,
  openBlankSession,
  panelToggle,
  resizeTo,
  selectSession,
  selectWorkbenchMode,
  waitForOtherSession,
  waitForValue,
  workbenchSwitcher
} from "../browser.js";
import {
  dramaSessionTitle,
  looseChapterNames,
  nestedDramaFolder,
  revisedRecapLines,
  revisedRecapRoot,
  writeLooseManuscript,
  writeNestedDrama,
  writeRevisedRecap
} from "../fixtures.js";
import { browserScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

interface WorkspaceListing {
  readonly files: readonly { readonly path: string }[];
  readonly looseChapters: number;
  readonly videos: readonly {
    readonly stageLabel: { readonly en: string; readonly zh: string };
    readonly timelinePath?: string;
    readonly previews: readonly { readonly role: string; readonly path: string }[];
    readonly subtitle?: { readonly path: string; readonly from: string };
  }[];
}

/** Write a folder, add it to DSH and open a blank Session in it. */
async function openFolderAsCreator(world: SmokeWorld, page: Page, name: string, write: (root: string) => Promise<void>): Promise<{ readonly root: string; readonly sessionId: string; readonly listing: WorkspaceListing }> {
  const root = join(world.temporaryRoot, "projects", name);
  await write(root);
  // A page still choosing its first Session would take the new folder's, and 新建会话 there stays in that blank one.
  await page.locator(`${CONVERSATION_CONTENT}[${CONVERSATION_SESSION_ATTRIBUTE}]`).first().waitFor({ state: "visible", timeout: 20_000 });
  const workspace = await createWorkspace(world.origin, root);
  const sessionId = await openBlankSession(page, workspace.title);
  const response = await dshFetch(`${world.origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(sessionId)}`);
  if (!response.ok) throw new Error(`The workspace route refused ${name}: ${String(response.status)}`);
  return { root, sessionId, listing: await response.json() as WorkspaceListing };
}

/** What a button puts into the Composer waits for the creator: the Session has sent nothing. */
async function assertNothingSent(world: SmokeWorld, sessionId: string, button: string): Promise<void> {
  const { items } = await rpc<{ readonly items: readonly { readonly sessionId: string; readonly blank: boolean }[] }>(world.origin, "session/list", { _request: {} });
  if (items.find((item) => item.sessionId === sessionId)?.blank !== true) throw new Error(`${button} sent its message instead of leaving it to the creator.`);
}

export const looseManuscriptScenario = browserScenario<SmokeWorld>("loose-manuscript", async (world, scope) => {
  await world.sessions();
  const page = await scope.open();
  const { sessionId, listing } = await openFolderAsCreator(world, page, "loose-manuscript-smoke", writeLooseManuscript);
  if (listing.files.length !== 0 || listing.looseChapters !== looseChapterNames.length) {
    throw new Error(`Loose chapters were not counted, or opened as a project: ${JSON.stringify(listing)}`);
  }
  const welcome = page.getByRole("region", { name: "Oh Story 使用引导" });
  await welcome.getByText(`这个文件夹里有 ${String(looseChapterNames.length)} 个章节文件，还没收进工作台`, { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
  // Chapter files alone do not take the layout from a conversation about something else.
  if (await workbenchSwitcher(page).count() !== 0 || await page.locator(".oh-story-split-surface").count() !== 0) {
    throw new Error("Loose chapters opened a workbench by themselves.");
  }
  await welcome.getByRole("button", { name: "让 AI 接管", exact: true }).click();
  const composer = composerInput(page);
  await waitForValue(() => composerText(composer), (text) => text.trim() === importChaptersStarter(CHINESE, looseChapterNames.length), "让 AI 接管 did not reach the Composer");
  await assertNothingSent(world, sessionId, "让 AI 接管");
  await clearComposer(composer);
});

export const nestedDramaScenario = browserScenario<SmokeWorld>("nested-drama", async (world, scope) => {
  await world.sessions();
  const page = await scope.open();
  const { root, listing } = await openFolderAsCreator(world, page, "nested-drama-smoke", writeNestedDrama);
  const episode = `${nestedDramaFolder}/剧集/EP001`;
  if (listing.files.length === 0 || listing.files.some((file) => !file.path.startsWith(`${episode}/`))) {
    throw new Error(`A drama one level down was not listed with its own folder: ${JSON.stringify(listing.files)}`);
  }
  await page.locator('.oh-story-split-surface[data-workbench="drama"]').waitFor({ state: "visible", timeout: 20_000 });
  await page.getByRole("combobox", { name: "选择短剧剧集" }).waitFor({ state: "visible", timeout: 10_000 });
  await waitForValue(() => page.getByRole("combobox", { name: "选择短剧剧集" }).getAttribute("data-value"), (value) => value === episode, "短剧 did not open the episode of the folder below");
  await waitForValue(() => page.locator(".oh-drama-stage-row").count(), (count) => count === 5, "The episode Overview did not read the drama one level down");
  // A blank Session is for talking, so Chat stands beside the work and has the cursor.
  await panelToggle(page, "对话", true).waitFor({ state: "visible", timeout: 10_000 });
  await assertElementFocused(composerInput(page), "A new Session beside the work did not put the cursor into the Composer.");

  await page.locator(".oh-drama-scene-row").first().click();
  const script = `${episode}/剧本.md`;
  await page.locator(`.oh-story-editor-path[title=${JSON.stringify(script)}]`).waitFor({ state: "visible", timeout: 10_000 });
  const onDisk = await readFile(join(root, script), "utf8");
  await waitForValue(() => documentEditor(page, script).inputValue(), (value) => value === onDisk, "A scene of the drama one level down opened another script");
});

export const narrowNewSessionScenario = browserScenario<SmokeWorld>("narrow-new-session", async (world, scope) => {
  const s = await world.sessions();
  const page = await scope.open();
  await selectSession(page, s.dramaWorkspace.title, dramaSessionTitle);
  await selectWorkbenchMode(page, "短剧");
  await page.getByRole("tablist", { name: "短剧生产视图" }).waitFor({ state: "visible", timeout: 10_000 });
  await resizeTo(page, { width: 500, height: 900 });
  // DSH's own 新建会话 stays in the current workspace. At this width it lies in the sidebar drawer,
  // which first slides away and has an 打开侧边栏 of its own beside the one in the header.
  const create = page.getByRole("button", { name: /^(?:New session|新建会话)$/u }).filter({ visible: true }).first();
  await create.waitFor({ state: "hidden", timeout: 10_000 });
  await page.getByRole("button", { name: /^(?:Open sidebar|打开侧边栏)$/u }).filter({ visible: true }).first().click();
  await create.click();
  await waitForOtherSession(page, s.dramaSession);

  // Only one pane fits: it is Chat, with the cursor in the Composer, and the work is one press away.
  await waitForValue(() => page.locator(WORKBENCH_SCROLLER).getAttribute("data-oh-panes", { timeout: 1_000 }).catch(() => null), (panes) => panes === "chat", "A new Session on a narrow page did not open Chat", 20_000);
  const composer = composerInput(page);
  await composer.waitFor({ state: "visible", timeout: 10_000 });
  await assertElementFocused(composer, "A new Session on a narrow page did not put the cursor into the Composer.");
  await waitForValue(() => composer.boundingBox(), (box) => box !== null && box.x >= 0 && box.x + box.width <= 500 && box.y >= 0 && box.y + box.height <= 900,
    "The Composer of a new Session lies outside the narrow page");
  await compactWayBack(page.getByRole("group", { name: "窄屏短剧工作台" })).click();
  await page.locator(".oh-drama-overview").waitFor({ state: "visible", timeout: 10_000 });
});

export const revisedRecapScenario = browserScenario<SmokeWorld>("revised-recap", async (world, scope) => {
  await world.sessions();
  const page = await scope.open();
  const { root, sessionId, listing } = await openFolderAsCreator(world, page, "revised-recap-smoke", writeRevisedRecap);
  const film = `${revisedRecapRoot}/work/out/final_v2.mp4`;
  const timelinePath = `${revisedRecapRoot}/work/timeline_v2.json`;
  const [project] = listing.videos;
  if (listing.videos.length !== 1 || project?.previews.find((asset) => asset.role === "final")?.path !== film
    || project.timelinePath !== timelinePath || project.subtitle?.path !== timelinePath) {
    throw new Error(`A redone film was not taken with its own timeline: ${JSON.stringify(listing.videos)}`);
  }

  const studio = page.locator(".oh-video-studio");
  await studio.waitFor({ state: "visible", timeout: 20_000 });
  // The film gets the whole width, where its script stands beside it.
  await panelToggle(studio, "对话", true).click();
  await studio.locator(".oh-video-stage-pill").filter({ hasText: "成片已就绪" }).waitFor({ state: "visible", timeout: 10_000 });
  await waitForValue(() => studio.locator(".oh-video-player-stage > video").getAttribute("src"),
    (source) => source !== null && new URL(source, world.origin).searchParams.get("path") === film, "The player did not load the redone film");
  const script = studio.getByRole("complementary", { name: "分段解说稿", exact: true });
  const line = script.locator("article.oh-video-script-segment").filter({ hasText: revisedRecapLines[1] });
  await line.waitFor({ state: "visible", timeout: 10_000 });

  // 改稿 on one line of the film's timeline changes that line and nothing else in it.
  const timelineFile = join(root, timelinePath);
  const before = await readFile(timelineFile, "utf8");
  await line.getByRole("button", { name: "改稿", exact: true }).click();
  const editor = studio.getByRole("textbox", { name: "第 2 段解说", exact: true });
  await editor.waitFor({ state: "visible", timeout: 10_000 });
  await assertElementFocused(editor, "改稿 did not go to the line it was pressed on.");
  if (await editor.inputValue() !== revisedRecapLines[1]) throw new Error("改稿 opened another line.");
  const rewritten = "第二版第二句改稿，他把照片藏进了口袋。";
  await editor.fill(rewritten);
  await studio.getByRole("button", { name: "保存", exact: true }).click();
  await studio.getByText("改稿草稿 · 尚未保存", { exact: true }).waitFor({ state: "detached", timeout: 10_000 });
  const saved = JSON.parse(await readFile(timelineFile, "utf8")) as { readonly audio: { readonly narration: { text: string }[] } };
  const expected = JSON.parse(before) as typeof saved;
  expected.audio.narration[1]!.text = rewritten;
  if (JSON.stringify(saved) !== JSON.stringify(expected)) throw new Error(`改稿 changed more than its line: ${JSON.stringify(saved)}`);

  // The film still speaks and shows the old words, and its subtitles have to say what it says.
  await studio.getByText("文字已改，配音还是旧的", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  const downloading = page.waitForEvent("download", { timeout: 10_000 });
  await studio.getByRole("button", { name: "导出成片字幕", exact: true }).click();
  const subtitles = await readFile(await (await downloading).path(), "utf8");
  const spoken = revisedRecapLines.map((text) => text.replace(/。$/u, ""));
  if (spoken.some((text) => !subtitles.includes(text)) || subtitles.includes("第一版") || subtitles.includes(rewritten.replace(/。$/u, ""))) {
    throw new Error(`The exported subtitles are not those of the film: ${subtitles}`);
  }

  await studio.getByRole("button", { name: "请 AI 重配这几段", exact: true }).click();
  const composer = composerInput(page);
  await waitForValue(() => composerText(composer), (text) => text.startsWith("我改了《雨夜回响》解说稿的文字") && text.includes(timelinePath), "请 AI 重配这几段 did not reach the Composer");
  await assertNothingSent(world, sessionId, "请 AI 重配这几段");
  await clearComposer(composer);
});
