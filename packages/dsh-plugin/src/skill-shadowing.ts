import { basename, dirname } from "node:path";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { SkillCatalogSnapshot, SkillProvider, SkillViewOptions } from "@deepseek-ai/dsh-skill";
import type { PreToolDecision, ToolExecution } from "@deepseek-ai/dsh-tools";
import { baseToolName, SKILL_TOOL_ARGUMENTS } from "./tool-arguments.js";
import { sessionExecutionHost, sessionWorkingDirectory } from "./working-directory.js";

/**
 * A Skill name the plugin publishes that a nearer DSH skill layer answers instead.
 *
 * DSH's skill registry merges the global layer with the viewing Agent's scope chain, and the
 * nearest layer's entry wins a duplicate name outright; rank only orders duplicates inside one layer
 * (`SkillRegistry.collectFresh` on 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.1). The plugin registers
 * its providers globally, while DSH Web's Agent presets mount `dsh-skill-filesystem` in their own
 * layer, which reads the project's `.dsh/skills` and `.agents/skills` and the user's `~/.dsh/skills`
 * and `~/.agents/skills`. A copy of `story` there (Oh Story's own story-setup installs one for other
 * hosts) therefore replaces the DSH-adapted Skill for every Agent of that preset.
 *
 * This is the `GET /api/oh-story/skill-shadows?sessionId=<id>` response item the workbench renders as
 * a banner: `name` is shadowed, `path` (when the winning provider gives one) is the winning Skill file,
 * `target` is what to rename or remove — the Skill's folder for a `<name>/SKILL.md` Skill, the file
 * itself for a single-file `<name>.md` Skill (dsh-skill-filesystem discovers both) — and `source` is
 * DSH's discovery source (such as `project-agents` or `user-agents`).
 */
export interface SkillShadow {
  readonly name: string;
  readonly provider: string;
  readonly source: string;
  readonly path?: string;
  readonly target?: string;
}

/** `GET /api/oh-story/skill-shadows` body. `complete: false` means DSH's discovery was partial. */
export interface SkillShadowReport {
  readonly shadows: readonly SkillShadow[];
  readonly complete: boolean;
}

/** The part of DSH's skill registry the check reads; identical on every supported line. */
export interface SkillCatalogReader {
  snapshot(options?: SkillViewOptions): Promise<SkillCatalogSnapshot>;
}

/** The plugin's named logger, as `context.logger("oh-story")` returns it. */
export interface PluginLogger {
  warn(format: unknown, ...args: unknown[]): void;
}

/** The plugin's own Skill providers and the names they publish. */
export class PublishedSkills {
  private names: Promise<ReadonlySet<string>> | undefined;
  private readonly providerNames: ReadonlySet<string>;

  constructor(private readonly providers: readonly SkillProvider[]) {
    this.providerNames = new Set(providers.map((provider) => provider.name));
  }

  ownsProvider(name: string): boolean {
    return this.providerNames.has(name);
  }

  /** Every name the bundled providers publish. The bundled files never change while DSH runs. */
  skillNames(): Promise<ReadonlySet<string>> {
    this.names ??= Promise.all(this.providers.map(async (provider) => {
      const listed = await provider.list({});
      return ("candidates" in listed ? listed.candidates : listed).map((candidate) => candidate.name);
    })).then((lists) => new Set(lists.flat()), (error: unknown) => {
      this.names = undefined;
      throw error;
    });
    return this.names;
  }
}

/**
 * The plugin-published names that another provider answers for `agent` in `cwd`. When the Session
 * works on another execution host, DSH's `skill` tool reads project Skills there, so this does too.
 */
export async function skillShadows(
  skills: SkillCatalogReader,
  published: PublishedSkills,
  agent: Agent,
  cwd: string,
  signal?: AbortSignal
): Promise<SkillShadowReport> {
  const host = sessionExecutionHost(agent.ctx, agent);
  const [names, snapshot] = await Promise.all([
    published.skillNames(),
    skills.snapshot({ ...host === undefined ? { cwd } : { cwd: host.cwd, host: host.id }, scope: agent, ...(signal === undefined ? {} : { signal }) })
  ]);
  const shadows = snapshot.skills
    .filter((skill) => names.has(skill.name) && !published.ownsProvider(skill.provider))
    .map((skill): SkillShadow => ({
      name: skill.name,
      provider: skill.provider,
      source: skill.source,
      ...(skill.path === undefined ? {} : { path: skill.path, target: basename(skill.path) === "SKILL.md" ? dirname(skill.path) : skill.path })
    }));
  return { shadows, complete: snapshot.complete };
}

function shadowReason(shadow: SkillShadow): { readonly reason: string; readonly displayReason: { readonly en: string; readonly zh: string } } {
  const where = shadow.path ?? `${shadow.provider} (${shadow.source})`;
  const fix = shadow.target ?? where;
  return {
    reason: `The Skill "${shadow.name}" resolves to ${where}, not to the oh-story-dsh version adapted for DSH. That copy may tell you to deploy agents, start a Dashboard, or use another host's tools. Ask the user before following it; to use the adapted version, they rename or remove ${fix}.`,
    displayReason: {
      en: `"${shadow.name}" will load the copy at ${where} instead of the version oh-story-dsh adapted for DSH. To use the adapted one, rename or remove ${fix}.`,
      zh: `「${shadow.name}」将加载 ${where} 处的副本，而不是 oh-story-dsh 为 DSH 改造的版本。要用改造版，请重命名或删除 ${fix}。`
    }
  };
}

/**
 * `tools/pre-execute` for DSH's `skill` loader: when the model loads a plugin-published name that a
 * nearer layer shadows, escalate an allowed call to `ask`, naming the winning copy. `ask` (with
 * `reason` and `displayReason`) is part of `PreToolDecision` on 0.2.2-rc.5, 0.2.3-alpha.4 and
 * 0.3.0-rc.1, and it lets the user still choose their own copy; `tools/pre-execute` has no
 * additional-context channel on any line. A call another listener denies stays denied.
 */
export function createSkillShadowCheck(skills: SkillCatalogReader, published: PublishedSkills, logger?: PluginLogger) {
  return async (exec: ToolExecution, next: () => Promise<PreToolDecision>): Promise<PreToolDecision> => {
    const agent = exec.agent;
    const args = exec.arguments;
    const requested = typeof args === "object" && args !== null && !Array.isArray(args)
      ? (args as Record<string, unknown>)[SKILL_TOOL_ARGUMENTS.skill.name]
      : undefined;
    if (baseToolName(exec) !== "skill" || agent === undefined || typeof requested !== "string") return next();
    const cwd = sessionWorkingDirectory(agent.ctx, agent);
    if (cwd === undefined) return next();
    const decision = await next();
    if (decision.kind !== "allow") return decision;
    let report: SkillShadowReport;
    try {
      report = await skillShadows(skills, published, agent, cwd, exec.signal);
    } catch (error) {
      if (exec.signal.aborted) throw error;
      // The check is advisory; a failed catalog read never blocks loading a Skill.
      logger?.warn("shadowed-Skill check for %s failed: %s", requested, error);
      return decision;
    }
    const shadow = report.shadows.find((candidate) => candidate.name === requested);
    return shadow === undefined ? decision : { kind: "ask", ...shadowReason(shadow) };
  };
}
