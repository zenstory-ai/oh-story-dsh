import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import AgentRegistry, { type Agent, type AgentHandle } from "@deepseek-ai/dsh-agent";
import AgentLoop from "@deepseek-ai/dsh-agent-loop";
import FsLocal from "@deepseek-ai/dsh-fs-local";
import LocalJobRegistry from "@deepseek-ai/dsh-jobs-local";
import LlmRuntime, { createUserMessage, LlmAdapter, type GenerateOptions, type StreamChunk, type ToolCallId } from "@deepseek-ai/dsh-llm";
import type { SessionId } from "@deepseek-ai/dsh-session";
import PersistedSessionData from "@deepseek-ai/dsh-session-data-persisted";
import * as sessionPersistence from "@deepseek-ai/dsh-session-persistence-jsonl";
import SessionProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import SessionStore from "@deepseek-ai/dsh-session-store";
import SubagentRuntime from "@deepseek-ai/dsh-subagent";
import * as spawnProvider from "@deepseek-ai/dsh-subagent-spawn-in-process";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import * as jobTools from "@deepseek-ai/dsh-tool-jobs";
import * as nativeRegistry from "@deepseek-ai/dsh-tool-registry-native";
import ToolsService, { defineTool } from "@deepseek-ai/dsh-tools";
import WorkingDirectoryService from "@deepseek-ai/dsh-working-directory";

/** One scripted model response: tool calls, or a closing text. */
export type ModelTurn = string | readonly { readonly tool: string; readonly args: Record<string, unknown> }[];

class ScriptedModel extends LlmAdapter {
  private calls = 0;

  constructor(private readonly answer: (request: GenerateOptions) => ModelTurn | Promise<ModelTurn>) { super(); }

  async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    const turn = await this.answer(request);
    if (typeof turn === "string") {
      yield { type: "block-start", index: 0, blockType: "text" };
      yield { type: "text-delta", index: 0, text: turn };
      yield { type: "block-end", index: 0, block: { type: "text", text: turn } };
      yield { type: "finish", reason: { kind: "stop" } };
      return;
    }
    for (const [index, { tool, args }] of turn.entries()) {
      const id = `call-${String(this.calls += 1)}` as ToolCallId;
      const json = JSON.stringify(args);
      yield { type: "block-start", index, blockType: "tool-call" };
      yield { type: "tool-call-delta", index, id, name: tool, argumentsDelta: json };
      yield { type: "block-end", index, block: { type: "tool-call", id, name: tool, arguments: json } };
    }
    yield { type: "finish", reason: { kind: "tool-calls" } };
  }
}

export interface DshHostOptions {
  readonly model: (request: GenerateOptions) => ModelTurn | Promise<ModelTurn>;
  /** Continue the Sessions an earlier host stored here. */
  readonly root?: string;
  /** Services the Web host has and others lack. */
  readonly web?: boolean;
  /** Presets such as `minimal` do not mount DSH's job tools. */
  readonly jobTools?: boolean;
  /** Compose the plugin under test, and any stand-in service it needs. */
  readonly setup?: (context: Context) => void | Promise<void>;
}

/**
 * DSH's own Agent loop, Session log, job registry and subagent runtime in one Cordis context, driven by
 * a scripted model. It proves what the plugin relies on across turns: who is told about finished work,
 * and what survives a closed host.
 */
export class DshHost {
  private constructor(readonly context: Context, readonly root: string) {}

  static async start(options: DshHostOptions): Promise<DshHost> {
    const root = options.root ?? await mkdtemp(join(tmpdir(), "oh-story-dsh-host-"));
    const context = new Context();
    // Each service after the ones it injects, so that every one is ready when the next is mounted.
    await context.plugin(LlmRuntime);
    await context.plugin(FsLocal, { cwd: root });
    await context.plugin(sessionPersistence, { root: join(root, "sessions") });
    await context.plugin(PersistedSessionData);
    await context.plugin(SessionProjectionRegistry);
    await context.plugin(SessionStore);
    await context.plugin(SystemPrompt);
    await context.plugin(ToolsService);
    await context.plugin(nativeRegistry);
    await context.plugin(AgentRegistry);
    await context.plugin(WorkingDirectoryService);
    await context.plugin(LocalJobRegistry);
    await context.plugin(SubagentRuntime);
    await context.plugin(spawnProvider, { providerName: "spawn" });
    if (options.jobTools !== false) await context.plugin(jobTools, {});
    await context.plugin(AgentLoop);
    const host = new DshHost(context, root);
    await context.plugin({
      name: "test-host",
      inject: ["llm", "tools", "jobs", "subagents", "agents"],
      async apply(child: Context) {
        child.llm.registerAdapter(["scripted"], new ScriptedModel(options.model));
        for (const name of ["read", "glob", "grep", "write", "edit", "bash"]) child.tools.register(defineTool({
          name, description: name, parameters: {},
          output: { schema: { type: "object", additionalProperties: false, properties: {} }, render: () => [] },
          execute: () => Promise.resolve({})
        }));
        if (options.web !== false) child.provide("jobController" as never, {} as never);
        await options.setup?.(child);
      }
    });
    return host;
  }

  /** Open a new top-level Session, or an existing one by id. */
  async open(id?: SessionId): Promise<AgentHandle> {
    const agentOptions = { provider: "scripted", model: "scripted" };
    return id === undefined
      ? this.context.agents.create({ meta: { cwd: this.root }, agentOptions })
      : this.context.agents.resume({ resumeSessionId: id, agentOptions });
  }

  /** Close the host as DSH does on exit; its Sessions stay on disk under {@link root}. */
  async close(): Promise<void> {
    await this.context.fiber.dispose();
  }

  async remove(): Promise<void> {
    await this.close();
    // Windows refuses to delete what a script that is just ending still holds.
    await rm(this.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** Close every host, then delete each root once: hosts that follow one another share it, and Windows fails when it is deleted twice at once. */
export async function removeHosts(hosts: readonly DshHost[]): Promise<void> {
  await Promise.all(hosts.map((host) => host.close()));
  await Promise.all([...new Map(hosts.map((host) => [host.root, host])).values()].map((host) => host.remove()));
}

/** Send one prompt and wait until the Agent is idle again. */
export async function prompt(agent: Agent, text: string): Promise<void> {
  agent.followup(createUserMessage({ content: [{ type: "text", text }], source: { kind: "user" } }));
  await agent.whenIdle();
}

/** Every user-role message the model was given, by source, oldest first. */
export async function delivered(agent: Agent): Promise<{ readonly kind: string; readonly text: string }[]> {
  return (await agent.session.readEvents()).flatMap((event) => event.type === "user/message"
    ? [{ kind: event.data.source.kind, text: event.data.content.map((block) => block.type === "text" ? block.text : "").join("\n") }]
    : []);
}

/** The model-facing text of this Session's finished tool calls, oldest first. */
export async function toolResults(agent: Agent): Promise<string[]> {
  return (await agent.session.readEvents()).flatMap((event) => event.type === "tool/result"
    ? [event.data.message.content.map((block) => block.type === "text" ? block.text : "").join("\n")]
    : []);
}
