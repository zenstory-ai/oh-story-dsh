import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-host-webserver";
import type {} from "@deepseek-ai/dsh-settings";
import type {} from "@deepseek-ai/dsh-skill";
import type {} from "@deepseek-ai/dsh-subagent";
import type {} from "@deepseek-ai/dsh-tools";
import { checkDeprecatedTrustedHosts, Config, readWelcomeGuideConfig } from "./config.js";
import { createDramaSkillProvider, createNovelToGameSkillProvider, createOhStorySkillProvider, createVideoRecapSkillProvider, defaultDramaSkillRoot } from "./skill-provider.js";
import { createSkillShadowCheck, PublishedSkills, skillShadows } from "./skill-shadowing.js";
import { ensureDramaAdapterConfig } from "./drama-adapters.js";
import { DRAMA_PYTHON, hostCommandProbe, hostPython } from "./host-python.js";
import { registerOhStoryHooks } from "./native-hooks.js";
import { registerOhStoryRoleTool } from "./role-tool.js";
import { registerOhStoryProductionTool } from "./production-tool.js";
import { registerOhStoryMediaRunTool } from "./media-run-tool.js";
import { registerWorkspaceRoute } from "./workspace-route.js";

export const name = "oh-story";
export const inject = ["skills", "subagents", "tools", "typert", "webServer"];

export { Config };

/** Mount only domain contributions into the current DSH process. */
export async function apply(context: Context, config: Config): Promise<void> {
  const logger = context.logger("oh-story");
  checkDeprecatedTrustedHosts(config.trustedHosts, (message) => { logger.warn(message); });
  // Optional: hosts without the settings service still load the plugin. The type-only import above
  // gives `settings` its DSH type; nothing from @deepseek-ai/dsh-settings is loaded at runtime.
  void context.inject(["settings"], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, context.fiber));
  });
  const onSkip = (path: string, error: unknown): void => { logger.warn("bundled Skill %s skipped: %s", path, error); };
  const providers = [
    createOhStorySkillProvider(undefined, { onSkip }),
    createDramaSkillProvider(undefined, { onSkip }),
    createNovelToGameSkillProvider(undefined, { onSkip }),
    createVideoRecapSkillProvider(undefined, { onSkip })
  ];
  for (const provider of providers) context.skills.registerProvider(() => provider);
  const published = new PublishedSkills(providers);
  context.on("tools/pre-execute", createSkillShadowCheck(context.skills, published, logger));
  registerOhStoryHooks(context);
  registerOhStoryProductionTool(context);
  registerOhStoryMediaRunTool(context);
  registerWorkspaceRoute(context, {
    maxBytes: config.editorMaxBytes,
    welcomeGuide: () => readWelcomeGuideConfig(config.welcomeGuide),
    skillShadows: (agent, cwd, signal) => skillShadows(context.skills, published, agent, cwd, signal)
  });
  // Pre-warm the bundled Drama adapter config asynchronously so plugin activation
  // never blocks on Python subprocess probes; cancellation stops writes on dispose.
  context.effect(() => {
    let disposed = false;
    void hostPython(DRAMA_PYTHON, hostCommandProbe(context.get("subprocess")))
      .then((probe) => {
        if (disposed || context.fiber.uid === null) return;
        return ensureDramaAdapterConfig(defaultDramaSkillRoot(), { python: probe.command });
      })
      .catch((error: unknown) => { logger.warn("preparing the bundled Drama adapter config failed: %s", error); });
    return () => { disposed = true; };
  }, "oh-story: drama adapter prewarm");
  await registerOhStoryRoleTool(context);
}

export default { name, inject, Config, apply };
