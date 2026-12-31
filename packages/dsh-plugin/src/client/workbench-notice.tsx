import { useState, type ReactNode } from "react";
import { useI18n } from "./i18n.js";
import { ChevronDownIcon } from "./workbench-icons.js";

export interface WorkbenchNoticeProps {
  /** One plain sentence a writer can act on; technical text belongs in `details`. */
  readonly message: string;
  /** `busy` keeps the button in place while its request runs. */
  readonly action?: { readonly label: string; readonly onAction: () => void; readonly busy?: boolean | undefined } | undefined;
  readonly details?: ReactNode;
  /** `alert` interrupts a screen reader; `status` waits for it. */
  readonly role?: "alert" | "status" | undefined;
}

/** DSH's inline failure notice: a neutral surface, one sentence, one action, and the technical text folded under 详情. */
export function WorkbenchNotice({ message, action, details, role = "alert" }: WorkbenchNoticeProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return <div className="oh-notice">
    <span className="oh-notice-message" role={role}>{message}</span>
    {details !== undefined && <button type="button" className="oh-notice-toggle" aria-expanded={expanded} onClick={() => { setExpanded((value) => !value); }}>{t("shared.notice.details")}<ChevronDownIcon size={12} /></button>}
    {action !== undefined && <button type="button" className="oh-notice-action" disabled={action.busy} aria-busy={action.busy} onClick={action.onAction}>{action.label}</button>}
    {details !== undefined && <div className="oh-notice-details" hidden={!expanded}>{details}</div>}
  </div>;
}
