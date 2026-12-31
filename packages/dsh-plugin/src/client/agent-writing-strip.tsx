import { fileActivityLabel, type FileMutationActivity } from "./file-activity.js";

/** Says what the Agent is writing, with the way back while the creator reads something else. */
export function AgentWritingStrip({ activity, activityPath, onReturn }: {
  readonly activity: FileMutationActivity | undefined;
  readonly activityPath: string | undefined;
  /** Absent while the written document is on screen and followed. */
  readonly onReturn: (() => void) | undefined;
}) {
  if (activity === undefined || activityPath === undefined) return null;
  return <div className="oh-story-writing">
    <div className="oh-story-stream" data-stage={activity.stage} role="status" aria-live="polite">● {activity.stage === "running" ? `Agent 正在更新${fileActivityLabel(activityPath) ?? "文件"}` : `Agent 正在生成${fileActivityLabel(activityPath) ?? "文件"}`}</div>
    {onReturn !== undefined && <button type="button" onClick={onReturn}>回到正在写的文稿</button>}
  </div>;
}
