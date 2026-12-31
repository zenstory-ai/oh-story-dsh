import { fileActivityLabel, type FileMutationActivity } from "./file-activity.js";

/** Says that the Agent is writing the document on screen. */
export function AgentWritingStrip({ activity, activityPath, selected }: {
  readonly activity: FileMutationActivity | undefined;
  readonly activityPath: string | undefined;
  readonly selected: string | undefined;
}) {
  if (activity === undefined || activityPath === undefined || activityPath !== selected) return null;
  return <div className="oh-story-stream" data-stage={activity.stage} role="status" aria-live="polite">● {activity.stage === "running" ? `Agent 正在更新${fileActivityLabel(activityPath) ?? "文件"}` : `Agent 正在生成${fileActivityLabel(activityPath) ?? "文件"}`}</div>;
}
