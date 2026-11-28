import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { Session, SessionId } from "@deepseek-ai/dsh-session";
import type { ToolExecution, ToolRunContext, ToolRuntime } from "@deepseek-ai/dsh-tools";
import { describe, expect, it, vi } from "vitest";
import { ohStoryRoleLabel, ohStoryRoleOfSession } from "../src/role-identity.js";
import { OH_STORY_ROLE_NAMES } from "../src/role-provider.js";
import { createOhStoryRoleTool, OH_STORY_ROLE_TOOL_NAME, roleToolFilter, type OhStoryRoleSubagents } from "../src/role-tool.js";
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
    readonly availableTools?: (name: string) => unknown;
  } = {}
) {
  const dispose = vi.fn(async () => {});
  const section = vi.fn();
  const restrict = vi.fn();
  const childSession = { header: { cwd: "/books/demo" } } as unknown as Session;
  const listeners: Array<(payload: { readonly agent: Agent }) => void> = [];
  const getTool = vi.fn(options.availableTools ?? (() => ({})));
  const startActivation = vi.fn(async (spec: { readonly childId: SessionId }) => {
    const childAgent = {
      id: spec.childId,
      session: childSession,
      ctx: {
        get: (key: string) => key === "systemPrompt"
          ? { section, getSectionOrder: () => 10 }
          : key === "tools"
            ? { restrict, get: getTool }
            : undefined
      }
    } as unknown as Agent;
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
      tools: { get: getTool },
      on: (_event: string, listener: (payload: { readonly agent: Agent }) => void) => {
        listeners.push(listener);
        return () => {
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
        };
      }
    }
  } as unknown as Agent;
  return {
    agent,
    childSession,
    dispose,
    section,
    restrict,
    startActivation,
    subagents: { startActivation } as unknown as OhStoryRoleSubagents
  };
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
 *   WebSearch/webReader when CDP is unavailable.
 */
function pluginExtras(role: string, body: string): readonly string[] {
  return [
    ...body.includes("agent-references") ? [OH_STORY_REFERENCE_TOOL_NAME] : [],
    ...role === "story-researcher" ? ["web_search", "web_fetch"] : []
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
      allow: [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep", "write", "edit", "bash"]
    });
    expect(roleToolFilter("story-researcher")).toEqual({
      allow: ["read", "glob", "grep", "bash", "write", "web_search", "web_fetch"]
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
      expect([...allow].sort(), role).toEqual([...tools, ...pluginExtras(role, source.slice(match![0].length))].sort());
      for (const tool of disallowed) expect(allow, `${role} must not get ${tool}`).not.toContain(tool);
    }
  });

  it("lets chapter-extractor write its batch file but never run shell commands", () => {
    // Oh Story 0.8.0: tools [Read, Glob, Grep, Write, Edit], disallowedTools [Bash].
    expect(roleToolFilter("chapter-extractor")).toEqual({ allow: ["read", "glob", "grep", "write", "edit"] });
    expect(roleToolFilter("chapter-extractor").allow).not.toContain("bash");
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
      text: expect.stringContaining("OH_STORY_DSH_ROLE:narrative-writer")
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
      availableTools: (name) => name === OH_STORY_REFERENCE_TOOL_NAME ? undefined : {}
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

    const shadow = { ...definition };
    const guard = bundledReferenceGuard(definition, { get: vi.fn(() => shadow) } as unknown as ToolRuntime);
    expect(guard({ name: OH_STORY_REFERENCE_TOOL_NAME, agent: {} } as ToolExecution)).toMatch(/shadowed/u);
    const pinnedGuard = bundledReferenceGuard(definition, { get: vi.fn(() => definition) } as unknown as ToolRuntime);
    expect(pinnedGuard({ name: OH_STORY_REFERENCE_TOOL_NAME, agent: {} } as ToolExecution)).toBeUndefined();
  });

  it("fails closed and still disposes an incomplete role run", async () => {
    const harness = createRoleHarness({
      output: [],
      stopReason: "max-tokens",
      diagnostic: "truncated",
      availableTools: () => undefined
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
    expect(harness.restrict).toHaveBeenCalledWith({ allow: [] });
    expect(harness.dispose).toHaveBeenCalledOnce();
  });
});
