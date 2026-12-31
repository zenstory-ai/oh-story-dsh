/**
 * Architecture review H3: DSH's Agent preset reads `~/.agents/skills` and a same-named copy there
 * beats the plugin's global Skill provider. A creator who deployed Oh Story for another agent gets
 * that copy without noticing; the workbench must say so (contract: notes/feature/2026-12-13
 * shadowed-skill-detection, banner from G5). This writes the copy into the smoke's isolated
 * DSH_AGENTS_HOME, which DSH watches on all three supported lines, and removes it afterwards.
 */
import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { SkillShadowReport } from "../../../packages/dsh-plugin/src/skill-shadowing.js";
import { dshFetch } from "../../native-dsh-helpers.js";
import { selectSession, waitForValue } from "../browser.js";
import { storySessionTitle } from "../fixtures.js";
import { browserScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const shadowedSkillScenario = browserScenario<SmokeWorld>("shadowed-skill", async (world, scope) => {
  const s = await world.sessions();
  const copy = join(world.agentsHome, "skills", "story");
  const copyFile = join(copy, "SKILL.md");
  const route = `${world.origin}/api/oh-story/skill-shadows?sessionId=${encodeURIComponent(s.storySession)}`;
  const report = async (): Promise<SkillShadowReport> => {
    const response = await dshFetch(route);
    if (!response.ok) throw new Error(`GET /api/oh-story/skill-shadows returned ${String(response.status)}.`);
    return await response.json() as SkillShadowReport;
  };
  const before = await report();
  if (before.shadows.length !== 0) throw new Error(`The smoke's isolated agents home already shadows plugin Skills: ${JSON.stringify(before)}`);
  await mkdir(copy, { recursive: true });
  await writeFile(copyFile, "---\nname: story\ndescription: A copy of Oh Story deployed for another agent.\n---\n\n# story\n\nThis copy was written by the packaged smoke.\n");
  try {
    const shadowed = await waitForValue(report, (value) => value.shadows.some((shadow) => shadow.name === "story"),
      "DSH did not report the user-level story copy as shadowing the plugin's Skill", 20_000);
    const shadow = shadowed.shadows.find((entry) => entry.name === "story");
    if (shadow?.source !== "user-agents" || shadow.path === undefined || shadow.target === undefined
      || await realpath(shadow.path) !== await realpath(copyFile) || await realpath(shadow.target) !== await realpath(copy)) {
      throw new Error(`The shadow report does not name the copy and what to rename: ${JSON.stringify(shadowed)}`);
    }
    const page = await scope.open();
    await selectSession(page, s.storyWorkspace.title, storySessionTitle);
    const banner = page.locator("main .oh-workbench-notices .oh-notice").filter({ hasText: "Skill「story」用的是本地副本" });
    await banner.waitFor({ state: "visible", timeout: 20_000 });
    if ((await banner.innerText()).includes(shadow.path)) throw new Error("The Skill notice shows a path before 详情 is opened.");
    await banner.getByRole("button", { name: "详情", exact: true }).click();
    const text = await banner.innerText();
    if (!text.includes("story") || !text.includes(shadow.path) || !text.includes(shadow.target) || !text.includes("oh-story-dsh 为 DSH 改造的版本")) {
      throw new Error(`The workbench banner does not tell the creator which copy loads and what to rename: ${JSON.stringify(text)}`);
    }
    await banner.getByRole("button", { name: "知道了", exact: true }).click();
    await banner.waitFor({ state: "detached", timeout: 10_000 });
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
  await waitForValue(report, (value) => value.shadows.length === 0, "Removing the copy did not clear the shadow report", 20_000);
});
