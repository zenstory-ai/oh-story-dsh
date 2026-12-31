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
  return <>
    <WorkbenchTooltip label={chatOpen ? "收起对话栏" : "展开对话栏"}><button type="button" className={`oh-toolbar-fold ${chatClass}`} aria-label="对话" aria-expanded={chatOpen} onClick={() => { onChatOpen(!chatOpen); }}><PanelRightIcon size={15} /><span>对话</span></button></WorkbenchTooltip>
    {onRefresh !== undefined && <WorkbenchTooltip label={refreshLabel}><button type="button" className="oh-workbench-icon-btn" aria-label={refreshLabel} onClick={onRefresh}><RefreshIcon /></button></WorkbenchTooltip>}
    <WorkbenchTooltip label="收起创作工作台"><button type="button" className="oh-workbench-icon-btn oh-workbench-collapse" aria-label="收起创作工作台" onClick={onCollapse}><CloseIcon /></button></WorkbenchTooltip>
  </>;
}
