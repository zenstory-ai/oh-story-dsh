/** A workspace without creative projects keeps DSH's own layout until the first creative file arrives, and the creator can hand it back. */

import { latestSeq, promptSession, waitForCompletedTurn } from "../api.js";
import {
  WORKBENCH_SCROLLER,
  WORKBENCH_SESSION_SLOT,
  selectSession,
  selectWorkbenchMode,
  approveUntilDone
} from "../browser.js";
import {
  plainPrompt,
  plainSessionTitle,
  plainWritePrompt,
  storySessionTitle
} from "../fixtures.js";
import { browserScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const workbenchGateScenario = browserScenario<SmokeWorld>("workbench-gate", async (world, scope) => {
  const { origin } = world;
  const s = await world.sessions();
  const page = await scope.open();
  await selectSession(page, s.storyWorkspace.title, storySessionTitle);
  const blankSession = page.getByRole("button", { name: /^(?:New session|新建会话)$/u }).filter({ visible: true }).first();
  try { await blankSession.waitFor({ state: "visible", timeout: 10_000 }); }
  catch (error) {
    const buttons = await page.getByRole("button").allTextContents();
    const body = (await page.locator("body").innerText()).slice(0, 4_000);
    throw new Error(`New Session action was not visible; buttons=${JSON.stringify(buttons)}; pageErrors=${JSON.stringify(scope.tripwire.pageErrors)}; body=${JSON.stringify(body)}`, { cause: error });
  }
  await blankSession.click();
  await page.getByRole("treeitem", { selected: true }).filter({ hasText: /^(?:New Session|新会话)$/iu })
    .waitFor({ state: "visible", timeout: 10_000 });
  await page.getByRole("navigation", { name: "小说项目文件" }).waitFor({ state: "visible", timeout: 20_000 });
  if (await page.locator(".oh-story-split-surface").count() !== 1) {
    throw new Error("Blank DSH Session did not mount the three-column workbench.");
  }
  if (await page.getByRole("region", { name: "Oh Story 使用引导" }).count() !== 0) {
    throw new Error("First-launch guide remained after entering a Session.");
  }

  // DSH is used for far more than creation, so an installed plugin may not
  // claim every conversation: a workspace with no creative project keeps the
  // official layout, the workbench arrives with the first creative file, and
  // the creator can hand the layout back at any time (#29).
  const layoutScroller = page.locator(WORKBENCH_SCROLLER);
  const layoutChat = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`).first();
  const chatWidth = async (): Promise<number> => {
    const box = await layoutChat.boundingBox();
    if (box === null) throw new Error("The official Chat column was not measurable.");
    return box.width;
  };
  await selectSession(page, s.plainWorkspace.title, plainSessionTitle);
  await page.getByText(plainPrompt, { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
  const plainChatWidth = await chatWidth();
  if (await page.locator(".oh-story-split-surface").count() !== 0
    || await page.getByRole("button", { name: "打开创作工作台" }).count() !== 0
    || await layoutScroller.getAttribute("data-oh-story-layout") !== null) {
    throw new Error("A workspace without creative projects still lost its official conversation layout.");
  }

  const beforePlainWrite = await latestSeq(origin, s.plainSession);
  // `session/prompt` may hold its reply until DSH's approval is answered, so it is not awaited first.
  await approveUntilDone(page, promptSession(origin, s.plainSession, plainWritePrompt)
    .then(() => waitForCompletedTurn(origin, s.plainSession, beforePlainWrite, world.turnTimeout)));
  await page.getByRole("navigation", { name: "小说项目文件" }).waitFor({ state: "visible", timeout: 20_000 });
  const workbenchChatWidth = await chatWidth();
  if (await layoutScroller.getAttribute("data-oh-story-layout") !== "wide"
    || plainChatWidth < workbenchChatWidth + 200) {
    throw new Error(`The first creative file did not hand the layout to the workbench: ${JSON.stringify({ plainChatWidth, workbenchChatWidth })}`);
  }
  await selectWorkbenchMode(page, "游戏");
  const emptyGameStudio = page.locator(".oh-game-studio");
  await emptyGameStudio.waitFor({ state: "visible", timeout: 10_000 });
  if (await emptyGameStudio.getByRole("combobox", { name: "游戏项目" }).count() !== 0
    || await emptyGameStudio.getByRole("button", { name: /内置示例/u }).count() !== 0
    || await emptyGameStudio.getByRole("button", { name: "和 AI 讨论游戏想法", exact: true }).count() !== 1) {
    throw new Error("A creative workspace without a game did not open the new-game state.");
  }
  // An empty Video Studio keeps technical runtime details out of the main flow,
  // while the explicit details dialog still exposes them when requested.
  await selectWorkbenchMode(page, "视频");
  const emptyVideoStudio = page.locator(".oh-video-studio");
  await emptyVideoStudio.getByText("把这段故事，讲给更多人听", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  await emptyVideoStudio.getByRole("button", { name: "制作详情", exact: true }).click();
  const emptyVideoDetails = page.getByRole("dialog", { name: "视频制作详情" });
  await emptyVideoDetails.waitFor({ state: "visible", timeout: 10_000 });
  await emptyVideoDetails.locator("summary").filter({ hasText: "环境诊断（高级）" }).click();
  await emptyVideoDetails.getByLabel("视频运行环境").getByText(/^Python /u).waitFor({ state: "visible", timeout: 10_000 });
  await emptyVideoDetails.getByRole("button", { name: "关闭", exact: true }).click();
  await selectWorkbenchMode(page, "小说");

  await page.locator(".oh-workbench-collapse").filter({ visible: true }).click();
  const workbenchLauncher = page.getByRole("button", { name: "打开创作工作台", exact: true });
  await workbenchLauncher.waitFor({ state: "visible", timeout: 10_000 });
  await page.locator(".oh-story-tree").waitFor({ state: "detached", timeout: 10_000 });
  const collapsedChatWidth = await chatWidth();
  // A started Session has DSH's header, so the way back is a button there: nothing floats over the conversation.
  const [launcherBox, launcherScroller] = await Promise.all([workbenchLauncher.boundingBox(), layoutScroller.boundingBox()]);
  if (await layoutScroller.getAttribute("data-oh-story-layout") !== null
    || collapsedChatWidth < workbenchChatWidth + 200
    || launcherBox === null || launcherScroller === null
    || Math.abs(launcherBox.height - 28) > 1
    || launcherBox.y + launcherBox.height > launcherScroller.y + 1
    || await page.locator(".oh-story-launcher").count() !== 0) {
    throw new Error(`Collapsing the workbench did not restore the official conversation: ${JSON.stringify({ collapsedChatWidth, workbenchChatWidth, launcherBox, launcherScroller })}`);
  }
  await workbenchLauncher.click();
  await page.getByRole("navigation", { name: "小说项目文件" }).waitFor({ state: "visible", timeout: 10_000 });
  await page.locator(".oh-workbench-header-toggle").click();
  await page.locator(".oh-story-tree").waitFor({ state: "detached", timeout: 10_000 });

  // The Session Store is not persisted, so the choice has to survive on its own:
  // a new Session in the same workspace must open collapsed.
  const plainBlankSession = page.getByRole("button", { name: /^(?:New session|新建会话)$/u }).filter({ visible: true }).first();
  await plainBlankSession.waitFor({ state: "visible", timeout: 10_000 });
  await plainBlankSession.click();
  await page.getByRole("treeitem", { selected: true }).filter({ hasText: /^(?:New Session|新会话)$/iu })
    .waitFor({ state: "visible", timeout: 10_000 });
  await workbenchLauncher.waitFor({ state: "visible", timeout: 10_000 });
  // DSH renders no header controls in a blank Session: the floating button is the way in there.
  if (await page.locator(".oh-story-tree").count() !== 0
    || await page.locator(".oh-story-launcher").count() !== 1
    || await layoutScroller.getAttribute("data-oh-story-layout") !== null) {
    throw new Error("A collapsed workbench reopened itself in a new Session of the same workspace.");
  }
  await workbenchLauncher.click();
  await page.getByRole("navigation", { name: "小说项目文件" }).waitFor({ state: "visible", timeout: 10_000 });
  if (await layoutScroller.getAttribute("data-oh-story-layout") !== "wide") {
    throw new Error("The launcher did not hand the layout back to the workbench.");
  }
});
