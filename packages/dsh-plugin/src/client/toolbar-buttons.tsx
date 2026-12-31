import { useI18n } from "./i18n.js";
import { CloseIcon, PanelRightIcon, RefreshIcon } from "./workbench-icons.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

/** The end of every workbench's toolbar: the Chat column, reading the project again, and back to stock DSH. */
export function ToolbarButtons({ chatClass, chatOpen, onChatOpen, refreshLabel, onRefresh, onCollapse }: {
  readonly chatClass: string;
  readonly chatOpen: boolean;
  readonly onChatOpen: (open: boolean) => void;
  readonly refreshLabel: string;
  readonly onRefresh?: (() => void) | undefined;
  readonly onCollapse: () => void;
}) {
  const { t } = useI18n();
  return <>
    <WorkbenchTooltip label={t(chatOpen ? "shared.chat.collapse" : "shared.chat.expand")}><button type="button" className={`oh-toolbar-fold ${chatClass}`} aria-label={t("shared.chat")} aria-expanded={chatOpen} onClick={() => { onChatOpen(!chatOpen); }}><PanelRightIcon size={15} /><span>{t("shared.chat")}</span></button></WorkbenchTooltip>
    {onRefresh !== undefined && <WorkbenchTooltip label={refreshLabel}><button type="button" className="oh-workbench-icon-btn" aria-label={refreshLabel} data-oh-refresh onClick={onRefresh}><RefreshIcon /></button></WorkbenchTooltip>}
    <WorkbenchTooltip label={t("shared.workbench.collapse")}><button type="button" className="oh-workbench-icon-btn oh-workbench-collapse" aria-label={t("shared.workbench.collapse")} onClick={onCollapse}><CloseIcon /></button></WorkbenchTooltip>
  </>;
}
