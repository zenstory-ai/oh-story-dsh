import { useMemo } from "react";
import { countWords, WORD_COUNT_RULE } from "../manuscript.js";
import { episodeLabels } from "./drama-production.js";
import type { WorkbenchMode } from "./file-activity.js";
import type { BookWords } from "./use-book-words.js";
import { ArrowLeftIcon, CloseIcon, PanelRightIcon, RefreshIcon, SidebarIcon } from "./workbench-icons.js";
import type { WorkbenchMemory } from "./workbench-memory.js";
import { WorkbenchModeTabs } from "./workbench-mode-tabs.js";
import type { WorkbenchPanes } from "./workbench-panes.js";
import { WorkbenchSelect } from "./workbench-select.js";
import { WorkbenchSettingsButton } from "./workbench-settings-panel.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { handleTabKey } from "./workbench-ui.js";

/** The open document's length and its book's. The book is left out where the toolbar has no room for all of it. */
function StoryWords({ manuscript, path = "", book: counted }: { readonly manuscript: string | undefined; readonly path: string | undefined; readonly book: BookWords | undefined }) {
  const words = useMemo(() => manuscript === undefined ? undefined : countWords(manuscript, path), [manuscript, path]);
  // A total of chapters none of which could be read would be 0, as if the book had been emptied.
  const book = counted === undefined || counted.unread === counted.chapters ? undefined : counted;
  if (words === undefined && book === undefined) return null;
  const rule = book === undefined ? WORD_COUNT_RULE
    : `${WORD_COUNT_RULE}。全书按已保存的 ${String(book.chapters - book.unread)} 章合计${book.unread === 0 ? "" : `，另有 ${String(book.unread)} 章读不出来，没有计入`}`;
  return <WorkbenchTooltip label={rule} opensOnClick><button type="button" className="oh-story-workspace-words">
    {words !== undefined && <span>{words.toLocaleString("zh-Hans-CN")} 字</span>}
    {book !== undefined && <span>全书 {book.words.toLocaleString("zh-Hans-CN")} 字{book.unread > 0 && `（${String(book.unread)} 章未计入）`}</span>}
  </button></WorkbenchTooltip>;
}

/** What every workbench toolbar offers. */
export interface WorkbenchToolbarActions {
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly onWorkbench: (mode: WorkbenchMode) => void;
  readonly onSettings: () => void;
  readonly onRefresh: () => void;
  readonly onCollapse: () => void;
}

const NARROW_NAMES = { story: "小说", drama: "短剧", game: "游戏", video: "视频" } as const;

/**
/**
 * Pressed-state toggles, not tabs: the conversation pane is DSH's Chat, which the plugin neither
 * owns nor relabels, so it cannot be a tabpanel of a plugin tablist. With `drama` it also takes the
 * place of the toolbar's 制作/文稿, which would repeat 制作 one row below. Beside Chat only the way
 * back to the pane the creator left is offered, because DSH's own tab above already says 对话; it is
 * the element that was pressed to get there, so the keyboard stays on it.
 */
export function CompactPaneSwitch({ workbench, compactPane, studioId, onPane, drama }: {
  readonly workbench: WorkbenchMode;
  readonly compactPane: "studio" | "chat";
  readonly studioId: string;
  readonly onPane: (pane: "studio" | "chat") => void;
  readonly drama?: { readonly pane: WorkbenchMemory["dramaPane"]; readonly onPane: (pane: WorkbenchMemory["dramaPane"]) => void } | undefined;
}) {
  const views = drama === undefined ? ["studio"] as const : ["canvas", "documents"] as const;
  const shown = drama?.pane ?? "studio";
  const name = (view: typeof shown): string => view === "documents" || workbench === "story" ? "文稿" : "制作";
  return <div className="oh-game-mobile-switcher" role="group" aria-label={`窄屏${NARROW_NAMES[workbench]}工作台`} data-panes={views.length + 1}>
    {compactPane === "studio" && views.map((view) => <button type="button" key={view} aria-controls={studioId} aria-pressed={shown === view} onClick={() => { if (view === "studio") onPane(view); else drama?.onPane(view); }}>{name(view)}</button>)}
    {compactPane === "studio"
      ? <button type="button" key="chat" aria-pressed={false} onClick={() => { onPane("chat"); }}>对话</button>
      : <button type="button" key="chat" aria-controls={studioId} onClick={() => { onPane("studio"); }}><ArrowLeftIcon size={14} />回到{name(shown)}</button>}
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
  return <header className="oh-workbench-toolbar oh-drama-workspace-toolbar">
    <div className="oh-toolbar-lead oh-drama-workspace-brand"><WorkbenchModeTabs className="oh-story-mode-tabs" current="drama" modes={workbenchModes} onSelect={onWorkbench} /><WorkbenchSettingsButton onClick={onSettings} /></div>
    {episodes.length > 0 && <div className="oh-toolbar-picker oh-drama-episode-picker"><WorkbenchSelect ariaLabel="选择短剧剧集" value={episode ?? ""} options={episodeLabels(episodes)} onChange={onEpisode} /></div>}
    {hasFiles && <div className="oh-drama-workspace-views" role="tablist" aria-label="短剧工作区">{(["canvas", "documents"] as const).map((pane) => <button type="button" role="tab" key={pane} id={`${panelId}-${pane}`} aria-controls={panelId} aria-selected={dramaPane === pane} tabIndex={dramaPane === pane ? 0 : -1} onKeyDown={(event) => { handleTabKey(event, ["canvas", "documents"] as const, dramaPane, onPane); }} onClick={() => { onPane(pane); }}>{pane === "canvas" ? "制作" : "文稿"}</button>)}</div>}
    <div className="oh-toolbar-actions oh-drama-workspace-actions">{(hasFiles || treeOpen) && <WorkbenchTooltip label={treeOpen ? "收起目录" : "展开目录"}><button type="button" className="oh-toolbar-fold oh-drama-files-toggle" aria-label="目录" aria-expanded={treeOpen} onClick={toggleTree}><SidebarIcon size={15} /><span>目录</span></button></WorkbenchTooltip>}<WorkbenchTooltip label={dramaChatOpen ? "收起对话栏" : "展开对话栏"}><button type="button" className="oh-toolbar-fold oh-drama-chat-toggle" aria-label="对话" aria-expanded={dramaChatOpen} onClick={toggleDramaChat}><PanelRightIcon size={15} /><span>对话</span></button></WorkbenchTooltip><WorkbenchTooltip label="刷新项目文件"><button type="button" className="oh-workbench-icon-btn" aria-label="刷新项目文件" onClick={onRefresh}><RefreshIcon /></button></WorkbenchTooltip><WorkbenchTooltip label="收起创作工作台"><button type="button" className="oh-workbench-icon-btn" aria-label="收起创作工作台" onClick={onCollapse}><CloseIcon /></button></WorkbenchTooltip></div>
  </header>;
}

export function StoryToolbar({ workbenchModes, onWorkbench, onSettings, onRefresh, onCollapse, manuscript, manuscriptPath, bookWords, hasFiles, panes: { treeOpen, storyChatOpen, toggleTree, toggleStoryChat } }: WorkbenchToolbarActions & {
  /** The text whose words the toolbar counts. */
  readonly manuscript: string | undefined;
  readonly manuscriptPath: string | undefined;
  /** The length of the book the document belongs to. */
  readonly bookWords: BookWords | undefined;
  readonly hasFiles: boolean;
  readonly panes: WorkbenchPanes;
}) {
  return <header className="oh-workbench-toolbar oh-story-workspace-toolbar">
    <div className="oh-toolbar-lead oh-story-workspace-brand"><WorkbenchModeTabs className="oh-story-mode-tabs" current="story" modes={workbenchModes} onSelect={onWorkbench} /><WorkbenchSettingsButton onClick={onSettings} /></div>
    <div className="oh-story-workspace-meta"><StoryWords manuscript={manuscript} path={manuscriptPath} book={bookWords} /></div>
    <div className="oh-toolbar-actions oh-story-workspace-actions">
      {hasFiles && <WorkbenchTooltip label={treeOpen ? "收起目录" : "展开目录"}><button type="button" className="oh-toolbar-fold oh-story-files-toggle" aria-label="目录" aria-expanded={treeOpen} onClick={toggleTree}><SidebarIcon size={15} /><span>目录</span></button></WorkbenchTooltip>}
      <WorkbenchTooltip label={storyChatOpen ? "收起对话栏" : "展开对话栏"}><button type="button" className="oh-toolbar-fold oh-story-chat-toggle" aria-label="对话" aria-expanded={storyChatOpen} onClick={toggleStoryChat}><PanelRightIcon size={15} /><span>对话</span></button></WorkbenchTooltip>
      <WorkbenchTooltip label="刷新项目文件"><button type="button" className="oh-workbench-icon-btn" aria-label="刷新项目文件" onClick={onRefresh}><RefreshIcon /></button></WorkbenchTooltip>
      <WorkbenchTooltip label="收起创作工作台"><button type="button" className="oh-workbench-icon-btn oh-workbench-collapse" aria-label="收起创作工作台" onClick={onCollapse}><CloseIcon /></button></WorkbenchTooltip>
    </div>
  </header>;
}
