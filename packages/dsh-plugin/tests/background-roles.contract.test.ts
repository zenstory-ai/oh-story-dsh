import { randomUUID } from "node:crypto";
import type { Agent } from "@deepseek-ai/dsh-agent";
import { createUserMessage, type GenerateOptions } from "@deepseek-ai/dsh-llm";
import type { SessionId } from "@deepseek-ai/dsh-session";
import ToolsService, { defineTool, type ToolRunContext } from "@deepseek-ai/dsh-tools";
import { afterEach, describe, expect, it, vi } from "vitest";
import { backgroundWorkProjection } from "../src/background-work-projection.js";
import { registerLostWorkNotice } from "../src/lost-work.js";
import { OH_STORY_REFERENCE_TOOL_NAME } from "../src/reference-tool.js";
import { OH_STORY_ROLE_TOOL_NAME, registerOhStoryRoleTool } from "../src/role-tool.js";
import { delivered, DshHost, prompt, toolResults, type ModelTurn } from "./support/dsh-host.js";

const hosts: DshHost[] = [];
afterEach(async () => { await Promise.all(hosts.splice(0).map((host) => host.remove())); });

const plugin = { name: "oh-story-test", inject: ["tools", "subagents", "agents"], apply: registerOhStoryRoleTool };

/** What a Role's requests showed: the tools it was offered, by the task it was given. */
interface RoleRequest { readonly task: string; readonly tools: readonly string[]; readonly system: string }

/**
 * A host whose main Agent answers from `parent` and whose Roles wait for `release(task)`, then close
 * with "findings: <task>". A Role is recognized by its Session, not by its text.
 */
async function start(parent: (text: string) => ModelTurn = () => "ok", root?: string) {
  const requests: RoleRequest[] = [];
  const gates = new Map<string, () => void>();
  const main: { id?: SessionId } = {};
  const host = await DshHost.start({
    model: async (request: GenerateOptions) => {
      const last = JSON.stringify(request.messages.at(-1)!.content);
      if (request.sessionId === main.id) return parent(last);
      const all = JSON.stringify(request.messages);
      const task = /task-\w+/u.exec(all)?.[0] ?? "";
      requests.push({ task, tools: (request.tools ?? []).map((tool) => tool.name), system: all });
      if (last.includes("write-now")) {
        return ["正文/第001章.md", "拆文库/某书/_analysis_cache/输入-RAW-1-3.md"].map((file_path) => ({ tool: "write", args: { file_path, content: "x" } }));
      }
      if (all.includes("fails")) throw new Error("model is down");
      await new Promise<void>((accept) => {
        gates.set(task, accept);
        request.signal?.addEventListener("abort", () => { accept(); }, { once: true });
      });
      return `findings: ${task}`;
    },
    setup: registerLostWorkNotice,
    ...root === undefined ? {} : { root }
  });
  hosts.push(host);
  let loaded = await host.context.plugin(plugin);
  const { agent } = await host.open();
  main.id = agent.session.id;
  return {
    host, agent, requests, main,
    release: async (task: string) => {
      await vi.waitFor(() => { expect(gates.has(task)).toBe(true); });
      gates.get(task)!();
      gates.delete(task);
    },
    unload: () => loaded.dispose(),
    load: async () => { loaded = await host.context.plugin(plugin); }
  };
}

function call(host: DshHost, agent: Agent, role: string, task: string, signal = new AbortController().signal): Promise<{ readonly kind: string; readonly runId: SessionId; readonly name: string }> {
  const callId = "call" as ToolRunContext["callId"];
  return host.context.tools.getRegistration(OH_STORY_ROLE_TOOL_NAME)!.execute({ role, prompt: task }, {
    agent, signal, callId, rootCallId: callId, name: OH_STORY_ROLE_TOOL_NAME, arguments: {},
    token: Symbol("tool") as ToolRunContext["token"], deferContext: vi.fn(), concludeTurn: vi.fn()
  } as ToolRunContext) as never;
}

const lostNotices = async (agent: Agent) => (await delivered(agent)).filter((message) => message.kind === "oh-story-lost-work").map((message) => message.text);
const roles = async (agent: Agent) => (await agent.session.readEvents()).reduce(backgroundWorkProjection.apply, backgroundWorkProjection.init(agent.session.header)).work.roles;
const roleNotices = async (agent: Agent) => (await delivered(agent)).filter((message) => message.kind === "subagent-settled").map((message) => message.text);

describe("oh_story_role in the background", () => {
  it("starts Roles together, ends the turn, and gives the main Agent every result as it arrives", async () => {
    const seen: string[] = [];
    const { host, agent, requests, release } = await start((text) => {
      seen.push(text);
      return text.includes("review the chapter")
        ? ["consistency-checker", "story-architect", "narrative-writer"].map((role, index) => ({ tool: OH_STORY_ROLE_TOOL_NAME, args: { role, prompt: `task-${index}` } }))
        : "waiting";
    });
    await prompt(agent, "review the chapter");
    const results = await toolResults(agent);
    expect(results).toHaveLength(3);
    const names = results.map((text) => /as ([\w-]+)\. Its result is not in this reply/u.exec(text)?.[1]);
    expect(new Set(names).size).toBe(3);
    expect(agent.status).toBe("idle");
    // The Roles outlive the turn, each with its own persona and only its own tools.
    await vi.waitFor(() => { expect(requests).toHaveLength(3); });
    const checker = requests.find((request) => request.task === "task-0")!;
    expect([...checker.tools].sort()).toEqual(["glob", "grep", OH_STORY_REFERENCE_TOOL_NAME, "read"].sort());
    expect(checker.system).toContain("OH_STORY_DSH_ROLE:consistency-checker");

    for (const task of ["task-1", "task-0", "task-2"]) {
      const before = (await roleNotices(agent)).length;
      await release(task);
      await vi.waitFor(async () => { expect(await roleNotices(agent)).toHaveLength(before + 1); });
      await agent.whenIdle();
      expect(seen.at(-1)).toContain(`findings: ${task}`);
    }
    // The text the tool result promised is how DSH's message begins.
    for (const [index, name] of names.entries()) {
      expect((await roleNotices(agent)).filter((text) => text.startsWith(`Background subagent ${name!} `) && text.includes(`findings: task-${index}`))).toHaveLength(1);
    }
    expect(host.context.agents.list()).toEqual([agent]);
  }, 20_000);

  it("keeps a Role running when the call or the turn that started it is stopped", async () => {
    const { host, agent, release } = await start();
    const controller = new AbortController();
    const started = await call(host, agent, "story-architect", "task-long", controller.signal);
    expect(started).toEqual({ kind: "started", role: "story-architect", runId: expect.any(String), name: expect.any(String) });
    controller.abort();
    agent.cancel({ kind: "user" }, { keepInbox: true });
    await release("task-long");
    await vi.waitFor(async () => { expect(await roleNotices(agent)).toEqual([expect.stringContaining("findings: task-long")]); });
  }, 20_000);

  it("tells the main Agent when a Role fails or is stopped", async () => {
    const { host, agent, release } = await start();
    const failing = await call(host, agent, "story-explorer", "task-a fails");
    await vi.waitFor(async () => { expect(await roleNotices(agent)).toHaveLength(1); });
    const stopped = await call(host, agent, "story-explorer", "task-b");
    host.context.agents.get(stopped.runId)!.cancel({ kind: "user" });
    await vi.waitFor(async () => { expect(await roleNotices(agent)).toHaveLength(2); });
    const [first, second] = await roleNotices(agent);
    expect(first).toMatch(new RegExp(`^Background subagent ${failing.name} failed`, "u"));
    expect(second).toMatch(new RegExp(`^Background subagent ${stopped.name} was stopped`, "u"));
    const finished = await call(host, agent, "story-explorer", "task-c");
    await release("task-c");
    await vi.waitFor(async () => { expect(await roleNotices(agent)).toHaveLength(3); });
    // The tool cards read the same three endings.
    expect(await roles(agent)).toEqual({ [failing.runId]: "failed", [stopped.runId]: "stopped", [finished.runId]: "finished" });
  }, 20_000);

  it("starts nothing beyond DSH's subagent limit and says so", async () => {
    const { host, agent, requests } = await start();
    for (let index = 0; index < 8; index += 1) await call(host, agent, "story-explorer", `task-${index}`);
    await expect(call(host, agent, "story-explorer", "task-extra")).rejects.toMatchObject({
      code: "OH_STORY_ROLE_LIMIT", message: expect.stringMatching(/story-explorer was not started because the maximum number of subagents is already running/u)
    });
    await vi.waitFor(() => { expect(requests).toHaveLength(8); });
    expect(host.context.agents.list()).toHaveLength(9);
  }, 20_000);

  it("never offers a running Role another tool while the plugin reloads", async () => {
    const { host, agent, requests, release, unload, load } = await start();
    const { runId } = await call(host, agent, "story-explorer", "task-long");
    await vi.waitFor(() => { expect(requests).toHaveLength(1); });
    const child = host.context.agents.get(runId)!;
    await unload();
    // More input makes the Role send another request while the plugin is gone.
    child.steer(createUserMessage({ content: [{ type: "text", text: "go on" }], source: { kind: "user" } }));
    await release("task-long");
    await vi.waitFor(() => { expect(requests).toHaveLength(2); });
    expect([...requests[1]!.tools].sort()).toEqual(["glob", "grep", "read"]);
    await load();
    child.steer(createUserMessage({ content: [{ type: "text", text: "go on" }], source: { kind: "user" } }));
    await release("task-long");
    await vi.waitFor(() => { expect(requests).toHaveLength(3); });
    expect([...requests[2]!.tools].sort()).toEqual(["glob", "grep", OH_STORY_REFERENCE_TOOL_NAME, "read"].sort());
  }, 20_000);

  it("keeps a background chapter-extractor to its batch input file, also while the plugin is unloaded", async () => {
    const { host, agent, requests, release, unload } = await start();
    const { runId } = await call(host, agent, "chapter-extractor", "task-extract");
    await vi.waitFor(() => { expect(requests).toHaveLength(1); });
    const child = host.context.agents.get(runId)!;
    await unload();
    child.steer(createUserMessage({ content: [{ type: "text", text: "write-now" }], source: { kind: "user" } }));
    await release("task-extract");
    await vi.waitFor(async () => { expect(await toolResults(child)).toHaveLength(2); });
    const [outside, own] = await toolResults(child);
    expect(outside).toContain("Oh Story 阻止 chapter-extractor 写入");
    expect(own).not.toContain("阻止");
  }, 20_000);

  it("never lets a Role make a request when its tools cannot be restricted", async () => {
    const { host, agent, requests } = await start();
    const restrict = vi.spyOn(ToolsService.prototype, "restrict").mockImplementation(() => { throw new Error("restriction refused"); });
    await expect(call(host, agent, "story-explorer", "task-x")).rejects.toThrow("restriction refused");
    restrict.mockRestore();
    expect(requests).toEqual([]);
    expect(host.context.agents.list()).toEqual([agent]);
  }, 20_000);

  describe("whose result cannot arrive", () => {
    const roleCall = (role: string, task: string) => ({ tool: OH_STORY_ROLE_TOOL_NAME, args: { role, prompt: task } });
    const review = (text: string): ModelTurn => text.includes("review the chapter") ? [roleCall("consistency-checker", "task-a"), roleCall("story-architect", "task-b")] : "waiting";
    const runIds = async (agent: Agent) => (await agent.session.readEvents()).flatMap((event) => event.type === "tool/result" ? [(event.data.meta as { runId: string }).runId] : []);
    const names = async (agent: Agent) => (await toolResults(agent)).map((text) => /as ([\w-]+)\./u.exec(text)![1]!);

    it("is named to the main Agent once after DSH closed, and only when it had not reported", async () => {
      const first = await start(review);
      await prompt(first.agent, "review the chapter");
      const [, cutOff] = await names(first.agent);
      const [reported, lost] = await runIds(first.agent);
      await first.release("task-a");
      await vi.waitFor(async () => { expect(await roleNotices(first.agent)).toHaveLength(1); });
      await first.agent.whenIdle();
      expect(await lostNotices(first.agent)).toEqual([]);
      await first.host.close();

      const second = await start(review, first.host.root);
      const { agent } = await second.host.open(first.agent.session.id);
      second.main.id = agent.session.id;
      // Naming the Role's Session in the prompt is not its result.
      await prompt(agent, `is ${lost!} done yet?`);
      expect(await lostNotices(agent)).toHaveLength(1);
      await prompt(agent, "and now?");
      expect(await lostNotices(agent)).toEqual([expect.stringMatching(new RegExp(`closed or archived: ${cutOff!} \\(story-architect\\)\\. None of them is running now and no result will arrive`, "u"))]);
      expect(await roles(agent)).toEqual({ [reported!]: "finished", [lost!]: "interrupted" });
    }, 30_000);

    it("is not called cut off while a Role still works or its result is on its way", async () => {
      const { agent, release } = await start(review);
      await prompt(agent, "review the chapter");
      await prompt(agent, "done yet?");
      await Promise.all([release("task-a"), release("task-b")]);
      await vi.waitFor(async () => { expect(await roleNotices(agent)).toHaveLength(2); });
      await agent.whenIdle();
      await prompt(agent, "and now?");
      expect(await lostNotices(agent)).toEqual([]);
    }, 20_000);

    it("is named again when the Role was given more work after its report and never answered", async () => {
      let target = "";
      const { host, agent, release } = await start((text) => {
        if (text.includes("go on with it")) return [{ tool: "send_message", args: { agent: target, message: "check the ending too" } }];
        return text.includes("start it") ? [roleCall("story-explorer", "task-a")] : "waiting";
      });
      // DSH's own tool needs its Session query service; what counts here is the call in the log.
      host.context.tools.register(defineTool({
        name: "send_message", description: "x", host: "independent",
        parameters: { agent: { type: "string", required: true }, message: { type: "string", required: true } },
        output: { schema: { type: "object", additionalProperties: false, properties: {} }, render: () => [] },
        execute: () => Promise.resolve({})
      }));
      await prompt(agent, "start it");
      [target = ""] = await names(agent);
      await release("task-a");
      await vi.waitFor(async () => { expect(await roleNotices(agent)).toHaveLength(1); });
      await agent.whenIdle();
      await prompt(agent, "go on with it");
      expect(await lostNotices(agent)).toEqual([]);
      await prompt(agent, "done yet?");
      expect(await lostNotices(agent)).toEqual([expect.stringContaining(`${target} (story-explorer). None of them is running now`)]);
    }, 20_000);

    it("is left to the original Session in a fork, whose Agent is told so once", async () => {
      const { host, agent, main, release } = await start(review);
      await prompt(agent, "review the chapter");
      const at = (await agent.session.readEvents()).at(-1)!.seq;
      const data = await agent.session.readonlyView().fork(`session-${randomUUID()}` as SessionId, { at, meta: {} });
      const fork = (await host.context.agents.createFromData(data, { agentOptions: { provider: "scripted", model: "scripted" } })).agent;
      const original = main.id;
      main.id = fork.session.id;
      await prompt(fork, "done yet?");
      await prompt(fork, "and now?");
      main.id = original!;
      const [first, second] = await names(agent);
      expect(await lostNotices(fork)).toEqual([expect.stringContaining(`belong to the original conversation that this one was copied from: ${first!} (consistency-checker); ${second!} (story-architect). Their results go there, not here`)]);
      // Nobody saw them end, so they are not shown as interrupted.
      expect(await roles(fork)).toEqual({});
      await Promise.all([release("task-a"), release("task-b")]);
      await vi.waitFor(async () => { expect(await roleNotices(agent)).toHaveLength(2); });
      expect(await lostNotices(agent)).toEqual([]);
    }, 20_000);
  });
});
