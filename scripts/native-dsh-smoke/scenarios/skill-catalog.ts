/** Every bundled Skill reaches the Session catalog from the installed plugin, not from a same-named copy elsewhere. */

import { rpc } from "../../native-dsh-helpers.js";
import { apiScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const skillCatalogScenario = apiScenario<SmokeWorld>("skill-catalog", async (world) => {
  const { origin } = world;
  const s = await world.sessions();
  const catalog = await rpc<{ readonly skills: readonly { readonly name: string; readonly path?: string }[] }>(origin, "skills/list", { request: { sessionId: s.storySession } });
  const ohStorySkills = catalog.skills.filter((skill) => skill.name === "story" || skill.name.startsWith("story-") || skill.name === "browser-cdp");
  const dramaSkills = catalog.skills.filter((skill) => skill.name === "short-drama" || skill.name.startsWith("short-drama-"));
  const gameSkills = catalog.skills.filter((skill) => [
    "novel-to-game", "novel-game-analyze", "game-design", "game-build", "game-qa"
  ].includes(skill.name));
  const videoSkills = catalog.skills.filter((skill) => [
    "video-recap", "video-reference"
  ].includes(skill.name));
  if (ohStorySkills.length !== 14) throw new Error(`Expected 14 Oh Story Skills, found ${String(ohStorySkills.length)}.`);
  if (dramaSkills.length !== 12) throw new Error(`Expected 12 Drama Skills, found ${String(dramaSkills.length)}.`);
  if (gameSkills.length !== 5) throw new Error(`Expected 5 NovelToGame Skills, found ${String(gameSkills.length)}.`);
  if (JSON.stringify(videoSkills.map((skill) => skill.name).sort()) !== JSON.stringify(["video-recap", "video-reference"])) {
    throw new Error(`Expected video-recap 0.7.0's two user-invocable entries, found ${videoSkills.map((skill) => skill.name).join(", ")}.`);
  }
  // Names alone cannot tell the plugin's bridged Skills from same-named copies found elsewhere.
  const foreignSkills = [...ohStorySkills, ...dramaSkills, ...gameSkills, ...videoSkills]
    .filter((skill) => !(skill.path ?? "").replaceAll("\\", "/").includes("/@oh-story/dsh/lib/"));
  if (foreignSkills.length > 0) {
    throw new Error(`Skills did not come from the installed plugin: ${JSON.stringify(foreignSkills.map((skill) => ({ name: skill.name, path: skill.path })))}`);
  }
});
