import { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import { createScope, type ScopeKey } from "@deepseek-ai/dsh-scope";
import type { SessionEvent } from "@deepseek-ai/dsh-session";
import type { SubagentActivationSpec, SubagentResult, SubagentRuntime } from "@deepseek-ai/dsh-subagent";
import { PERSONA_PREFIX_SECTION, type SystemPrompt } from "@deepseek-ai/dsh-system-prompt";
import ToolsService, { defineTool, type ToolDefinition, type ToolExecution, type ToolRunContext } from "@deepseek-ai/dsh-tools";
import { AgentToolRegistry } from "@deepseek-ai/dsh-tools/pipeline";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OH_STORY_REFERENCE_TOOL_NAME } from "../src/reference-tool.js";
import { createOhStoryRoleTool, OH_STORY_ROLE_TOOL_NAME, registerOhStoryRoleTool } from "../src/role-tool.js";

function stubTool(name: string): ToolDefinition {
  return defineTool({
    name,
    description: name,
    parameters: {},
    output: { schema: { type: "object", additionalProperties: false, properties: {} }, render: () => [] },
    execute: () => Promise.resolve({})
  });
}

const FILE_TOOLS = ["read", "glob", "grep", "write", "edit", "apply_patch", "bash"];
const WEB_TOOLS = ["web_search", "web_fetch"];
const EVERY_TOOL = [...FILE_TOOLS, ...WEB_TOOLS, OH_STORY_REFERENCE_TOOL_NAME, OH_STORY_ROLE_TOOL_NAME];

type Start = (spec: SubagentActivationSpec) => Promise<unknown>;

/**
 * DSH's real tool service composed as DSH Web composes it: file and shell tools registered in the
 * Agent preset's scope, web tools included there from an `AgentToolRegistry`, and every Agent bound
 * under the preset. The prompt, subagent and Agent services are stand-ins.
 */
class Host {
  readonly root = new Context();
  readonly web = new AgentToolRegistry();
  readonly startActivation = vi.fn<Start>();
  readonly agents: Agent[] = [];
  readonly cancel = vi.fn<(id: string) => void>();
  rootOf = (agent: Agent): Agent => agent;
  maxDepth = 1;
  subagentRoute: { readonly provider: string; readonly model: string } | undefined;
  parent!: Agent;
  private readonly sections: { readonly name: string; readonly text: string }[] = [];
  private readonly preset: ScopeKey = {};
  private presetContext!: Context;

  static async start(options: { readonly subagents?: boolean; readonly presetTools?: readonly string[]; readonly persistent?: boolean } = {}): Promise<Host> {
    const host = new Host();
    hosts.push(host);
    await host.root.plugin({
      name: "host-services",
      apply(context: Context) {
        context.provide("systemPrompt", {
          tools: () => () => {},
          getSectionOrder: () => 10,
          section: (section: { readonly name: string; readonly text: string }) => {
            host.sections.push(section);
            return () => { host.sections.splice(host.sections.indexOf(section), 1); };
          }
        } as unknown as SystemPrompt);
        context.provide("agents", { list: () => host.agents } as unknown as Context["agents"]);
        if (options.persistent === true) context.provide("sessionPersistence" as never, {} as never);
        context.provide("subagentModelSelection" as never, { defaultRoute: () => host.subagentRoute } as never);
        if (options.subagents !== false) context.provide("subagents", {
          getProvider: (name: string) => name === "spawn" ? { name } : undefined,
          resolveMaxDepth: () => host.maxDepth,
          rootOf: (agent: Agent) => host.rootOf(agent),
          startActivation: host.startActivation
        } as unknown as SubagentRuntime);
      }
    });
    await host.root.plugin(ToolsService);
    await host.root.plugin({
      name: "preset",
      inject: ["tools"],
      apply(context: Context) {
        host.presetContext = createScope(context, host.preset).ctx;
        for (const name of options.presetTools ?? FILE_TOOLS) host.presetContext.tools.register(stubTool(name));
        for (const name of WEB_TOOLS) host.web.register(stubTool(name));
        host.presetContext.tools.include(host.web);
      }
    });
    host.parent = host.agent("parent", undefined);
    return host;
  }

  /** An Agent under the preset. A label makes it a spawn child, whose log holds DSH's descriptor. */
  agent(id: string, label: string | undefined): Agent {
    const agent = {
      id,
      cancel: () => { this.cancel(id); },
      session: {
        id,
        header: label === undefined ? {} : { origin: "subagent", parentSession: "parent" },
        inheritedEventCount: 0,
        readEvents: () => Promise.resolve([{ type: "subagent/descriptor", data: { version: 3, mode: "one-shot", provider: "spawn", label } } as SessionEvent])
      }
    } as unknown as { ctx: Context };
    agent.ctx = createScope(this.presetContext, agent, { parent: this.preset }).ctx;
    this.agents.push(agent as unknown as Agent);
    return agent as unknown as Agent;
  }

  async created(agent: Agent): Promise<Agent> {
    await this.root.serial("agent/created", { agent, source: "startup" });
    return agent;
  }

  loadPlugin() {
    return this.root.plugin({ name: "oh-story-test", inject: ["tools", "subagents"], apply: registerOhStoryRoleTool });
  }

  /** Every tool this Agent can reach, directly or in an Agent Mode program. */
  offered(agent: Agent): string[] {
    return EVERY_TOOL.filter((name) => this.root.tools.getRegistration(name, agent) !== undefined);
  }

  /** Whether DSH's guards let this Agent write to `path`. */
  mayWrite(agent: Agent, path: string): boolean {
    return this.root.tools.checkGuards({ agent, name: "write", arguments: { file_path: path } } as unknown as ToolExecution) === undefined;
  }

  personas(): string[] {
    return this.sections.filter((section) => section.name === PERSONA_PREFIX_SECTION).map((section) => /OH_STORY_DSH_ROLE:([\w-]+)/u.exec(section.text)?.[1] ?? "");
  }

  get tool(): ToolDefinition {
    return this.root.tools.getRegistration(OH_STORY_ROLE_TOOL_NAME)!;
  }

  /** Answer startActivation as DSH does: create the child, then run it to this result. */
  answer(result: Promise<SubagentResult>, dispose = vi.fn(async () => {})): typeof dispose {
    this.startActivation.mockImplementation(async (spec) => {
      await this.created(this.agent(spec.childId!, spec.label));
      return { childId: spec.childId, name: "agent-1", result, dispose };
    });
    return dispose;
  }
}

const hosts: Host[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.root.fiber.dispose()));
});

const completed = (text: string): Promise<SubagentResult> => Promise.resolve({ output: [{ type: "text", text }], stopReason: "completed" });

function run(definition: ToolDefinition, agent: Agent | undefined, role = "story-architect", signal = new AbortController().signal): Promise<unknown> {
  const callId = "call" as ToolRunContext["callId"];
  return definition.execute({ role, prompt: "检查故事架构" }, {
    agent, signal, callId, rootCallId: callId, name: OH_STORY_ROLE_TOOL_NAME, arguments: {},
    token: Symbol("tool") as ToolRunContext["token"], deferContext: vi.fn(), concludeTurn: vi.fn()
  } as ToolRunContext);
}

describe("oh_story_role Cordis Context contract", () => {
  it("initializes a managed child once before execution and returns its result to the caller", async () => {
    const host = await Host.start();
    await host.loadPlugin();
    const dispose = host.answer(completed("受限角色结果"));
    await expect(run(host.tool, host.parent)).resolves.toMatchObject({
      kind: "finished", role: "story-architect", runId: expect.any(String), content: [{ type: "text", text: "受限角色结果" }]
    });
    const spec = host.startActivation.mock.calls[0]![0];
    expect(spec).toMatchObject({ provider: "spawn", label: "oh-story:story-architect", delivery: "caller", maxDepth: 1, prompt: [{ type: "text", text: "检查故事架构" }] });
    expect(spec.parent).toBe(host.parent);
    expect(spec).not.toHaveProperty("agentOptions");
    expect(host.personas()).toEqual(["story-architect"]);
    expect(host.offered(host.agents.at(-1)!)).toEqual(["read", "glob", "grep", "write", "edit", "apply_patch", OH_STORY_REFERENCE_TOOL_NAME]);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("waits for the Role where DSH could not deliver its result later", async () => {
    const unsaved = await Host.start();
    await unsaved.loadPlugin();
    unsaved.answer(completed("ok"));
    await expect(run(unsaved.tool, unsaved.parent)).resolves.toMatchObject({ kind: "finished" });
    const host = await Host.start({ persistent: true });
    await host.loadPlugin();
    host.answer(completed("ok"));
    await expect(run(host.tool, host.parent)).resolves.toEqual({ kind: "started", role: "story-architect", runId: expect.any(String), name: "agent-1" });
    // A subagent can finish before its own Role does.
    const child = host.agent("child", "ordinary task");
    host.rootOf = () => host.parent;
    await expect(run(host.tool, child)).resolves.toMatchObject({ kind: "finished" });
    host.rootOf = () => { throw new Error("no active activation"); };
    await expect(run(host.tool, child)).resolves.toMatchObject({ kind: "finished" });
    expect(host.startActivation.mock.calls.map(([spec]) => spec.delivery)).toEqual(["parent", "caller", "caller"]);
  });

  it("stops a background Role whose call was canceled while it was starting", async () => {
    const host = await Host.start({ persistent: true });
    await host.loadPlugin();
    const controller = new AbortController();
    const dispose = host.answer(new Promise(() => {}));
    const start = host.startActivation.getMockImplementation()!;
    host.startActivation.mockImplementation(async (spec) => { const activation = await start(spec); controller.abort(); return activation; });
    await expect(run(host.tool, host.parent, "story-architect", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("gives the browser the Role's Session apart from the model's text", async () => {
    const { output } = await createOhStoryRoleTool();
    expect(output.presentationMeta!({}, { kind: "started", role: "story-architect", runId: "child", name: "agent-1" })).toEqual({ kind: "started", runId: "child", name: "agent-1" });
    expect(output.presentationMeta!({}, { kind: "finished", role: "story-architect", runId: "child", content: [] })).toEqual({ kind: "finished", runId: "child" });
  });

  it("offers the reference tool to Roles that cite it and to no other Agent", async () => {
    const host = await Host.start();
    await host.loadPlugin();
    const explorer = await host.created(host.agent("explorer", "oh-story:story-explorer"));
    const extractor = await host.created(host.agent("extractor", "oh-story:chapter-extractor"));
    expect(host.offered(explorer)).toContain(OH_STORY_REFERENCE_TOOL_NAME);
    expect(host.offered(extractor)).not.toContain(OH_STORY_REFERENCE_TOOL_NAME);
    expect(host.offered(host.parent)).toEqual([...FILE_TOOLS, OH_STORY_ROLE_TOOL_NAME]);
  });

  it("lets a researcher inherit web tools that DSH adds to it after the Role is set up", async () => {
    const host = await Host.start();
    await host.loadPlugin();
    const researcher = await host.created(host.agent("researcher", "oh-story:story-researcher"));
    const writer = await host.created(host.agent("writer", "oh-story:narrative-writer"));
    // dsh-tool-web shows its tools to an Agent once a provider is ready.
    host.web.set(researcher, WEB_TOOLS);
    host.web.set(writer, WEB_TOOLS);
    expect(host.offered(researcher)).toEqual(["read", "glob", "grep", "write", "bash", ...WEB_TOOLS]);
    expect(host.offered(writer)).not.toContain("web_search");
  });

  it("follows the user's subagent depth and default model", async () => {
    const host = await Host.start();
    host.maxDepth = 0;
    host.subagentRoute = { provider: "deepseek", model: "cheap" };
    await host.loadPlugin();
    host.answer(completed("ok"));
    await run(host.tool, host.parent);
    // The chosen model runs at its own default effort, not at the parent's.
    expect(host.startActivation.mock.calls[0]![0]).toMatchObject({ maxDepth: 0, agentOptions: { provider: "deepseek", model: "cheap", reasoningEffort: undefined } });
  });

  it("reports a canceled call as canceled, not as a failed Role", async () => {
    const host = await Host.start();
    await host.loadPlugin();
    let settle!: (value: SubagentResult) => void;
    const dispose = host.answer(new Promise((accept) => { settle = accept; }), vi.fn(async () => { settle({ output: [], stopReason: "aborted" }); }));
    const controller = new AbortController();
    const addListener = vi.spyOn(controller.signal, "addEventListener");
    const rejection = expect(run(host.tool, host.parent, "story-architect", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => { expect(addListener).toHaveBeenCalledWith("abort", expect.any(Function), { once: true }); });
    controller.abort();
    await rejection;
    expect(dispose).toHaveBeenCalledOnce();
  });

  it.each([true, false])("rejects a managed backend that never initializes the reserved Role child (persistent: %s)", async (persistent) => {
    const host = await Host.start({ persistent });
    const dispose = vi.fn(async () => {});
    host.startActivation.mockImplementation(async (spec) => ({ childId: spec.childId, name: "agent-1", result: completed(""), dispose }));
    await expect(run(await createOhStoryRoleTool(), host.parent)).rejects.toMatchObject({
      message: "DSH did not initialize the Oh Story Role child before publication.", code: "OH_STORY_ROLE_START_FAILED"
    });
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("restores the persona and tool restriction when DSH resumes a cataloged Role child", async () => {
    const host = await Host.start();
    await host.loadPlugin();
    const child = await host.created(host.agent("resumed-role", "oh-story:story-explorer"));
    const other = await host.created(host.agent("unrelated-child", "ordinary task"));
    expect(host.personas()).toEqual(["story-explorer"]);
    expect(host.offered(child)).toEqual(["read", "glob", "grep", OH_STORY_REFERENCE_TOOL_NAME]);
    expect(host.offered(other)).toEqual([...FILE_TOOLS, OH_STORY_ROLE_TOOL_NAME]);
  });

  it("keeps running Roles restricted while the plugin reloads, and restores their persona and reference tool", async () => {
    const host = await Host.start();
    const plugin = await host.loadPlugin();
    const explorer = await host.created(host.agent("running-explorer", "oh-story:story-explorer"));
    const extractor = await host.created(host.agent("running-extractor", "oh-story:chapter-extractor"));
    await plugin.dispose();
    expect(host.personas()).toEqual([]);
    expect(host.offered(explorer)).toEqual(["read", "glob", "grep"]);
    expect(host.mayWrite(extractor, "拆文库/书/_analysis_cache/输入-RAW-0001-0003.md")).toBe(true);
    expect(host.mayWrite(extractor, "正文/第001章.md")).toBe(false);

    await host.loadPlugin();
    expect(host.personas().sort()).toEqual(["chapter-extractor", "story-explorer"]);
    expect(host.offered(explorer)).toEqual(["read", "glob", "grep", OH_STORY_REFERENCE_TOOL_NAME]);
    expect(host.offered(extractor)).toEqual(["read", "glob", "grep", "write", "edit", "apply_patch"]);
    expect(host.mayWrite(extractor, "正文/第001章.md")).toBe(false);
    expect(host.cancel).not.toHaveBeenCalled();
  });

  it("stops a running child whose Role it cannot restore after a reload", async () => {
    const host = await Host.start();
    const unreadable = host.agent("unreadable", "oh-story:story-explorer");
    unreadable.session.readEvents = () => Promise.reject(new Error("unreadable"));
    host.agent("unknown-role", "oh-story:retired-role");
    host.agent("running-role", "oh-story:story-explorer");
    host.agent("unrelated-child", "ordinary task");
    await host.loadPlugin();
    expect(host.cancel.mock.calls.flat().sort()).toEqual(["unknown-role", "unreadable"]);
    expect(host.personas()).toEqual(["story-explorer"]);
  });

  it("refuses to create or resume a child whose Role it cannot identify", async () => {
    const host = await Host.start();
    await host.loadPlugin();
    await expect(host.created(host.agent("unknown-role", "oh-story:retired-role"))).rejects.toMatchObject({ code: "OH_STORY_ROLE_START_FAILED" });
  });

  it("refuses a Role whose log is still being read when the plugin unloads", async () => {
    const host = await Host.start();
    const plugin = await host.loadPlugin();
    const child = host.agent("late-role", "oh-story:story-explorer");
    const events = await child.session.readEvents();
    let release!: () => void;
    child.session.readEvents = () => new Promise((accept) => { release = () => { accept(events); }; });
    const creating = expect(host.created(child)).rejects.toMatchObject({ code: "OH_STORY_ROLE_START_FAILED" });
    await vi.waitFor(() => { expect(release).toBeTypeOf("function"); });
    const unloading = plugin.dispose();
    release();
    await Promise.all([creating, unloading]);
    expect(host.personas()).toEqual([]);
  });

  it("uses the plugin runtime when the Agent Fiber intentionally does not inject subagents", async () => {
    const host = await Host.start();
    await host.loadPlugin();
    host.answer(completed("架构结果"));
    expect(() => host.parent.ctx.subagents).toThrow('cannot get property "subagents" without inject');
    await expect(run(host.tool, host.parent)).resolves.toMatchObject({ role: "story-architect" });
  });

  it("resolves the runtime with Context.get when a standalone tool has no captured runtime", async () => {
    const host = await Host.start();
    host.answer(completed("架构结果"));
    await expect(run(await createOhStoryRoleTool(), host.parent)).resolves.toMatchObject({ role: "story-architect" });
    expect(host.startActivation).toHaveBeenCalledOnce();
  });

  it("names the missing DSH context with DSH's own error code", async () => {
    const host = await Host.start({ subagents: false });
    const definition = await createOhStoryRoleTool();
    await expect(run(definition, host.parent)).rejects.toMatchObject({
      message: "oh_story_role requires the DSH subagent runtime.", code: "TOOL_CONTEXT_UNAVAILABLE"
    });
    await expect(run(definition, undefined)).rejects.toMatchObject({ code: "TOOL_CONTEXT_UNAVAILABLE" });
  });

  it("refuses to start a Role when the Agent preset gives no read tool", async () => {
    const host = await Host.start({ presetTools: ["bash"] });
    await expect(run(await createOhStoryRoleTool(), host.parent, "consistency-checker")).rejects.toMatchObject({
      message: expect.stringMatching(/consistency-checker needs DSH's read tool/u), code: "OH_STORY_ROLE_TOOLS_UNAVAILABLE"
    });
    expect(host.startActivation).not.toHaveBeenCalled();
  });

  // Cordis 4.3.0 (DSH 0.4.0) clears `uid`; Cordis 4.3.1 (DSH 0.4.1) reports `isLive`.
  it.each([
    [{ uid: 1 }, { uid: null }],
    [{ isLive: true }, { isLive: false }]
  ])("aborts registration cleanly if the Cordis fiber %o unloads while loading bundled personas", async (fiber, unloaded) => {
    const register = vi.fn(() => () => {});
    const on = vi.fn(() => () => {});
    const effect = vi.fn();
    const pending = registerOhStoryRoleTool({
      fiber,
      logger: () => ({ warn: vi.fn() }),
      effect,
      tools: { register },
      subagents: { getProvider: vi.fn(() => ({ name: "spawn" })) },
      on
    } as unknown as Context);
    Object.assign(fiber, unloaded);
    await pending;
    expect(register).not.toHaveBeenCalled();
    expect(on).not.toHaveBeenCalled();
    expect(effect).not.toHaveBeenCalled();
  });
});
