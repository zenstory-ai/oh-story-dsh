import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Agent } from "@deepseek-ai/dsh-agent";
import { bindScopeParent, type ScopeKey } from "@deepseek-ai/dsh-scope";
import type { Session, SessionId } from "@deepseek-ai/dsh-session";
import type { ToolExecution, ToolRunContext, ToolRuntime } from "@deepseek-ai/dsh-tools";
import { describe, expect, it, vi } from "vitest";
import { ohStoryRoleLabel, ohStoryRoleOfSession } from "../src/role-identity.js";
import { OH_STORY_ROLE_NAMES } from "../src/role-provider.js";
import { agentEffect } from "./support/agent-effect.js";
import { ToolArgsError } from "@deepseek-ai/dsh-tools";
import { createOhStoryRoleTool, OH_STORY_ROLE_TOOL_NAME, RoleAgents, roleToolFilter, type OhStoryRoleSubagents } from "../src/role-tool.js";
import {
  bundledReferenceGuard,
  createOhStoryReferenceTool,
  OH_STORY_REFERENCE_TOOL_NAME
} from "../src/reference-tool.js";

function createRoleHarness(
  options: {
    readonly output?: readonly { readonly type: "text"; readonly text: string }[];
    readonly stopReason?: "completed" | "max-tokens";
    readonly diagnostic?: string;
    readonly availableTools?: (name: string, scope?: ScopeKey) => unknown;
  } = {}
) {
  const dispose = vi.fn(async () => {});
  const retractSection = vi.fn();
  const liftRestriction = vi.fn();
  const section = vi.fn(() => retractSection);
  const restrict = vi.fn(() => liftRestriction);
  const childSession = { header: { cwd: "/books/demo" } } as unknown as Session;
  const listeners: Array<(payload: { readonly agent: Agent }) => void> = [];
  const getTool = vi.fn(options.availableTools ?? presetScopedTools());
  const startActivation = vi.fn(async (spec: { readonly childId: SessionId }) => {
    const childAgent = {
      id: spec.childId,
      session: childSession,
      ctx: {
        effect: agentEffect().effect,
        get: (key: string) => key === "systemPrompt"
          ? { section, getSectionOrder: () => 10 }
          : key === "tools"
            ? { restrict, getRegistration: getTool }
            : undefined
      }
    } as unknown as Agent;
    bindScopeParent(childAgent, presetScope);
    for (const listener of listeners) listener({ agent: childAgent });
    return {
      childId: spec.childId,
      result: Promise.resolve({
        output: options.output ?? [{ type: "text", text: "ok" }],
        stopReason: options.stopReason ?? "completed",
        ...(options.diagnostic === undefined ? {} : { diagnostic: options.diagnostic })
      }),
      dispose
    };
  });
  const agent = {
    ctx: {
      // Agent Mode's program root: `get` answers for `run_code` only, so a Role must not ask it.
      tools: { getRegistration: getTool, get: (name: string) => name === "run_code" ? {} : undefined },
      on: (_event: string, listener: (payload: { readonly agent: Agent }) => void) => {
        listeners.push(listener);
        return () => {
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
        };
      }
    }
  } as unknown as Agent;
  bindScopeParent(agent, presetScope);
  return {
    agent,
    childSession,
    dispose,
    section,
    restrict,
    retractSection,
    liftRestriction,
    startActivation,
    subagents: { startActivation } as unknown as OhStoryRoleSubagents
  };
}

/** The Agent preset scope every harness Agent is bound under, as DSH's preset registry binds them. */
const presetScope: ScopeKey = {};

/**
 * Tool lookup shaped like DSH Web (#167): the global view holds only plugin tools, while
 * the fs, search, and shell tools are registered inside the Agent preset's scope, so they
 * resolve for the preset and every Agent under it. A POSIX preset registers bash; a
 * Windows one registers pwsh. `agentOwn` tools exist only in each Agent's own scope.
 */
function presetScopedTools(shell: "bash" | "pwsh" = "bash", agentOwn: readonly string[] = []) {
  const globalTools = new Set<string>([OH_STORY_REFERENCE_TOOL_NAME, OH_STORY_ROLE_TOOL_NAME]);
  const presetTools = new Set<string>(["read", "glob", "grep", "write", "edit", "apply_patch", shell, "web_search", "web_fetch"]
    .filter((name) => !agentOwn.includes(name)));
  return (name: string, scope?: ScopeKey): unknown =>
    globalTools.has(name)
    || (scope !== undefined && presetTools.has(name))
    || (scope !== undefined && scope !== presetScope && agentOwn.includes(name)) ? {} : undefined;
}

const roleRoot = resolve(import.meta.dirname, "../../knowledge/oh-story/roles");

/** Upstream Claude Code tool names in Role frontmatter, and the DSH tool each maps to. */
const UPSTREAM_TOOLS: Readonly<Record<string, string>> = {
  Read: "read",
  Glob: "glob",
  Grep: "grep",
  Write: "write",
  Edit: "edit",
  Bash: "bash"
};

/**
 * Tools the plugin grants beyond a Role's upstream `tools:` list:
 * - oh_story_bundled_reference for every Role whose body cites
 *   story-setup/references/agent-references, which upstream reads with Read
 *   from the deployed skill directory and DSH serves as pinned plugin resources;
 * - web_search and web_fetch for story-researcher, whose body falls back to
 *   WebSearch/webReader when CDP is unavailable;
 * - pwsh beside bash, because DSH presets register pwsh instead of bash on Windows.
 */
function pluginExtras(role: string, body: string, tools: readonly string[]): readonly string[] {
  return [
    ...body.includes("agent-references") ? [OH_STORY_REFERENCE_TOOL_NAME] : [],
    ...role === "story-researcher" ? ["web_search", "web_fetch"] : [],
    ...tools.includes("bash") ? ["pwsh"] : []
  ];
}

function frontmatterList(frontmatter: string, key: string): readonly string[] {
  const line = frontmatter.split(/\r?\n/u).find((value) => value.startsWith(`${key}:`));
  if (line === undefined) return [];
  const list = /^[^:]+:\s*\[([^\]]*)\]\s*$/u.exec(line)?.[1];
  if (list === undefined) throw new Error(`Unsupported ${key} frontmatter: ${line}`);
  return list.split(",").map((value) => value.trim()).filter((value) => value !== "");
}

function dshTools(role: string, upstream: readonly string[]): readonly string[] {
  return upstream.map((tool) => {
    const mapped = UPSTREAM_TOOLS[tool];
    if (mapped === undefined) throw new Error(`${role} uses upstream tool ${tool}, which has no DSH mapping yet.`);
    return mapped;
  });
}

describe("native Oh Story Role tool", () => {
  it("exposes all seven upstream personas through one DSH tool schema", async () => {
    const tool = await createOhStoryRoleTool();
    expect(tool.name).toBe(OH_STORY_ROLE_TOOL_NAME);
    expect(tool.parameters).toMatchObject({
      properties: { role: { enum: expect.arrayContaining(["chapter-extractor", "story-researcher"]) } }
    });
    expect(roleToolFilter("story-explorer")).toEqual({ allow: [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep"] });
    expect(roleToolFilter("narrative-writer")).toEqual({
      allow: [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep", "write", "edit", "bash", "pwsh"]
    });
    expect(roleToolFilter("story-researcher")).toEqual({
      allow: ["read", "glob", "grep", "bash", "pwsh", "write", "web_search", "web_fetch"]
    });
  });

  it("mirrors every bundled Role's upstream tools: and disallowedTools: frontmatter", async () => {
    const files = (await readdir(roleRoot)).filter((name) => name.endsWith(".md")).sort();
    expect(files).toEqual(OH_STORY_ROLE_NAMES.map((role) => `${role}.md`));
    for (const role of OH_STORY_ROLE_NAMES) {
      const source = await readFile(resolve(roleRoot, `${role}.md`), "utf8");
      const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/u.exec(source);
      expect(match?.[1], role).toBeDefined();
      const frontmatter = match![1]!;
      const tools = dshTools(role, frontmatterList(frontmatter, "tools"));
      const disallowed = dshTools(role, frontmatterList(frontmatter, "disallowedTools"));
      expect(tools.length, role).toBeGreaterThan(0);
      const allow = roleToolFilter(role).allow;
      expect(new Set(allow).size, role).toBe(allow.length);
      expect([...allow].sort(), role).toEqual([...tools, ...pluginExtras(role, source.slice(match![0].length), tools)].sort());
      for (const tool of disallowed) expect(allow, `${role} must not get ${tool}`).not.toContain(tool);
    }
  });

  it("lets chapter-extractor write its batch file but never run shell commands", () => {
    // Oh Story 0.8.0: tools [Read, Glob, Grep, Write, Edit], disallowedTools [Bash].
    expect(roleToolFilter("chapter-extractor")).toEqual({ allow: ["read", "glob", "grep", "write", "edit"] });
    expect(roleToolFilter("chapter-extractor").allow).not.toContain("bash");
    expect(roleToolFilter("chapter-extractor").allow).not.toContain("pwsh");
  });

  it("labels each child with its Role and records it on the child Session", async () => {
    const harness = createRoleHarness({ output: [{ type: "text", text: "BATCH_WRITTEN" }] });
    const callId = "call-extractor" as ToolRunContext["callId"];
    const tool = await createOhStoryRoleTool(harness.subagents);
    const execute = tool.execute as (args: { readonly role: "chapter-extractor"; readonly prompt: string }, exec: ToolRunContext) => Promise<unknown>;
    expect(ohStoryRoleOfSession(harness.childSession)).toBeUndefined();
    await execute({ role: "chapter-extractor", prompt: "批次 RAW-4-6" }, {
      agent: harness.agent,
      signal: new AbortController().signal,
      callId,
      rootCallId: callId,
      name: OH_STORY_ROLE_TOOL_NAME,
      arguments: {},
      token: Symbol("tool") as ToolRunContext["token"],
      deferContext: vi.fn(),
      concludeTurn: vi.fn()
    });
    expect(harness.startActivation).toHaveBeenCalledWith(expect.objectContaining({
      provider: "spawn",
      label: ohStoryRoleLabel("chapter-extractor")
    }));
    expect(harness.restrict).toHaveBeenCalledWith({ allow: ["read", "glob", "grep", "write", "edit", "apply_patch"] });
    expect(ohStoryRoleOfSession(harness.childSession)).toBe("chapter-extractor");
  });

  it("runs the selected exact persona with least-privilege tools and disposes it", async () => {
    const harness = createRoleHarness({ output: [{ type: "text", text: "研究结果" }] });
    const signal = new AbortController().signal;
    const callId = "call-1" as ToolRunContext["callId"];
    const tool = await createOhStoryRoleTool(harness.subagents);
    const execute = tool.execute as (args: { readonly role: "narrative-writer"; readonly prompt: string }, exec: ToolRunContext) => Promise<unknown>;
    const result = await execute({ role: "narrative-writer", prompt: "根据给定材料起草一段正文" }, {
      agent: harness.agent,
      signal,
      callId,
      rootCallId: callId,
      name: OH_STORY_ROLE_TOOL_NAME,
      arguments: {},
      token: Symbol("tool") as ToolRunContext["token"],
      deferContext: vi.fn(),
      concludeTurn: vi.fn()
    });
    expect(harness.startActivation).toHaveBeenCalledWith(expect.objectContaining({
      provider: "spawn",
      label: "oh-story:narrative-writer",
      parent: harness.agent,
      maxDepth: 1,
      signal
    }));
    expect(harness.section).toHaveBeenCalledWith(expect.objectContaining({
      name: "deployment:persona-prefix",
      text: expect.stringContaining("OH_STORY_DSH_ROLE:narrative-writer"),
      interpolate: false
    }));
    expect(harness.restrict).toHaveBeenCalledWith({
      allow: [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep", "write", "edit", "bash", "apply_patch"]
    });
    expect(result).toMatchObject({ role: "narrative-writer", runId: expect.any(String) });
    expect(harness.dispose).toHaveBeenCalledOnce();
  });

  it("removes unavailable bundled-reference access instead of promising unreadable Role references", async () => {
    const harness = createRoleHarness({
      output: [{ type: "text", text: "降级结果" }],
      availableTools: (name, scope) => name === OH_STORY_REFERENCE_TOOL_NAME ? undefined : presetScopedTools()(name, scope)
    });
    const callId = "call-no-reference" as ToolRunContext["callId"];
    const tool = await createOhStoryRoleTool(harness.subagents);
    const execute = tool.execute as (args: { readonly role: "narrative-writer"; readonly prompt: string }, exec: ToolRunContext) => Promise<unknown>;
    await execute({ role: "narrative-writer", prompt: "不读取不可达资源" }, {
      agent: harness.agent,
      signal: new AbortController().signal,
      callId,
      rootCallId: callId,
      name: OH_STORY_ROLE_TOOL_NAME,
      arguments: {},
      token: Symbol("tool") as ToolRunContext["token"],
      deferContext: vi.fn(),
      concludeTurn: vi.fn()
    });
    expect(harness.restrict).toHaveBeenCalledWith({
      allow: ["read", "glob", "grep", "write", "edit", "bash", "apply_patch"]
    });
    expect(harness.dispose).toHaveBeenCalledOnce();
  });

  it("reads only pinned references and rejects path escape or scoped shadowing", async () => {
    const storySetupRoot = resolve(import.meta.dirname, "../../knowledge/oh-story/skills/story-setup");
    const definition = await createOhStoryReferenceTool(storySetupRoot);
    const reference = "story-setup/references/agent-references/flow-drafting.md";
    const result = await definition.execute({ reference }, {} as ToolRunContext) as { readonly reference: string; readonly content: string };
    expect(result.reference).toBe(reference);
    expect(result.content).toBe(await readFile(resolve(storySetupRoot, "references/agent-references/flow-drafting.md"), "utf8"));
    await expect(definition.execute({ reference: "story-setup/references/agent-references/../../SKILL.md" }, {} as ToolRunContext))
      .rejects.toThrow(/must be one of/u);
    // DSH reports ToolArgsError as a correctable INVALID_ARGS failure instead of a tool crash.
    await expect(definition.execute({ reference: "story-setup/references/agent-references/missing.md" }, {} as ToolRunContext))
      .rejects.toBeInstanceOf(ToolArgsError);
    const aborted = new AbortController();
    aborted.abort();
    await expect(definition.execute({ reference }, { signal: aborted.signal } as ToolRunContext))
      .rejects.toMatchObject({ name: "AbortError" });

    const shadow = { ...definition };
    const guard = bundledReferenceGuard(definition, { getRegistration: vi.fn(() => shadow) } as unknown as ToolRuntime);
    expect(guard({ name: OH_STORY_REFERENCE_TOOL_NAME, agent: {} } as ToolExecution)).toEqual({
      reason: expect.stringMatching(/shadowed/u),
      info: { name: "OhStoryPolicy", code: "OH_STORY_REFERENCE_SHADOWED" }
    });
    const pinnedGuard = bundledReferenceGuard(definition, { getRegistration: vi.fn(() => definition) } as unknown as ToolRuntime);
    expect(pinnedGuard({ name: OH_STORY_REFERENCE_TOOL_NAME, agent: {} } as ToolExecution)).toBeUndefined();
  });

  it("fails closed and still disposes an incomplete role run", async () => {
    const harness = createRoleHarness({
      output: [],
      stopReason: "max-tokens",
      diagnostic: "truncated"
    });
    const callId = "call-2" as ToolRunContext["callId"];
    const tool = await createOhStoryRoleTool(harness.subagents);
    const execute = tool.execute as (args: { readonly role: "story-explorer"; readonly prompt: string }, exec: ToolRunContext) => Promise<unknown>;
    await expect(execute({ role: "story-explorer", prompt: "查询伏笔" }, {
      agent: harness.agent,
      signal: new AbortController().signal,
      callId,
      rootCallId: callId,
      name: OH_STORY_ROLE_TOOL_NAME,
      arguments: {},
      token: Symbol("tool") as ToolRunContext["token"],
      deferContext: vi.fn(),
      concludeTurn: vi.fn()
    })).rejects.toThrow(/max-tokens.*truncated/u);
    expect(harness.restrict).toHaveBeenCalledWith({ allow: [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep"] });
    expect(harness.dispose).toHaveBeenCalledOnce();
  });

  it("grants the Windows preset's pwsh where bash is absent", async () => {
    const harness = createRoleHarness({ availableTools: presetScopedTools("pwsh") });
    const callId = "call-windows" as ToolRunContext["callId"];
    const tool = await createOhStoryRoleTool(harness.subagents);
    const execute = tool.execute as (args: { readonly role: "narrative-writer"; readonly prompt: string }, exec: ToolRunContext) => Promise<unknown>;
    await execute({ role: "narrative-writer", prompt: "在 Windows 上起草正文" }, {
      agent: harness.agent,
      signal: new AbortController().signal,
      callId,
      rootCallId: callId,
      name: OH_STORY_ROLE_TOOL_NAME,
      arguments: {},
      token: Symbol("tool") as ToolRunContext["token"],
      deferContext: vi.fn(),
      concludeTurn: vi.fn()
    });
    expect(harness.restrict).toHaveBeenCalledWith({
      allow: [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep", "write", "edit", "pwsh", "apply_patch"]
    });
  });

  it("leaves an Agent's own-scope tools out of the allow list, which DSH would reject", async () => {
    const harness = createRoleHarness({ availableTools: presetScopedTools("bash", ["grep"]) });
    const callId = "call-own-scope" as ToolRunContext["callId"];
    const tool = await createOhStoryRoleTool(harness.subagents);
    const execute = tool.execute as (args: { readonly role: "story-explorer"; readonly prompt: string }, exec: ToolRunContext) => Promise<unknown>;
    await execute({ role: "story-explorer", prompt: "查询伏笔" }, {
      agent: harness.agent,
      signal: new AbortController().signal,
      callId,
      rootCallId: callId,
      name: OH_STORY_ROLE_TOOL_NAME,
      arguments: {},
      token: Symbol("tool") as ToolRunContext["token"],
      deferContext: vi.fn(),
      concludeTurn: vi.fn()
    });
    expect(harness.restrict).toHaveBeenCalledWith({ allow: [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob"] });
  });

  it("keeps each Role's wiring disposer plugin-side and releases it when the plugin unloads", async () => {
    const harness = createRoleHarness();
    const roleAgents = new RoleAgents();
    const tool = await createOhStoryRoleTool(harness.subagents, undefined, { roleAgents });
    const execute = tool.execute as (args: { readonly role: "story-architect"; readonly prompt: string }, exec: ToolRunContext) => Promise<unknown>;
    const callId = "call-unload" as ToolRunContext["callId"];
    await execute({ role: "story-architect", prompt: "检查故事架构" }, {
      agent: harness.agent, signal: new AbortController().signal, callId, rootCallId: callId, name: OH_STORY_ROLE_TOOL_NAME,
      arguments: {}, token: Symbol("tool") as ToolRunContext["token"], deferContext: vi.fn(), concludeTurn: vi.fn()
    });
    expect(harness.section).toHaveBeenCalledOnce();
    expect(harness.retractSection).not.toHaveBeenCalled();
    await roleAgents.dispose();
    expect(harness.retractSection).toHaveBeenCalledOnce();
    expect(harness.liftRestriction).toHaveBeenCalledOnce();
    // A second unload has nothing left to release.
    await roleAgents.dispose();
    expect(harness.retractSection).toHaveBeenCalledOnce();
  });

  it("logs once per Role when the host does not offer a listed tool, but not for the bash/pwsh alternative", async () => {
    const warn = vi.fn();
    const harness = createRoleHarness({ availableTools: (name, scope) => name === "grep" ? undefined : presetScopedTools()(name, scope) });
    const tool = await createOhStoryRoleTool(harness.subagents, undefined, { logger: { warn } });
    const execute = tool.execute as (args: { readonly role: "narrative-writer"; readonly prompt: string }, exec: ToolRunContext) => Promise<unknown>;
    for (const id of ["call-a", "call-b"]) {
      const callId = id as ToolRunContext["callId"];
      await execute({ role: "narrative-writer", prompt: "起草" }, {
        agent: harness.agent, signal: new AbortController().signal, callId, rootCallId: callId, name: OH_STORY_ROLE_TOOL_NAME,
        arguments: {}, token: Symbol("tool") as ToolRunContext["token"], deferContext: vi.fn(), concludeTurn: vi.fn()
      });
    }
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.any(String), "narrative-writer", "grep");
  });

  it("rejects a Role that is not bundled as invalid tool arguments", async () => {
    const harness = createRoleHarness();
    const tool = await createOhStoryRoleTool(harness.subagents, new Map());
    const callId = "call-missing-role" as ToolRunContext["callId"];
    await expect(tool.execute({ role: "story-explorer", prompt: "x" }, {
      agent: harness.agent, signal: new AbortController().signal, callId, rootCallId: callId, name: OH_STORY_ROLE_TOOL_NAME,
      arguments: {}, token: Symbol("tool") as ToolRunContext["token"], deferContext: vi.fn(), concludeTurn: vi.fn()
    })).rejects.toBeInstanceOf(ToolArgsError);
    expect(harness.startActivation).not.toHaveBeenCalled();
  });

  it("refuses to start a project-reading Role when the preset gives no read tool", async () => {
    const harness = createRoleHarness({
      availableTools: (name) => name === OH_STORY_REFERENCE_TOOL_NAME ? {} : undefined
    });
    const callId = "call-no-read" as ToolRunContext["callId"];
    const tool = await createOhStoryRoleTool(harness.subagents);
    const execute = tool.execute as (args: { readonly role: "consistency-checker"; readonly prompt: string }, exec: ToolRunContext) => Promise<unknown>;
    await expect(execute({ role: "consistency-checker", prompt: "检查第 1 章" }, {
      agent: harness.agent,
      signal: new AbortController().signal,
      callId,
      rootCallId: callId,
      name: OH_STORY_ROLE_TOOL_NAME,
      arguments: {},
      token: Symbol("tool") as ToolRunContext["token"],
      deferContext: vi.fn(),
      concludeTurn: vi.fn()
    })).rejects.toThrow(/consistency-checker needs DSH's read tool/u);
    expect(harness.startActivation).not.toHaveBeenCalled();
  });
});
