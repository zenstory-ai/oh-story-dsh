import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-host-webserver";
import type {} from "@deepseek-ai/dsh-settings";
import type {} from "@deepseek-ai/dsh-skill";
import type {} from "@deepseek-ai/dsh-subagent";
import type {} from "@deepseek-ai/dsh-tools";
import { Config, readWelcomeGuideConfig } from "./config.js";
import { createDramaSkillProvider, createNovelToGameSkillProvider, createOhStorySkillProvider, createVideoRecapSkillProvider, defaultDramaSkillRoot } from "./skill-provider.js";
import { ensureDramaAdapterConfig } from "./drama-adapters.js";
import { DRAMA_PYTHON, hostPython } from "./host-python.js";
import { registerOhStoryHooks } from "./native-hooks.js";
import { registerOhStoryRoleTool } from "./role-tool.js";
import { registerOhStoryProductionTool } from "./production-tool.js";
import { registerWorkspaceRoute } from "./workspace-route.js";
import { assertTrustedWorkspaceAuthority } from "./workspace-request-trust.js";

export const name = "oh-story";
export const inject = ["skills", "subagents", "tools", "typert", "webServer"];

export { Config };

/** Mount only domain contributions into the current DSH process. */
export async function apply(context: Context, config: Config): Promise<void> {
  const trustedHosts = config.trustedHosts;
  for (const entry of trustedHosts) assertTrustedWorkspaceAuthority(entry);
  // Optional: hosts without the settings service still load the plugin. The type-only import above
  // gives `settings` its DSH type; nothing from @deepseek-ai/dsh-settings is loaded at runtime.
  void context.inject(["settings"], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, context.fiber));
  });
  context.skills.registerProvider(() => createOhStorySkillProvider());
  context.skills.registerProvider(() => createDramaSkillProvider());
  context.skills.registerProvider(() => createNovelToGameSkillProvider());
  context.skills.registerProvider(() => createVideoRecapSkillProvider());
  registerOhStoryHooks(context);
  registerOhStoryProductionTool(context);
  registerWorkspaceRoute(context, {
    maxBytes: config.editorMaxBytes,
    trustedHosts,
    welcomeGuide: () => readWelcomeGuideConfig(config.welcomeGuide)
  });
  // Pre-warm the bundled Drama adapter config asynchronously so plugin activation
  // never blocks on Python subprocess probes; cancellation stops writes on dispose.
  context.effect(() => {
    let disposed = false;
    void hostPython(DRAMA_PYTHON)
      .then((probe) => {
        if (disposed || context.fiber.uid === null) return;
        return ensureDramaAdapterConfig(defaultDramaSkillRoot(), { python: probe.command });
      })
      .catch(() => undefined);
    return () => { disposed = true; };
  }, "oh-story: drama adapter prewarm");
  await registerOhStoryRoleTool(context);
  if (context.fiber.uid === null) return;
}

export default { name, inject, Config, apply };
