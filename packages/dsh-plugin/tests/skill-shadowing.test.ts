import { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import { bindScopeParent, createScope } from "@deepseek-ai/dsh-scope";
import SkillRegistry, { type SkillCandidate, type SkillProvider } from "@deepseek-ai/dsh-skill";
import type { PreToolDecision, ToolExecution } from "@deepseek-ai/dsh-tools";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDramaSkillProvider, createOhStorySkillProvider } from "../src/skill-provider.js";
import { createSkillShadowCheck, PublishedSkills, skillShadows, type SkillCatalogReader } from "../src/skill-shadowing.js";

const allow = async (): Promise<PreToolDecision> => ({ kind: "allow" });

/** A stand-in for dsh-skill-filesystem: the same provider shape, serving fixed project copies. */
function projectCopies(entries: readonly { readonly name: string; readonly path: string; readonly source?: string }[]): SkillProvider {
  return {
    name: "filesystem",
    list: () => Promise.resolve(entries.map((entry): SkillCandidate => ({
      name: entry.name,
      description: `local ${entry.name}`,
      invocation: { modelInvocable: true, userInvocable: true },
      source: entry.source ?? "project-agents",
      provider: "filesystem",
      path: entry.path,
      rank: 100,
      locator: entry.path
    }))),
    get: () => Promise.resolve(undefined)
  };
}

/** An Agent created in this directory, with DSH's `workingDirectory` service when one is given. */
function localAgent(cwd: string, workingDirectory?: unknown): Agent {
  return { session: { header: { cwd } }, ctx: { get: (name: string) => name === "workingDirectory" ? workingDirectory : undefined } } as unknown as Agent;
}

const disposers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
});

/**
 * DSH's real registry: plugin providers in the global layer (as `apply` registers them) and a copy
 * mounted in an Agent preset's scope (as DSH Web's presets mount dsh-skill-filesystem).
 */
async function layeredRegistry(presetCopies: SkillProvider) {
  const context = new Context();
  await context.plugin(SkillRegistry);
  disposers.push(() => context.fiber.dispose());
  const providers = [createOhStorySkillProvider(), createDramaSkillProvider()];
  const preset = {};
  await context.plugin({
    name: "layers",
    inject: ["skills"],
    apply(child: Context) {
      for (const provider of providers) child.skills.registerProvider(() => provider);
      createScope(child, preset).ctx.skills.registerProvider(() => presetCopies);
    }
  });
  // An Agent is its own scope key; DSH binds a preset's Agents under the preset's scope.
  const presetAgent = localAgent("/book");
  bindScopeParent(presetAgent, preset);
  const plainAgent = localAgent("/book");
  return { skills: context.skills, published: new PublishedSkills(providers), presetAgent, plainAgent };
}

describe("shadowed plugin Skills", () => {
  it("reports a plugin name a preset-layer copy wins in DSH's real registry, and only for that preset's Agents", async () => {
    const copies = projectCopies([
      { name: "story", path: "/book/.agents/skills/story/SKILL.md" },
      { name: "short-drama", path: "/home/u/.dsh/skills/short-drama.md", source: "user-dsh" },
      { name: "my-own-skill", path: "/book/.agents/skills/my-own-skill/SKILL.md" }
    ]);
    const { skills, published, presetAgent, plainAgent } = await layeredRegistry(copies);
    const names = await published.skillNames();
    expect(names.has("story")).toBe(true);
    expect(names.has("short-drama")).toBe(true);

    await expect(skillShadows(skills, published, presetAgent, "/book")).resolves.toEqual({
      complete: true,
      shadows: [
        { name: "short-drama", provider: "filesystem", source: "user-dsh", path: "/home/u/.dsh/skills/short-drama.md", target: "/home/u/.dsh/skills/short-drama.md" },
        { name: "story", provider: "filesystem", source: "project-agents", path: "/book/.agents/skills/story/SKILL.md", target: "/book/.agents/skills/story" }
      ]
    });
    // An Agent outside the preset sees only the global layer: the plugin's own Skills win.
    await expect(skillShadows(skills, published, plainAgent, "/book")).resolves.toEqual({ complete: true, shadows: [] });
  });

  it("escalates an allowed skill load of a shadowed name to ask, naming the copy and the fix", async () => {
    const { skills, published, presetAgent } = await layeredRegistry(projectCopies([{ name: "story", path: "/book/.agents/skills/story/SKILL.md" }]));
    const check = createSkillShadowCheck(skills, published);
    const exec = (name: unknown, tool = "skill") =>
      ({ name: tool, arguments: { name }, agent: presetAgent, signal: new AbortController().signal }) as unknown as ToolExecution;

    const decision = await check(exec("story"), allow);
    expect(decision).toMatchObject({
      kind: "ask",
      reason: expect.stringContaining("/book/.agents/skills/story/SKILL.md"),
      displayReason: {
        en: expect.stringContaining("rename or remove /book/.agents/skills/story"),
        zh: expect.stringContaining("重命名或删除 /book/.agents/skills/story")
      }
    });
    await expect(check(exec("story-deslop"), allow)).resolves.toEqual({ kind: "allow" });
    await expect(check(exec("my-own-skill"), allow)).resolves.toEqual({ kind: "allow" });
    await expect(check(exec("story", "read"), allow)).resolves.toEqual({ kind: "allow" });
    await expect(check(exec(42), allow)).resolves.toEqual({ kind: "allow" });
    const deny = { kind: "deny", reason: "policy" } as const;
    await expect(check(exec("story"), async () => deny)).resolves.toBe(deny);
  });

  it("looks where DSH's skill tool looks: the Session's current directory, on its selected host", async () => {
    const snapshot = vi.fn<SkillCatalogReader["snapshot"]>(() => Promise.resolve({ skills: [], complete: true }));
    const check = createSkillShadowCheck({ snapshot }, new PublishedSkills([createOhStorySkillProvider()]));
    const load = (agent: Agent) => check({ name: "skill", arguments: { name: "story" }, agent, signal: new AbortController().signal } as unknown as ToolExecution, allow);
    await load(localAgent("/book", { get: () => "/book-worktree", host: () => undefined }));
    expect(snapshot.mock.lastCall?.[0]).toMatchObject({ cwd: "/book-worktree" });
    expect(snapshot.mock.lastCall?.[0]).not.toHaveProperty("host");
    await load(localAgent("/book", { get: () => "/book", host: () => ({ id: "build", cwd: "/srv/book" }) }));
    expect(snapshot.mock.lastCall?.[0]).toMatchObject({ cwd: "/srv/book", host: "build" });
  });

  it("allows the load and logs when the catalog read fails, but propagates cancellation", async () => {
    const providers = [createOhStorySkillProvider()];
    const failing: SkillCatalogReader = { snapshot: vi.fn(() => Promise.reject(new Error("catalog down"))) };
    const warn = vi.fn();
    const check = createSkillShadowCheck(failing, new PublishedSkills(providers), { warn });
    const agent = localAgent("/book");
    const exec = { name: "skill", arguments: { name: "story" }, agent, signal: new AbortController().signal } as unknown as ToolExecution;
    await expect(check(exec, allow)).resolves.toEqual({ kind: "allow" });
    expect(warn).toHaveBeenCalledWith(expect.any(String), "story", expect.any(Error));

    const aborted = new AbortController();
    aborted.abort();
    await expect(check({ ...exec, signal: aborted.signal } as ToolExecution, allow)).rejects.toThrow("catalog down");
  });

  it("passes DSH's partial-discovery flag through to the banner", async () => {
    const providers = [createOhStorySkillProvider()];
    const partial: SkillCatalogReader = { snapshot: () => Promise.resolve({ skills: [], complete: false }) };
    await expect(skillShadows(partial, new PublishedSkills(providers), localAgent("/book"), "/book")).resolves.toEqual({ shadows: [], complete: false });
  });
});
