import { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { SessionEvent, SessionId } from "@deepseek-ai/dsh-session";
import type { SubagentActivationSpec, SubagentResult, SubagentRuntime } from "@deepseek-ai/dsh-subagent";
import type { ToolDefinition, ToolRunContext, ToolRuntime } from "@deepseek-ai/dsh-tools";
import { describe, expect, it, vi } from "vitest";
import { createOhStoryRoleTool, OH_STORY_ROLE_TOOL_NAME, registerOhStoryRoleTool } from "../src/role-tool.js";
import { agentEffect } from "./support/agent-effect.js";

type RoleStart = ReturnType<typeof vi.fn<(spec: SubagentActivationSpec) => Promise<unknown>>>;

interface RoleContextTopology {
  readonly root: Context;
  readonly agent: Agent;
  readonly guard: ReturnType<typeof vi.fn>;
  readonly registeredDefinition: () => ToolDefinition | undefined;
}

function completedRoleStart(root: Context, runId: string): RoleStart {
  return vi.fn(async (spec: SubagentActivationSpec) => {
    const child = managedChild(spec.childId!);
    await root.serial("agent/created", { agent: child.agent, source: "startup" });
    return {
      childId: runId as SessionId,
      result: Promise.resolve({
        output: [{ type: "text", text: "架构结果" }],
        stopReason: "completed" as const
      }),
      dispose: vi.fn(async () => {})
    };
  });
}

async function createRoleContextTopology(start?: RoleStart): Promise<RoleContextTopology> {
  const root = new Context();
  const guard = vi.fn(() => () => {});
  let definition: ToolDefinition | undefined;
  let agentContext: Context | undefined;

  await root.plugin({
    name: "tools-provider",
    apply(context) {
      context.provide("tools", {
        register(value: ToolDefinition) {
          definition = value;
          return () => { definition = undefined; };
        },
        getRegistration: vi.fn(() => ({})),
        guard
      } as unknown as ToolRuntime);
    }
  });
  if (start !== undefined) {
    await root.plugin({
      name: "subagents-provider",
      apply(context) {
        context.provide("subagents", {
          getProvider: vi.fn((name: string) => name === "spawn" ? { name } : undefined),
          startActivation: start
        } as unknown as SubagentRuntime);
      }
    });
  }
  await root.plugin({
    name: "agent-scope",
    inject: ["tools"],
    apply(context) {
      agentContext = context;
    }
  });
  if (agentContext === undefined) throw new Error("agent Context did not initialize");

  return {
    root,
    agent: { ctx: agentContext } as unknown as Agent,
    guard,
    registeredDefinition: () => definition
  };
}

/** A spawn child as DSH records it: a subagent-origin Session whose log holds its descriptor. */
function managedChild(id: SessionId, label = "oh-story:story-architect") {
  const section = vi.fn();
  const restrict = vi.fn();
  const systemPrompt = { section, getSectionOrder: vi.fn(() => 10) };
  const tools = { restrict, getRegistration: vi.fn(() => ({})) };
  const agent = {
    id,
    session: {
      id,
      header: { origin: "subagent", parentSession: "parent-session" },
      ownEvents: () => [{ type: "subagent/descriptor", data: { version: 3, mode: "one-shot", provider: "spawn", label } } as SessionEvent]
    },
    ctx: { effect: agentEffect().effect, get: (name: string) => name === "systemPrompt" ? systemPrompt : name === "tools" ? tools : undefined }
  } as unknown as Agent;
  return { agent, section, restrict };
}

function runContext(agent: Agent, id: string): ToolRunContext {
  const callId = id as ToolRunContext["callId"];
  return {
    agent,
    signal: new AbortController().signal,
    callId,
    rootCallId: callId,
    name: OH_STORY_ROLE_TOOL_NAME,
    arguments: {},
    token: Symbol("tool") as ToolRunContext["token"],
    deferContext: vi.fn(),
    concludeTurn: vi.fn()
  };
}

async function executeStoryArchitect(definition: ToolDefinition, agent: Agent, callId: string): Promise<unknown> {
  const execute = definition.execute as (
    args: { readonly role: "story-architect"; readonly prompt: string },
    exec: ToolRunContext
  ) => Promise<unknown>;
  return execute({ role: "story-architect", prompt: "检查故事架构" }, runContext(agent, callId));
}

describe("oh_story_role Cordis Context contract", () => {
  it("initializes a managed child once before execution and returns its result to the caller", async () => {
    let child: ReturnType<typeof managedChild> | undefined;
    const dispose = vi.fn(async () => {});
    const start = vi.fn(async (spec: SubagentActivationSpec) => {
      child = managedChild(spec.childId!);
      await topology.root.serial("agent/created", { agent: child.agent, source: "startup" });
      expect(child.section).toHaveBeenCalledOnce();
      expect(child.restrict).toHaveBeenCalledWith({ allow: ["oh_story_bundled_reference", "read", "glob", "grep", "write", "edit", "apply_patch"] });
      return { childId: spec.childId, result: Promise.resolve({ output: [{ type: "text", text: "受限角色结果" }], stopReason: "completed" }), dispose };
    });
    const topology = await createRoleContextTopology(start);
    try {
      await topology.root.plugin({ name: "oh-story-managed-test", inject: ["tools", "subagents"], apply: registerOhStoryRoleTool });
      const definition = topology.registeredDefinition()!;
      await expect(executeStoryArchitect(definition, topology.agent, "call-managed"))
        .resolves.toMatchObject({ role: "story-architect", runId: expect.any(String), content: [{ type: "text", text: "受限角色结果" }] });
      const spec = start.mock.calls[0]![0] as unknown as Record<string, unknown>;
      expect({ provider: spec.provider, label: spec.label, delivery: spec.delivery })
        .toEqual({ provider: "spawn", label: "oh-story:story-architect", delivery: "caller" });
      expect(spec.parent).toBe(topology.agent);
      expect(spec.prompt).toEqual([{ type: "text", text: "检查故事架构" }]);
      expect(spec.maxDepth).toBe(1);
      expect(child!.section).toHaveBeenCalledWith(expect.objectContaining({
        name: "deployment:persona-prefix", text: expect.stringContaining("OH_STORY_DSH_ROLE:story-architect")
      }));
      expect(dispose).toHaveBeenCalledOnce();
    } finally { await topology.root.fiber.dispose(); }
  });

  it("cancels an admitted managed child when its calling tool is canceled", async () => {
    let settle!: (value: SubagentResult) => void;
    const result = new Promise<SubagentResult>((accept) => { settle = accept; });
    const dispose = vi.fn(async () => { settle({ output: [], stopReason: "aborted" }); });
    const start = vi.fn(async (spec: SubagentActivationSpec) => {
      const child = managedChild(spec.childId!);
      await topology.root.serial("agent/created", { agent: child.agent, source: "startup" });
      return { childId: spec.childId, result, dispose };
    });
    const topology = await createRoleContextTopology(start);
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, "addEventListener");
    try {
      const definition = await createOhStoryRoleTool(topology.agent.ctx.get("subagents"));
      const execution = definition.execute({ role: "story-architect", prompt: "检查故事架构" }, {
        ...runContext(topology.agent, "call-cancel"), signal: controller.signal
      });
      const rejection = expect(execution).rejects.toThrow(/ended with aborted/u);
      await vi.waitFor(() => { expect(addListener).toHaveBeenCalledWith("abort", expect.any(Function), { once: true }); });
      controller.abort();
      await rejection;
      expect(dispose).toHaveBeenCalledOnce();
    } finally { await topology.root.fiber.dispose(); }
  });

  it("rejects a managed backend that never initializes the reserved Role child", async () => {
    const dispose = vi.fn(async () => {});
    const start = vi.fn(async (spec: SubagentActivationSpec) => ({
      childId: spec.childId, result: Promise.resolve({ output: [], stopReason: "completed" }), dispose
    }));
    const topology = await createRoleContextTopology(start);
    try {
      const definition = await createOhStoryRoleTool(topology.agent.ctx.get("subagents"));
      await expect(executeStoryArchitect(definition, topology.agent, "call-uninitialized"))
        .rejects.toThrow("DSH did not initialize the Oh Story Role child before publication.");
      expect(dispose).toHaveBeenCalledOnce();
    } finally { await topology.root.fiber.dispose(); }
  });

  it("restores the persona and tool restriction when DSH resumes a cataloged Role child", async () => {
    const topology = await createRoleContextTopology(vi.fn());
    try {
      await topology.root.plugin({ name: "oh-story-resume-test", inject: ["tools", "subagents"], apply: registerOhStoryRoleTool });
      const child = managedChild("resumed-role" as SessionId);
      const other = managedChild("unrelated-child" as SessionId, "ordinary task");
      await topology.root.serial("agent/created", { agent: child.agent, source: "resume" });
      await topology.root.serial("agent/created", { agent: other.agent, source: "resume" });
      expect(child.section).toHaveBeenCalledOnce();
      expect(child.restrict).toHaveBeenCalledWith({ allow: ["oh_story_bundled_reference", "read", "glob", "grep", "write", "edit", "apply_patch"] });
      expect(other.section).not.toHaveBeenCalled();
      expect(other.restrict).not.toHaveBeenCalled();
    } finally { await topology.root.fiber.dispose(); }
  });

  it("uses the plugin runtime when the Agent Fiber intentionally does not inject subagents", async () => {
    const runtime: { start?: RoleStart } = {};
    const topology = await createRoleContextTopology(vi.fn(async (spec: SubagentActivationSpec) => runtime.start!(spec)));
    runtime.start = completedRoleStart(topology.root, "role-run-plugin");
    try {
      expect(() => topology.agent.ctx.subagents).toThrow('cannot get property "subagents" without inject');
      await topology.root.plugin({
        name: "oh-story-test",
        inject: ["tools", "subagents"],
        apply: registerOhStoryRoleTool
      });
      const definition = topology.registeredDefinition();
      if (definition === undefined) throw new Error("role tool did not register");
      expect(topology.guard).toHaveBeenCalledOnce();

      await expect(executeStoryArchitect(definition, topology.agent, "call-plugin"))
        .resolves.toMatchObject({ role: "story-architect", runId: "role-run-plugin" });
      expect(runtime.start).toHaveBeenCalledOnce();
    } finally {
      await topology.root.fiber.dispose();
    }
  });

  it("resolves the runtime with Context.get when a standalone tool has no captured runtime", async () => {
    const runtime: { start?: RoleStart } = {};
    const topology = await createRoleContextTopology(vi.fn(async (spec: SubagentActivationSpec) => runtime.start!(spec)));
    runtime.start = completedRoleStart(topology.root, "role-run-fallback");
    try {
      const definition = await createOhStoryRoleTool();

      await expect(executeStoryArchitect(definition, topology.agent, "call-fallback"))
        .resolves.toMatchObject({ role: "story-architect", runId: "role-run-fallback" });
      expect(runtime.start).toHaveBeenCalledOnce();
    } finally {
      await topology.root.fiber.dispose();
    }
  });

  it("fails with the plugin contract error when no subagent runtime exists", async () => {
    const topology = await createRoleContextTopology();
    try {
      const definition = await createOhStoryRoleTool();

      await expect(executeStoryArchitect(definition, topology.agent, "call-missing"))
        .rejects.toThrow("oh_story_role requires the DSH subagent runtime.");
    } finally {
      await topology.root.fiber.dispose();
    }
  });

  it("aborts registration cleanly if the Cordis fiber disposes while loading bundled personas", async () => {
    const register = vi.fn(() => () => {});
    const guard = vi.fn(() => () => {});
    const on = vi.fn(() => () => {});
    const fiber = { uid: 1 as number | null };
    const disposedContext = {
      fiber,
      logger: () => ({ warn: vi.fn() }),
      effect: vi.fn(),
      tools: { register, guard, getRegistration: vi.fn(() => ({})) },
      subagents: {
        startActivation: vi.fn(),
        getProvider: vi.fn(() => ({ name: "spawn" }))
      },
      on
    } as unknown as Context;
    const pending = registerOhStoryRoleTool(disposedContext);
    // Simulate fiber disposal during async persona/reference loading.
    fiber.uid = null;
    await pending;
    expect(register).not.toHaveBeenCalled();
    expect(guard).not.toHaveBeenCalled();
    expect(on).not.toHaveBeenCalled();
    expect(disposedContext.effect).not.toHaveBeenCalled();
  });

  it("excludes scope-local-only tools from tools.restrict allow lists so DSH never throws", async () => {
    let childRestrict: ReturnType<typeof vi.fn> | undefined;
    const start = vi.fn(async (spec: SubagentActivationSpec) => {
      const restrict = vi.fn();
      childRestrict = restrict;
      // Simulate `write` registered only on the child's local scope (absent from global `tools.getRegistration("write")`).
      const tools = {
        restrict,
        getRegistration: vi.fn((name: string, scope?: Agent) => {
          if (name === "write" && scope === undefined) return undefined;
          return {};
        })
      };
      const agent = {
        id: spec.childId!,
        session: {
          header: { origin: "subagent", parentSession: "parent-session" },
          ownEvents: () => [{ type: "subagent/descriptor", data: { version: 3, mode: "one-shot", provider: "spawn", label: "oh-story:story-architect" } } as SessionEvent]
        },
        ctx: {
          effect: agentEffect().effect,
          get: (name: string) => name === "systemPrompt"
            ? { section: vi.fn(), getSectionOrder: vi.fn(() => 10) }
            : name === "tools"
              ? tools
              : undefined
        }
      } as unknown as Agent;
      await topology.root.serial("agent/created", { agent, source: "startup" });
      return {
        childId: spec.childId,
        result: Promise.resolve({ output: [{ type: "text", text: "ok" }], stopReason: "completed" as const }),
        dispose: vi.fn(async () => {})
      };
    });
    const topology = await createRoleContextTopology(start);
    try {
      await topology.root.plugin({ name: "oh-story-restrict-scope-test", inject: ["tools", "subagents"], apply: registerOhStoryRoleTool });
      const definition = topology.registeredDefinition()!;
      await executeStoryArchitect(definition, topology.agent, "call-scope-local");
      expect(childRestrict).toHaveBeenCalledWith({
        allow: ["oh_story_bundled_reference", "read", "glob", "grep", "edit", "apply_patch"]
      });
    } finally {
      await topology.root.fiber.dispose();
    }
  });
});
