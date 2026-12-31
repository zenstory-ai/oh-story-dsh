import { fileActivityLabel, type FileMutationActivity } from "./file-activity.js";
import { useI18n } from "./i18n.js";

/** Says what the Agent is writing, with the way back while the creator reads something else. */
export function AgentWritingStrip({ activity, activityPath, onReturn }: {
  readonly activity: FileMutationActivity | undefined;
  readonly activityPath: string | undefined;
  /** Absent while the written document is on screen and followed. */
  readonly onReturn: (() => void) | undefined;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  if (activity === undefined || activityPath === undefined) return null;
  const file = fileActivityLabel(i18n, activityPath) ?? t("shell.writing.file");
  return <div className="oh-story-writing">
    <div className="oh-story-stream" data-stage={activity.stage} role="status" aria-live="polite">● {t(activity.stage === "running" ? "shell.writing.updating" : "shell.writing.creating", { file })}</div>
    {onReturn !== undefined && <button type="button" onClick={onReturn}>{t("shell.writing.return")}</button>}
  </div>;
}
