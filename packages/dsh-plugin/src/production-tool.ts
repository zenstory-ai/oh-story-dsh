import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-fs";
import { defineTool, ToolArgsError, type ToolDefinition } from "@deepseek-ai/dsh-tools";
import { dramaPath, EPISODE_DOCUMENTS, inDramaProject, isDramaProjectFolder } from "./creative-paths.js";
import {
  OH_STORY_PRODUCTION_TOOL_NAME,
  PRODUCTION_INTENT_ACTIONS,
  PRODUCTION_INTENT_JOB_KINDS,
  PRODUCTION_INTENT_SECTIONS,
  ProductionIntentError,
  validateProductionIntent,
  type ValidatedProductionIntent
} from "./production-intent.js";
import { productionProjection } from "./production-projection.js";
import { sessionExecutionHost, sessionWorkingDirectory } from "./working-directory.js";

function intentMessage(intent: ValidatedProductionIntent): string {
  if (intent.action === "track_job") return `已把 ${intent.targetId} 的 ${intent.jobKind} 任务同步到 ${intent.episode} 的任务板。`;
  if (intent.action === "cancel_job") return `已通知工作台撤下还没确认的任务 ${intent.jobId}。已经开始的生成不受影响，也不会因此停止。`;
  if (intent.action === "set_sequence") return `已把 ${String(intent.shotIds.length)} 个镜头的顺序发送到 ${intent.episode} 成片视图。`;
  if (intent.action === "focus_target") return `已请求 ${intent.episode} 生产视图聚焦 ${intent.targetId}。`;
  return `已把 ${intent.action} 界面意图发送到 ${intent.episode} 生产工作台。`;
}

/**
 * The episodes a path can mean that names none itself, because it leaves out the folder of the project or
 * adds one. Filed as given, a job would show nowhere, and while it runs its shot could be ordered, and
 * charged, again. Empty when the path is an episode, or when nothing here can tell.
 */
async function misnamedEpisodes(agent: Agent, episode: string, signal: AbortSignal): Promise<readonly string[]> {
  const fs = agent.ctx.get("fs");
  const cwd = sessionWorkingDirectory(agent.ctx, agent);
  const inProject = dramaPath(episode)?.inProject;
  if (fs === undefined || cwd === undefined || inProject === undefined || sessionExecutionHost(agent.ctx, agent) !== undefined) return [];
  const entries = (path: string) => fs.resolve(path, { cwd, signal }).then((target) => fs.listDir(target, signal)).catch(() => []);
  const written = async (path: string): Promise<boolean> => (await entries(path)).some(({ type, name }) => type === "file" && EPISODE_DOCUMENTS.includes(name));
  if (await written(episode)) return [];
  const folders = (await entries(cwd)).flatMap(({ type, name }) => type === "directory" && isDramaProjectFolder(name) ? [name] : []);
  const others = ["", ...folders].map((project) => inDramaProject(project, inProject));
  const known = await Promise.all(others.map(written));
  return others.filter((_path, index) => known[index]);
}

export function createOhStoryProductionTool(): ToolDefinition {
  return defineTool({
    name: OH_STORY_PRODUCTION_TOOL_NAME,
    host: "independent",
    description: "Operate the native oh-story short-drama production projection in the current DSH Session. It can open or focus semantic production targets, set an explicit shot order, track a job the Agent is actually executing, or take down with cancel_job a previewed job the creator called off before confirming it (this stops nothing that already runs). It never controls cosmetic canvas layout, generates media, changes creator documents, or counts as creator confirmation for paid production.",
    parameters: {
      action: { type: "string", required: true, enum: PRODUCTION_INTENT_ACTIONS, description: "The exact production UI/task projection operation." },
      episode: { type: "string", required: true, description: "Creator-first episode directory relative to the workspace: 剧集/EP001, or <project folder>/剧集/EP001 when the project is a folder in the workspace. Copy the form the workbench message uses." },
      section: { type: "string", enum: PRODUCTION_INTENT_SECTIONS },
      targetId: { type: "string" },
      shotIds: { type: "array", items: { type: "string" } },
      jobId: { type: "string", description: "Stable ID that must also appear in produced output filenames." },
      jobKind: { type: "string", enum: PRODUCTION_INTENT_JOB_KINDS },
      expectedOutputs: { type: "integer", description: "Number of media files this job will produce. Always give the count the creator approved for a batch, also when registering it again." },
      prompt: { type: "string", description: "Exact prompt/specification for a tracked job; not a production authorization." }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          action: { type: "string", required: true, enum: PRODUCTION_INTENT_ACTIONS },
          episode: { type: "string", required: true },
          message: { type: "string", required: true }
        }
      },
      render: (_args, value) => [{ type: "text", text: value.message }]
    },
    isConcurrencySafe: () => true,
    async execute(args, { agent, signal }) {
      let intent: ValidatedProductionIntent;
      try {
        intent = validateProductionIntent(args);
      } catch (error) {
        // DSH reports ToolArgsError as an INVALID_ARGS failure the model can correct.
        if (error instanceof ProductionIntentError) throw new ToolArgsError([error.message]);
        throw error;
      }
      // A job is called off by its ID, wherever it was filed.
      const meant = agent === undefined || intent.action === "cancel_job" ? [] : await misnamedEpisodes(agent, intent.episode, signal);
      if (meant.length > 0) {
        throw new ToolArgsError([`oh_story_production found no episode at ${intent.episode}, so nothing was recorded. Call it again before going on, with episode set to ${meant.join(" or ")}. If you cannot tell which project the creator means, ask first.`]);
      }
      return { action: intent.action, episode: intent.episode, message: intentMessage(intent) };
    }
  });
}

export function registerOhStoryProductionTool(context: Context): void {
  context.tools.register(createOhStoryProductionTool());
  void context.inject(["sessionProjections"], async (child) => {
    await child.sessionProjections.register(productionProjection);
  });
}
