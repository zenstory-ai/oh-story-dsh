import { randomUUID } from "node:crypto";
import type { Context } from "@deepseek-ai/cordis";
import type { Agent, AgentOptions } from "@deepseek-ai/dsh-agent";
import { scopeParentOf } from "@deepseek-ai/dsh-scope";
import type { ContentBlock } from "@deepseek-ai/dsh-llm";
import type { SessionId } from "@deepseek-ai/dsh-session";
import type { SubagentResult } from "@deepseek-ai/dsh-subagent";
import { PERSONA_PREFIX_SECTION } from "@deepseek-ai/dsh-system-prompt";
import type { JsonValue } from "@deepseek-ai/dsh-util-values";
import { defineTool, ToolArgsError, ToolContextUnavailableError, type ToolDefinition, type ToolRuntime } from "@deepseek-ai/dsh-tools";
import { isFiberLive } from "./dsh-compat.js";
import { extractorFenceGuard } from "./native-hooks.js";
import { createOhStoryReferenceTool, OH_STORY_REFERENCE_TOOL_NAME } from "./reference-tool.js";
import { ohStoryRoleLabel, resolveOhStoryRole, UNRECOGNIZED_OH_STORY_ROLE } from "./role-identity.js";
import { OH_STORY_ROLE_NAMES, loadBundledRolePersonas, type OhStoryRoleName } from "./role-provider.js";
import { OhStoryToolError } from "./tool-error.js";

export const OH_STORY_ROLE_TOOL_NAME = "oh_story_role";
interface RoleStartRequest {
  readonly label: string;
  readonly prompt: ContentBlock[];
  readonly parent: Agent;
  readonly persona: string;
  readonly maxDepth?: number;
  readonly agentOptions?: AgentOptions;
  readonly signal: AbortSignal;
}

interface RoleRun {
  readonly id: string;
  readonly name: string;
  readonly result: Promise<SubagentResult>;
  dispose(): Promise<void>;
}

/** Who gets the Role's result: DSH messages the calling Agent later, or this call waits for it. */
type RoleDelivery = "parent" | "caller";

interface ManagedRoleSpec extends Pick<RoleStartRequest, "parent" | "prompt" | "maxDepth" | "agentOptions"> {
  readonly provider: string;
  readonly label: string;
  readonly childId: SessionId;
  readonly signal: AbortSignal;
  readonly delivery: RoleDelivery;
}

/** Structural contract for DSH `>=0.2.2-rc.5` managed subagent activation. */
export interface OhStoryRoleSubagents {
  /** The user's delegation depth from DSH's Subagent settings; 0 turns delegation off. */
  resolveMaxDepth(): number | undefined;
  /** The top Agent of this Agent's tree; throws when it cannot be established. */
  rootOf(agent: Agent): Agent;
  startActivation(spec: ManagedRoleSpec): Promise<{
    readonly childId: SessionId;
    readonly name: string;
    readonly result: Promise<SubagentResult>;
    dispose(): Promise<void>;
  }>;
}

/** The plugin's named logger, as `context.logger("oh-story")` returns it. */
export interface RoleToolLogger {
  warn(format: unknown, ...args: unknown[]): void;
}

/**
 * Per-Agent Role wiring owned by one plugin instance. DSH's extension practice
 * (`dsh-doc/references/practices.md` "Stability", 0.2.2-rc.5 through 0.3.0-rc.1): register per-agent
 * behaviour on `agent.ctx` inside one `agent.ctx.effect()`, so the Agent's disposal removes it, and
 * keep that disposer, keyed by Agent, in the plugin's own effect, because unloading the plugin does
 * not dispose `agent.ctx` registrations by itself. {@link dispose} is that plugin-side release.
 *
 * The tool restriction is the exception: it stays until the Agent is disposed, because a Role that is
 * still running while the plugin reloads must not regain the tools it was denied.
 */
export class RoleAgents {
  private readonly configured = new Map<Agent, () => Promise<void>>();
  private readonly reportedFiltered = new Set<string>();
  private released = false;

  constructor(private readonly reference: ToolDefinition, private readonly logger?: RoleToolLogger) {}

  /**
   * The requested tools this child inherits. `restrict()` itself decides, one name at a time, because
   * no lookup gives its answer: DSH Web registers the file, search and shell tools in the Agent
   * preset's scope (#167), and its web tools reach an Agent only after their provider adds them,
   * which may be later than this. A listed name the host does not offer is logged once per Role, so a
   * renamed DSH tool does not silently shrink a Role.
   */
  private inherited(tools: ToolRuntime, role: OhStoryRoleName, requested: readonly string[]): string[] {
    const offered = (name: string): boolean => {
      try { tools.restrict({ allow: [name] })(); } catch { return false; }
      return true;
    };
    // DSH offers apply_patch beside edit on some hosts only.
    const allowed = [...requested, ...requested.includes("edit") ? ["apply_patch"] : []].filter(offered);
    for (const name of requested) {
      const key = `${role}\u0000${name}`;
      if (allowed.includes(name) || OPTIONAL_ROLE_TOOLS.has(name) || this.reportedFiltered.has(key)) continue;
      this.reportedFiltered.add(key);
      this.logger?.warn("Role %s runs without tool %s: this Session's Agent preset does not offer it.", role, name);
    }
    return allowed;
  }

  /** Wire a Role child once. Throws when it cannot, also after {@link dispose}: the child must not run then. */
  configure(agent: Agent, role: OhStoryRoleName, persona: string): void {
    if (this.released) throw new OhStoryToolError(`The Oh Story plugin was unloaded while Role ${role} was starting.`, "OH_STORY_ROLE_START_FAILED");
    if (this.configured.has(agent)) return;
    const systemPrompt = agent.ctx.get("systemPrompt");
    const tools = agent.ctx.get("tools");
    if (systemPrompt === undefined || tools === undefined) throw new ToolContextUnavailableError("Oh Story Role requires the DSH prompt and tool services.");
    const requested = roleTools[role];
    const restriction = this.inherited(tools, role, requested.filter((name) => name !== OH_STORY_REFERENCE_TOOL_NAME));
    agent.ctx.effect(function* roleLimits() {
      yield tools.restrict({ allow: restriction });
      if (role === "chapter-extractor") yield tools.guard(extractorFenceGuard);
    }, `oh-story: ${role} Role limits`);
    const { configured, reference } = this;
    const dispose = agent.ctx.effect(function* roleWiring() {
      yield systemPrompt.section({
        name: PERSONA_PREFIX_SECTION,
        order: systemPrompt.getSectionOrder("DEPLOYMENT_PERSONA_PREFIX"),
        text: persona,
        // Role bodies are upstream Markdown taken verbatim, never a prompt-variable template.
        interpolate: false
      });
      // In the child's own scope: no other Agent carries its long path list, and nothing can shadow it.
      if (requested.includes(OH_STORY_REFERENCE_TOOL_NAME)) yield tools.register(reference);
      yield () => { configured.delete(agent); };
    }, `oh-story: ${role} Role`);
    this.configured.set(agent, dispose);
  }

  /** Release every live Role's persona and reference tool (plugin unload or hot replacement). */
  async dispose(): Promise<void> {
    this.released = true;
    const disposers = [...this.configured.values()];
    this.configured.clear();
    await Promise.all(disposers.map((dispose) => dispose()));
  }
}

/** Requested Role tools whose absence is expected on some hosts and not worth a warning. */
const OPTIONAL_ROLE_TOOLS: ReadonlySet<string> = new Set(["bash", "pwsh"]);

/** Fail the call instead of starting a Role that cannot read the project it was asked about. */
function assertRoleCanReadProject(role: OhStoryRoleName, parent: Agent): void {
  // The enclosing scope is what the child inherits. Not `get`: in Agent Mode it answers for the
  // program root, where only `run_code` is callable.
  if (parent.ctx.tools.getRegistration("read", scopeParentOf(parent)) !== undefined) return;
  throw new OhStoryToolError(`Oh Story Role ${role} needs DSH's read tool, but this Session's Agent preset does not provide it. Switch to a preset with file tools and retry.`, "OH_STORY_ROLE_TOOLS_UNAVAILABLE");
}

/**
 * DSH can message the caller later when it persists Sessions. A subagent caller waits instead: it may
 * finish before its own Role does, and the message would have nobody to reach.
 */
function roleDelivery(runtime: OhStoryRoleSubagents, caller: Agent): RoleDelivery {
  try {
    return caller.ctx.get("sessionPersistence" as never) !== undefined && runtime.rootOf(caller) === caller ? "parent" : "caller";
  } catch {
    return "caller";
  }
}

async function startRole(
  runtime: OhStoryRoleSubagents,
  roleAgents: RoleAgents,
  role: OhStoryRoleName,
  delivery: RoleDelivery,
  request: RoleStartRequest,
  logger?: RoleToolLogger
): Promise<RoleRun> {
  // Configure this reserved child in agent/created, which DSH awaits before admitting its first model request.
  const childId = randomUUID() as SessionId;
  let configured = false;
  const unobserve = request.parent.ctx.on("agent/created", ({ agent }) => {
    if (agent.id !== childId) return;
    roleAgents.configure(agent, role, request.persona);
    configured = true;
  }, { global: true });
  try {
    const activation = await runtime.startActivation({
      provider: "spawn",
      label: request.label,
      childId,
      parent: request.parent,
      prompt: request.prompt,
      ...request.maxDepth === undefined ? {} : { maxDepth: request.maxDepth },
      ...request.agentOptions === undefined ? {} : { agentOptions: request.agentOptions },
      signal: request.signal,
      delivery
    }).catch((error: unknown) => {
      if ((error as { readonly code?: unknown } | null)?.code !== "ACTIVATION_LIMIT_REACHED") throw error;
      throw new OhStoryToolError(`Role ${role} was not started because the maximum number of subagents is already running. Wait until one of them finishes, then start it.`, "OH_STORY_ROLE_LIMIT");
    });
    if (!configured) {
      await activation.dispose();
      throw new OhStoryToolError("DSH did not initialize the Oh Story Role child before publication.", "OH_STORY_ROLE_START_FAILED");
    }
    const { childId: id, name, result } = activation;
    if (delivery === "parent") {
      // From here the Role belongs to the Session: stopping the turn no longer stops it.
      if (request.signal.aborted) {
        await activation.dispose();
        request.signal.throwIfAborted();
      }
      return { id, name, result, dispose: () => activation.dispose() };
    }
    let disposal: Promise<void> | undefined;
    const dispose = (): Promise<void> => {
      request.signal.removeEventListener("abort", cancel);
      return disposal ??= activation.dispose();
    };
    // startActivation's signal covers admission only; the caller owns later cancellation.
    const cancel = (): void => {
      void dispose().catch((error: unknown) => { logger?.warn("disposing the canceled %s Role failed: %s", role, error); });
    };
    request.signal.addEventListener("abort", cancel, { once: true });
    if (request.signal.aborted) cancel();
    return { id, name, result, dispose };
  } finally { unobserve(); }
}

const roleTools: Readonly<Record<OhStoryRoleName, readonly string[]>> = {
  // Oh Story 0.8.0 lets the extractor write its own batch input file (never
  // bash). native-hooks fences write/edit to {拆文目录}/_analysis_cache/输入-*.md.
  "chapter-extractor": ["read", "glob", "grep", "write", "edit"],
  "character-designer": [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep", "write", "edit"],
  "consistency-checker": [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep"],
  // DSH presets register bash off Windows and pwsh on Windows; the filter keeps whichever the host has.
  "narrative-writer": [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep", "write", "edit", "bash", "pwsh"],
  "story-architect": [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep", "write", "edit"],
  // Oh Story 0.8.2 moved benchmark_style_load's procedure into agent-references/benchmark-style-load.md.
  "story-explorer": [OH_STORY_REFERENCE_TOOL_NAME, "read", "glob", "grep"],
  "story-researcher": ["read", "glob", "grep", "bash", "pwsh", "write", "web_search", "web_fetch"]
};

export function roleToolFilter(role: OhStoryRoleName): { readonly allow: readonly string[] } {
  return { allow: roleTools[role] };
}

/**
 * The model the user chose for subagents in DSH's settings, passed as DSH's own subagent tool does:
 * the chosen model's default effort replaces the parent's. The service is optional.
 */
function subagentModel(agent: Agent): AgentOptions | undefined {
  const selection = agent.ctx.get("subagentModelSelection") as { defaultRoute(): { readonly provider: string; readonly model: string } | undefined } | undefined;
  const route = selection?.defaultRoute();
  return route === undefined ? undefined : { ...route, reasoningEffort: undefined };
}

function resultText(output: readonly ContentBlock[]): string {
  return output.map((block) => block.type === "text" ? block.text : JSON.stringify(block)).join("\n");
}

export interface OhStoryRoleToolOptions {
  /** The plugin instance's Role wiring; a standalone tool keeps its own. */
  readonly roleAgents?: RoleAgents;
  readonly logger?: RoleToolLogger;
}

export async function createOhStoryRoleTool(
  subagents?: OhStoryRoleSubagents,
  loadedPersonas?: ReadonlyMap<OhStoryRoleName, string>,
  options: OhStoryRoleToolOptions = {}
): Promise<ToolDefinition> {
  const personas = loadedPersonas ?? await loadBundledRolePersonas();
  const roleAgents = options.roleAgents ?? new RoleAgents(await createOhStoryReferenceTool(), options.logger);
  return defineTool({
    name: OH_STORY_ROLE_TOOL_NAME,
    host: "independent",
    description: "Run one focused Oh Story specialist as a child of the current DSH Agent. The child runs in the current DSH workspace with the same permissions, on the model the user set for subagents or else the current one. The call normally returns as soon as the Role has started (kind started), and the Role's result arrives later as a separate message. Start independent Roles together in one step. From a run_code program, start them and return; never wait or poll for them in the program. A result with kind finished already holds the Role's answer; because such a call lasts as long as the Role, set timeoutMs to 600000 when you call this tool from a run_code program.",
    parameters: {
      role: {
        type: "string",
        required: true,
        enum: OH_STORY_ROLE_NAMES,
        description: "The exact Oh Story Role to run."
      },
      prompt: {
        type: "string",
        required: true,
        description: "A self-contained task. The child inherits the current DSH workspace but not the current in-flight turn."
      }
    },
    output: {
      schema: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            properties: {
              kind: { type: "string", required: true, const: "started" },
              role: { type: "string", required: true, enum: OH_STORY_ROLE_NAMES },
              runId: { type: "string", required: true },
              name: { type: "string", required: true }
            }
          },
          {
            type: "object",
            additionalProperties: false,
            properties: {
              kind: { type: "string", required: true, const: "finished" },
              role: { type: "string", required: true, enum: OH_STORY_ROLE_NAMES },
              runId: { type: "string", required: true },
              content: { type: "array", required: true, items: { type: "json" } }
            }
          }
        ]
      },
      render: (_args, value) => [{
        type: "text",
        text: value.kind === "started"
          ? `Started Role ${value.role} as ${value.name}. Its result is not in this reply: it arrives in a later message that begins "Background subagent ${value.name}". Do not start the same work again. When only waiting is left, end your turn.`
          : resultText(value.content as unknown as ContentBlock[])
      }],
      // The browser gets the rendered text and this, not the value itself.
      presentationMeta: (_args, value) => value.kind === "started"
        ? { kind: value.kind, runId: value.runId, name: value.name }
        : { kind: value.kind, runId: value.runId }
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (exec.agent === undefined) throw new ToolContextUnavailableError("oh_story_role requires a calling DSH Agent.");
      const persona = personas.get(args.role);
      if (persona === undefined) throw new ToolArgsError([`Oh Story Role ${args.role} is not bundled.`]);
      assertRoleCanReadProject(args.role, exec.agent);
      const runtime = subagents ?? exec.agent.ctx.get("subagents");
      if (runtime === undefined) throw new ToolContextUnavailableError("oh_story_role requires the DSH subagent runtime.");
      const maxDepth = runtime.resolveMaxDepth();
      const agentOptions = subagentModel(exec.agent);
      const delivery = roleDelivery(runtime, exec.agent);
      const run = await startRole(runtime, roleAgents, args.role, delivery, {
        // DSH persists this label in the child's subagent/descriptor; the
        // native hooks read the Role back from it before the child's first tool call.
        label: ohStoryRoleLabel(args.role),
        prompt: [{ type: "text", text: args.prompt }],
        parent: exec.agent,
        persona,
        ...maxDepth === undefined ? {} : { maxDepth },
        ...agentOptions === undefined ? {} : { agentOptions },
        signal: exec.signal
      }, options.logger);
      if (delivery === "parent") return { kind: "started" as const, role: args.role, runId: run.id, name: run.name };
      try {
        const result = await run.result;
        // A canceled call ends as canceled, not as a failed Role.
        exec.signal.throwIfAborted();
        if (result.stopReason !== "completed") {
          throw new OhStoryToolError(`Oh Story Role ${args.role} ended with ${result.stopReason}${result.diagnostic === undefined ? "" : `: ${result.diagnostic}`}`, "OH_STORY_ROLE_INCOMPLETE");
        }
        return {
          kind: "finished" as const,
          role: args.role,
          runId: run.id,
          content: result.output as unknown as JsonValue[]
        };
      } finally {
        await run.dispose();
      }
    }
  });
}

export async function registerOhStoryRoleTool(context: Context): Promise<void> {
  const logger = context.logger("oh-story");
  const [personas, reference] = await Promise.all([
    loadBundledRolePersonas(),
    createOhStoryReferenceTool()
  ]);
  const roleAgents = new RoleAgents(reference, logger);
  const definition = await createOhStoryRoleTool(context.subagents, personas, { roleAgents, logger });
  if (!isFiberLive(context.fiber)) return;
  context.effect(() => () => roleAgents.dispose(), "oh-story: Role wiring");
  const attach = async (agent: Agent): Promise<void> => {
    const role = await resolveOhStoryRole(agent.session);
    if (role === undefined) return;
    const persona = role === UNRECOGNIZED_OH_STORY_ROLE ? undefined : personas.get(role);
    if (role === UNRECOGNIZED_OH_STORY_ROLE || persona === undefined) {
      throw new OhStoryToolError("This child is an Oh Story Role that the installed plugin cannot identify, so it may not run without its tool limits. Start the work again with oh_story_role.", "OH_STORY_ROLE_START_FAILED");
    }
    roleAgents.configure(agent, role, persona);
  };
  // Managed children stay in DSH's durable catalog, so this also restores a resumed child. DSH awaits
  // this listener before the child's first request, and a rejection fails the creation.
  context.on("agent/created", async ({ agent }) => {
    await attach(agent);
    return undefined;
  });
  // Unloading the plugin released the Roles that were running; a reload must wire them again.
  await Promise.all((context.get("agents")?.list() ?? []).map((agent) => attach(agent).catch((error: unknown) => {
    logger.warn("restoring the Role of child Session %s failed, so it was stopped: %s", agent.session.id, error);
    agent.cancel({ kind: "parent" });
  })));
  let dispose: (() => void) | undefined;
  const mount = (): void => { dispose ??= context.tools.register(definition); };
  const unmount = (): void => { dispose?.(); dispose = undefined; };
  context.on("subagent/provider-added", (provider) => { if (provider.name === "spawn") mount(); });
  context.on("subagent/provider-removed", (name) => { if (name === "spawn") unmount(); });
  if (context.subagents.getProvider("spawn") !== undefined) mount();
}
