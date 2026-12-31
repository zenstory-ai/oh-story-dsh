import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { documentEditor, selectSession, selectWorkbenchMode } from "../browser.js";
import { dramaSessionTitle } from "../fixtures.js";
import { browserScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const dramaDocumentsScenario = browserScenario<SmokeWorld>("drama-documents", async (world, scope) => {
  const s = await world.sessions();
  const scriptPath = join(world.dramaRoot, "剧集/EP001/剧本.md");
  const original = await readFile(scriptPath, "utf8");
  const storyboard = join(world.dramaRoot, "剧集/EP001/分镜.md");
  const originalShots = await readFile(storyboard);
  const path = join(world.dramaRoot, "剧集/EP001/剪辑单.md");
  await writeFile(path, Buffer.from([0xff, 0xff]), { flag: "wx" });
  try {
    await writeFile(scriptPath, original.replace(/\r?\n/gu, "\r\n"));
    const page = await scope.open();
    await selectSession(page, s.dramaWorkspace.title, dramaSessionTitle);
    await selectWorkbenchMode(page, "短剧");
    const production = page.getByRole("tablist", { name: "短剧生产视图" });
    await production.getByRole("tab", { name: "概况" }).click();
    const retry = page.getByRole("button", { name: "重新读取剪辑单" });
    await retry.waitFor({ state: "visible" });
    for (const id of ["SC001", "SC002"]) {
      await page.locator(".oh-drama-scene-row").filter({ hasText: id }).click();
      const script = documentEditor(page, "剧集/EP001/剧本.md");
      const heading = await script.evaluate((node) => {
        const editor = node as HTMLTextAreaElement;
        return editor.value.slice(editor.selectionStart).split("\n", 1)[0];
      });
      if (!heading?.startsWith(`## EP001-${id}`)) throw new Error(`Opening ${id} selected the wrong scene: ${heading}`);
      await page.getByRole("tab", { name: "制作", exact: true }).click();
    }
    await production.getByRole("tab", { name: "画布" }).click();
    await page.locator(".oh-story-canvas article").first().waitFor({ state: "visible" });
    await production.getByRole("tab", { name: "成片" }).click();
    if (await page.locator(".oh-story-sequence > ol > li").count() !== 22) throw new Error("The invalid cut list hid the storyboard.");
    await writeFile(path, [
      "# EP001 剪辑单", "- **画幅与帧率：** 1080×1920 · 24fps",
      "## CUT-EP001-001 · 开场", "- 来源：SHOT-EP001-001", "- 时长：4.00", "- 字幕：3-5 天内交货",
      "## CUT-EP001-002 · 第二镜", "- 来源：SHOT-EP001-002", "- 时长：4.00", "- **字幕：** 先坐下。", "- **字幕时间：** .20～1.50"
    ].join("\n"));
    await retry.click();
    await retry.waitFor({ state: "hidden" });
    for (const text of ["3-5 天内交货", "先坐下。"]) {
      await page.getByRole("button", { name: `台词 ${text}`, exact: true }).waitFor({ state: "visible" });
    }
    // A later failed read must not silently show stale shots, or discard their manual order.
    await page.getByRole("button", { name: "下移 攥紧的茶杯", exact: true }).click();
    await writeFile(storyboard, Buffer.from([0xff, 0xff]));
    await page.getByRole("button", { name: "刷新项目文件", exact: true }).click();
    const retryShots = page.getByRole("button", { name: "重新读取文稿", exact: true });
    await retryShots.waitFor({ state: "visible" });
    await writeFile(storyboard, originalShots);
    await retryShots.click();
    await retryShots.waitFor({ state: "hidden" });
    if (await page.locator(".oh-story-sequence > ol > li strong").first().getAttribute("title") !== "SHOT-EP001-002") {
      throw new Error("A storyboard read failure reset the manual shot order.");
    }
  } finally {
    await writeFile(storyboard, originalShots);
    await writeFile(scriptPath, original);
    await rm(path, { force: true });
  }
});
