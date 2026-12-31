import type { Context } from "@deepseek-ai/cordis";
import { defineTool, ToolArgsError, type ToolDefinition } from "@deepseek-ai/dsh-tools";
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

function intentMessage(intent: ValidatedProductionIntent): string {
  if (intent.action === "track_job") return `已把 ${intent.targetId} 的 ${intent.jobKind} 任务同步到 ${intent.episode} 的任务板。`;
  if (intent.action === "cancel_job") return `已通知工作台撤下还没确认的任务 ${intent.jobId}。已经开始的生成不受影响，也不会因此停止。`;
  if (intent.action === "set_sequence") return `已把 ${String(intent.shotIds.length)} 个镜头的顺序发送到 ${intent.episode} 成片视图。`;
  if (intent.action === "focus_target") return `已请求 ${intent.episode} 生产视图聚焦 ${intent.targetId}。`;
  return `已把 ${intent.action} 界面意图发送到 ${intent.episode} 生产工作台。`;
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
    execute(args) {
      let intent: ValidatedProductionIntent;
      try {
        intent = validateProductionIntent(args);
      } catch (error) {
        // DSH reports ToolArgsError as an INVALID_ARGS failure the model can correct.
        if (error instanceof ProductionIntentError) throw new ToolArgsError([error.message]);
        throw error;
      }
      return Promise.resolve({ action: intent.action, episode: intent.episode, message: intentMessage(intent) });
    }
  });
}

export function registerOhStoryProductionTool(context: Context): void {
  context.tools.register(createOhStoryProductionTool());
  void context.inject(["sessionProjections"], async (child) => {
    await child.sessionProjections.register(productionProjection);
  });
}
