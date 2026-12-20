import { selectSession, selectWorkbenchMode } from "../browser.js";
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
  await panel.locator("summary").filter({ hasText: "运行环境" }).click();
  await panel.getByText("配置语音合成与转写", { exact: true }).click({ timeout: 10_000 });
  const row = panel.locator('[data-media-setting="OPENAI_API_KEY"]');
  const status = row.locator("output");
  const original = await status.innerText();
  const saved = "已保存到 DSH";
  if (original === saved) throw new Error("The isolated DSH home unexpectedly contained a saved media credential.");
  const key = "oh-story-smoke-fake-key-112";
  const edit = row.getByRole("button", { name: /^(设置|编辑) OPENAI_API_KEY$/u });
  await edit.click();
  await row.locator('input[type="password"]').fill(key);
  const [write] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/api/oh-story/media-settings")),
    row.getByRole("button", { name: "保存", exact: true }).click()
  ]);
  if (!write.ok()) throw new Error("Media credential write failed.");
  await row.getByText(saved, { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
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
  await details.getByText("配置 OpenAI Image", { exact: true }).click({ timeout: 10_000 });
  const shared = details.locator('[data-media-setting="OPENAI_API_KEY"]');
  await shared.getByText(saved, { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  if ((await drama.content()).includes(key)) throw new Error("A second tab exposed the credential.");
  await page.bringToFront();
  await edit.click();
  if (await row.locator("input").inputValue() !== "") throw new Error("Editing prefilled a credential.");
  await row.getByRole("button", { name: "移除 OPENAI_API_KEY" }).click();
  await row.getByText(original, { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  await check(false);
  await shared.getByText(original, { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  const model = panel.locator('[data-media-setting="TTS_MODEL"]');
  await model.getByRole("button", { name: /^(设置|编辑) TTS_MODEL$/u }).click();
  if (await model.locator('input[type="text"]').inputValue() !== "") throw new Error("Editing prefilled a model name.");
});
