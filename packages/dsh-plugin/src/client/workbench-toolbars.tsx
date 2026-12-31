import type { WorkbenchMode } from "./file-activity.js";
import { useI18n } from "./i18n.js";
import { CloseIcon, PanelRightIcon, RefreshIcon, SidebarIcon } from "./workbench-icons.js";
import type { WorkbenchMemory } from "./workbench-memory.js";
import { WorkbenchModeTabs } from "./workbench-mode-tabs.js";
import type { WorkbenchPanes } from "./workbench-panes.js";
import { WorkbenchSelect } from "./workbench-select.js";
import { WorkbenchSettingsButton } from "./workbench-settings-panel.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { handleTabKey } from "./workbench-ui.js";

function countCreativeWords(text: string): number {
  const cjk = text.match(/[\u4E00-\u9FFF\u3400-\u4DBF]/gu)?.length ?? 0;
  const latin = text.replace(/[\u4E00-\u9FFF\u3400-\u4DBF]/gu, " ").match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/gu)?.length ?? 0;
  return cjk + latin;
}

/** What every workbench toolbar offers. */
export interface WorkbenchToolbarActions {
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly onWorkbench: (mode: WorkbenchMode) => void;
  readonly onSettings: () => void;
  readonly onRefresh: () => void;
  readonly onCollapse: () => void;
}

/**
 * A pair of pressed-state toggles, not tabs: the conversation pane is DSH's Chat, which the
 * plugin neither owns nor relabels, so it cannot be a tabpanel of a plugin tablist.
 */
export function CompactPaneSwitch({ workbench, compactPane, studioId, onPane }: {
  readonly workbench: WorkbenchMode;
  readonly compactPane: "studio" | "chat";
  readonly studioId: string;
  readonly onPane: (pane: "studio" | "chat") => void;
}) {
  return <div className="oh-game-mobile-switcher" role="group" aria-label={workbench === "game" ? "窄屏游戏工作台" : workbench === "video" ? "窄屏视频工作台" : workbench === "drama" ? "窄屏短剧工作台" : "窄屏小说工作台"}>
    {(["studio", "chat"] as const).map((pane) => <button
      type="button"
      key={pane}
      aria-controls={pane === "chat" ? undefined : studioId}
      aria-pressed={compactPane === pane}
      onClick={() => { onPane(pane); }}
    >{pane === "studio" ? (workbench === "story" ? "文稿" : "制作") : "对话"}</button>)}
  </div>;
}

export function DramaToolbar({ workbenchModes, onWorkbench, onSettings, onRefresh, onCollapse, episodes, episode, onEpisode, hasFiles, panelId, onPane, panes: { dramaPane, treeOpen, dramaChatOpen, toggleTree, toggleDramaChat } }: WorkbenchToolbarActions & {
  readonly episodes: readonly string[];
  readonly episode: string | undefined;
  readonly onEpisode: (directory: string) => void;
  readonly hasFiles: boolean;
  /** The tabpanel 制作 and 文稿 switch; each tab's id is this with its name. */
  readonly panelId: string;
  readonly onPane: (pane: WorkbenchMemory["dramaPane"]) => void;
  readonly panes: WorkbenchPanes;
}) {
  const { t } = useI18n();
  return <header className="oh-workbench-toolbar oh-drama-workspace-toolbar">
    <div className="oh-toolbar-lead oh-drama-workspace-brand"><WorkbenchModeTabs className="oh-story-mode-tabs" current="drama" modes={workbenchModes} onSelect={onWorkbench} /><WorkbenchSettingsButton onClick={onSettings} /></div>
    {episodes.length > 0 && <div className="oh-toolbar-picker oh-drama-episode-picker"><WorkbenchSelect ariaLabel="选择短剧剧集" value={episode ?? ""} options={episodes.map((directory) => ({ value: directory, label: directory.split("/").at(-1) ?? directory }))} onChange={onEpisode} /></div>}
    {hasFiles && <div className="oh-drama-workspace-views" role="tablist" aria-label="短剧工作区">{(["canvas", "documents"] as const).map((pane) => <button type="button" role="tab" key={pane} id={`${panelId}-${pane}`} aria-controls={panelId} aria-selected={dramaPane === pane} tabIndex={dramaPane === pane ? 0 : -1} onKeyDown={(event) => { handleTabKey(event, ["canvas", "documents"] as const, dramaPane, onPane); }} onClick={() => { onPane(pane); }}>{pane === "canvas" ? "制作" : "文稿"}</button>)}</div>}
    <div className="oh-toolbar-actions oh-drama-workspace-actions">{(hasFiles || treeOpen) && <WorkbenchTooltip label={treeOpen ? "收起目录" : "展开目录"}><button type="button" className="oh-toolbar-fold oh-drama-files-toggle" aria-label="目录" aria-expanded={treeOpen} onClick={toggleTree}><SidebarIcon size={15} /><span>目录</span></button></WorkbenchTooltip>}<WorkbenchTooltip label={t(dramaChatOpen ? "shared.chat.collapse" : "shared.chat.expand")}><button type="button" className="oh-toolbar-fold oh-drama-chat-toggle" aria-label={t("shared.chat")} aria-expanded={dramaChatOpen} onClick={toggleDramaChat}><PanelRightIcon size={15} /><span>{t("shared.chat")}</span></button></WorkbenchTooltip><WorkbenchTooltip label={t("shell.refresh")}><button type="button" className="oh-workbench-icon-btn" aria-label={t("shell.refresh")} data-oh-refresh onClick={onRefresh}><RefreshIcon /></button></WorkbenchTooltip><WorkbenchTooltip label={t("shared.workbench.collapse")}><button type="button" className="oh-workbench-icon-btn" aria-label={t("shared.workbench.collapse")} onClick={onCollapse}><CloseIcon /></button></WorkbenchTooltip></div>
  </header>;
}

export function StoryToolbar({ workbenchModes, onWorkbench, onSettings, onRefresh, onCollapse, manuscript, hasFiles, panes: { treeOpen, storyChatOpen, toggleTree, toggleStoryChat } }: WorkbenchToolbarActions & {
  /** The text whose words the toolbar counts. */
  readonly manuscript: string | undefined;
  readonly hasFiles: boolean;
  readonly panes: WorkbenchPanes;
}) {
  const { t } = useI18n();
  const storyWordCount = manuscript === undefined ? undefined : countCreativeWords(manuscript);
  return <header className="oh-workbench-toolbar oh-story-workspace-toolbar">
    <div className="oh-toolbar-lead oh-story-workspace-brand"><WorkbenchModeTabs className="oh-story-mode-tabs" current="story" modes={workbenchModes} onSelect={onWorkbench} /><WorkbenchSettingsButton onClick={onSettings} /></div>
    <div className="oh-story-workspace-meta">{storyWordCount !== undefined && <span className="oh-story-workspace-words">{storyWordCount.toLocaleString("zh-Hans-CN")} 字</span>}</div>
    <div className="oh-toolbar-actions oh-story-workspace-actions">
      {hasFiles && <WorkbenchTooltip label={treeOpen ? "收起目录" : "展开目录"}><button type="button" className="oh-toolbar-fold oh-story-files-toggle" aria-label="目录" aria-expanded={treeOpen} onClick={toggleTree}><SidebarIcon size={15} /><span>目录</span></button></WorkbenchTooltip>}
      <WorkbenchTooltip label={t(storyChatOpen ? "shared.chat.collapse" : "shared.chat.expand")}><button type="button" className="oh-toolbar-fold oh-story-chat-toggle" aria-label={t("shared.chat")} aria-expanded={storyChatOpen} onClick={toggleStoryChat}><PanelRightIcon size={15} /><span>{t("shared.chat")}</span></button></WorkbenchTooltip>
      <WorkbenchTooltip label={t("shell.refresh")}><button type="button" className="oh-workbench-icon-btn" aria-label={t("shell.refresh")} data-oh-refresh onClick={onRefresh}><RefreshIcon /></button></WorkbenchTooltip>
      <WorkbenchTooltip label={t("shared.workbench.collapse")}><button type="button" className="oh-workbench-icon-btn oh-workbench-collapse" aria-label={t("shared.workbench.collapse")} onClick={onCollapse}><CloseIcon /></button></WorkbenchTooltip>
    </div>
  </header>;
}
