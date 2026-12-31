import { assertElementFocused, panelToggle, resizeTo, selectSession, selectWorkbenchMode, settleLayout } from "../browser.js";
import { dramaSessionTitle, storySessionTitle } from "../fixtures.js";
import { browserScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const mediaSettingsScenario = browserScenario<SmokeWorld>("media-settings", async (world, scope) => {
  const page = await scope.open();
  const sessions = await world.sessions();
  await selectSession(page, sessions.storyWorkspace.title, storySessionTitle);
  await selectWorkbenchMode(page, "视频");
  await page.locator(".oh-video-studio").getByRole("button", { name: "制作详情", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "视频制作详情" });
  await panel.locator("summary").filter({ hasText: "语音与转写设置" }).click({ timeout: 10_000 });
  const service = panel.locator('[data-media-service="openai-speech"]');
  const edit = service.getByRole("button", { name: "编辑 OpenAI 语音", exact: true });
  const state = service.locator(".oh-media-service output");
  const original = await state.innerText();
  await edit.click();
  const row = service.locator('[data-media-setting="OPENAI_API_KEY"]');
  const removeSaved = row.getByRole("button", { name: "移除", exact: true });
  if (await removeSaved.count() !== 0) throw new Error("The isolated DSH home unexpectedly contained a saved media credential.");
  const key = "oh-story-smoke-fake-key-112";
  await row.locator('input[type="password"]').fill(key);
  const [write] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/api/oh-story/media-settings")),
    service.getByRole("button", { name: "保存", exact: true }).click()
  ]);
  if (!write.ok()) throw new Error("Media credential write failed.");
  // Saving folds the fields again; the state above them says what is still missing.
  await row.waitFor({ state: "detached", timeout: 10_000 });
  await service.getByText(/^API 密钥已配置/u).waitFor({ state: "visible", timeout: 10_000 });
  if ((await write.text()).includes(key)) throw new Error("Media credential write exposed the value.");
  if ((await page.content()).includes(key) || await page.locator("input").evaluateAll((inputs, secret) => inputs.some((input) => input instanceof HTMLInputElement && input.value === secret), key)) {
    throw new Error("The saved credential remained in the DOM.");
  }
  const check = async (stored: boolean) => {
    for (const kind of ["drama", "video"]) {
      const result = await page.evaluate(async (path) => (await fetch(path)).text(), `/api/oh-story/${kind}-preflight`);
      if (result.includes(key)) throw new Error("Preflight disclosed a media credential.");
      const state = (JSON.parse(result) as { settings: { OPENAI_API_KEY: { configured: boolean; source?: string } } }).settings.OPENAI_API_KEY;
      if ((state.source === "stored") !== stored || (stored && !state.configured)) throw new Error(`Stale ${kind} media status.`);
    }
  };
  await check(true);
  // A second tab must receive the removal without a reload or an explicit focus event.
  const drama = await scope.open();
  await selectSession(drama, sessions.dramaWorkspace.title, dramaSessionTitle);
  await selectWorkbenchMode(drama, "短剧");
  await drama.getByRole("tablist", { name: "短剧工作区" }).getByRole("tab", { name: "制作", exact: true }).click();
  await drama.locator('button[aria-controls="oh-story-production-details"]').click();
  const details = drama.getByRole("region", { name: "制作详情面板" });
  await details.getByRole("button", { name: "编辑 OpenAI 图片", exact: true }).click({ timeout: 10_000 });
  const shared = details.locator('[data-media-setting="OPENAI_API_KEY"]');
  await shared.getByText("已保存", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  if ((await drama.content()).includes(key)) throw new Error("A second tab exposed the credential.");
  await page.bringToFront();
  await edit.click();
  if (await row.locator("input").inputValue() !== "") throw new Error("Editing prefilled a credential.");
  await removeSaved.click();
  await row.getByRole("button", { name: "确认移除", exact: true }).click();
  await removeSaved.waitFor({ state: "detached", timeout: 10_000 });
  await service.getByText(original, { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  await check(false);
  await shared.getByText("已保存", { exact: true }).waitFor({ state: "detached", timeout: 10_000 });
  if (await service.locator('[data-media-setting="TTS_MODEL"] input[type="text"]').inputValue() !== "") throw new Error("Editing prefilled a model name.");
  // A key that is typed and not saved outlives the header button, also while the conversation stands in front of its form.
  await drama.bringToFront();
  const typed = shared.locator('input[type="password"]');
  await typed.fill(key);
  // With the conversation beside it, the panel still fits the column it stands in.
  await resizeTo(drama, { width: 1100, height: 900 });
  const openChat = panelToggle(drama, "对话", false);
  if (await openChat.isVisible()) await openChat.click();
  await settleLayout(drama);
  const [panelBox, columnBox] = await Promise.all([details.boundingBox(), drama.locator(".oh-story-production").boundingBox()]);
  if (panelBox === null || columnBox === null || panelBox.x < columnBox.x) throw new Error(`制作详情 is cut off at the left: ${JSON.stringify({ panelBox, columnBox })}`);
  await resizeTo(drama, { width: 640, height: 900 });
  const panes = drama.getByRole("group", { name: "窄屏短剧工作台" });
  await panes.getByRole("button", { name: "对话", exact: true }).click();
  await typed.waitFor({ state: "hidden", timeout: 10_000 });
  const toggle = drama.locator(".oh-workbench-header-toggle");
  await toggle.click();
  await details.getByRole("alert").filter({ hasText: "刚填的内容还没保存" }).waitFor({ state: "visible", timeout: 10_000 });
  await assertElementFocused(typed, "The header button did not lead back to the unsaved key.");
  if (await typed.inputValue() !== key) throw new Error("The header button lost the unsaved key.");
  await details.getByRole("button", { name: "取消", exact: true }).click();
  await toggle.click();
  await drama.locator(".oh-workbench-header-toggle[aria-expanded='false']").waitFor({ state: "visible", timeout: 10_000 });
  await page.bringToFront();
  // Folded, the dialog names services only.
  await service.getByRole("button", { name: "取消", exact: true }).click();
  const visible = await panel.innerText();
  if (/[A-Z]{2,}_[A-Z]/u.test(visible)) throw new Error(`The video details show a variable name: ${visible}`);
});
