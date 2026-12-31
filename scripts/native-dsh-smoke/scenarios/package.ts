/** The packed tarball ships the runtime the four workbenches need and nothing a creator should not receive. */
import { stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";

import { TARBALL_BYTES_BUDGET } from "../../dsh-packaging.js";
import { apiScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const packageScenario = apiScenario<SmokeWorld>("package", async (world) => {
  const { archivePath } = world;
  const archive = spawnSync("tar", ["-tzf", archivePath], { encoding: "utf8", stdio: "pipe" });
  if (archive.status !== 0) throw new Error(`Could not inspect plugin tarball:\n${archive.stderr}`);
  const entries = new Set(archive.stdout.split(/\r?\n/u).filter((entry) => entry !== ""));
  const tarballBytes = (await stat(archivePath)).size;
  if (tarballBytes > TARBALL_BYTES_BUDGET) {
    throw new Error(`Plugin tarball is ${String(tarballBytes)} bytes, over the ${String(TARBALL_BYTES_BUDGET)}-byte budget; exclude non-runtime files before raising it.`);
  }
  for (const required of [
    "package/LICENSE", "package/README.md", "package/cordis.patch.yml", "package/package.json",
    "package/icon.svg", "package/locale/en.json", "package/locale/zh.json",
    "package/docs/DETAIL.md", "package/docs/DETAIL.zh.md", "package/docs/story-workbench.webp",
    "package/lib/index.js", "package/lib/client.js", "package/lib/oh-story/manifest.json", "package/lib/drama/manifest.json",
    "package/lib/novel-to-game/manifest.json",
    "package/lib/video-recap/manifest.json",
    "package/lib/oh-story/skills/story-setup/references/agent-references/flow-drafting.md",
    "package/lib/oh-story/skills/story-setup/references/agent-references/flow-opening-plan.md",
    "package/lib/oh-story/skills/story-setup/references/agent-references/deslop-guide.md",
    "package/lib/drama/skills/short-drama/references/creator-documents.md",
    "package/lib/drama/skills/short-drama-breakdown/references/reconstruct.md",
    "package/lib/drama/skills/short-drama-storyboard/references/keyframe-craft.md",
    "package/lib/drama/skills/short-drama-produce/references/builtin-providers.md",
    "package/lib/novel-to-game/skills/novel-to-game/SKILL.md",
    "package/lib/novel-to-game/skills/game-qa/references/qa-contract.md",
    "package/lib/video-recap/skills/video-recap/references/playbooks/long-form-recap.md",
    "package/lib/video-recap/skills/video-recap/scripts/probe.py",
    "package/lib/video-recap/skills/video-recap/scripts/plan.py",
    "package/lib/video-recap/skills/video-recap/scripts/render.py",
    "package/lib/video-recap/skills/video-recap/scripts/check.py",
    "package/lib/video-recap/skills/video-reference/scripts/analyze_reference.py"
  ]) {
    if (!entries.has(required)) throw new Error(`Plugin tarball is missing ${required}.`);
  }
  const rootDocs = [...entries].filter((entry) => /^package\/lib\/(?:oh-story|drama|novel-to-game|video-recap)\/(?:CHANGELOG|HISTORY|README)[^/]*\.md$/iu.test(entry));
  if (rootDocs.length > 0) throw new Error(`Plugin tarball still bundles upstream root documents: ${rootDocs.join(", ")}`);
  // NovelToGame 0.7.0's example is a ~100 MB interactive film; upstream examples are not bundled.
  const bundledExamples = [...entries].filter((entry) => entry.startsWith("package/lib/novel-to-game/examples/"));
  if (bundledExamples.length > 0) throw new Error(`Plugin tarball still bundles NovelToGame examples: ${bundledExamples.slice(0, 3).join(", ")}`);
  for (const entry of entries) {
    // Only the plugin's own source and tests are forbidden. Bundled upstream knowledge
    // legitimately carries a src/ tree — short-drama-edit ships the optional Remotion
    // subtitle overlay that way.
    if (/^package\/(?:src|tests)\//u.test(entry)
      || /(?:^|\/)__pycache__(?:\/|$)/u.test(entry)
      || /\.pyc$/u.test(entry)
      || /(?:^|\/)\.DS_Store$/u.test(entry)
      || /(?:^|\/)\.omc(?:\/|$)/u.test(entry)
      || /copy-path-safety\.(?:py|js)$/u.test(entry)
      || /dashboard_server\.py$/u.test(entry)
      || /drama\/skills\/short-drama\/scripts\/creator_views\.py$/u.test(entry)
      || /video-recap\/skills\/video-recap\/(?:scripts\/dashboard\.py|assets\/dashboard\.html|scripts\/dashboard_[a-z]+\.py|scripts\/dashboard\/|assets\/dashboard\/)/u.test(entry)
      || /drama\/skills\/short-drama\/references\/lifecycle-commands\.md$/u.test(entry)) {
      throw new Error(`Plugin tarball retained forbidden content: ${entry}`);
    }
  }
});
