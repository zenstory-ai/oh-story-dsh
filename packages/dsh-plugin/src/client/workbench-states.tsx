import type { ReactNode } from "react";
import { isManuscriptPath } from "../manuscript.js";
import { importChaptersStarter } from "./creative-starters.js";
import type { WorkspaceFailure, WorkspacePayload } from "./use-workspace.js";
import { BookSparkIcon, ClapperIcon, CloseIcon, GameSparkIcon, PanelRightIcon, RefreshIcon } from "./workbench-icons.js";
import { WorkbenchModeTabs } from "./workbench-mode-tabs.js";
import { WorkbenchNotice } from "./workbench-notice.js";
import { WorkbenchSettingsButton } from "./workbench-settings-panel.js";
import type { WorkbenchToolbarActions } from "./workbench-toolbars.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

/** Project files the plugin could not parse, above whatever still shows. */
export function MetadataWarnings({ messages }: { readonly messages: readonly string[] | undefined }) {
  return messages?.map((message) => <div className="oh-story-warning" key={message} role="status">{message}</div>);
}

/** A workspace request that failed. `stale`: the last listing is still on screen. */
export function WorkspaceFailureNotice({ failure, stale, busy, onRetry }: {
  readonly failure: WorkspaceFailure;
  readonly stale: boolean;
  readonly busy: boolean;
  readonly onRetry: () => void;
}) {
  if (failure.unavailable !== undefined) return <WorkbenchNotice message={failure.unavailable} />;
  return <WorkbenchNotice
    message={stale ? "作品没能刷新，先显示上次读到的内容" : "暂时读不到作品，文件还在你的文件夹里"}
    action={{ label: "重试", onAction: onRetry, busy }}
    details={failure.detail}
  />;
}

function Skeleton({ rows }: { readonly rows: number }) {
  return <div className="oh-workbench-skeleton" aria-hidden="true">{Array.from({ length: rows }, (_, index) => <i key={index} />)}</div>;
}

/** The project tree's place while the workspace is being read. */
export function TreeOpening() {
  return <aside className="oh-story-tree" aria-hidden="true"><div className="oh-tree-bar"><span>目录</span></div><Skeleton rows={7} /></aside>;
}

/** The work's place before its workspace is read, or when it cannot be. */
export function WorkspacePending({ failure, busy, onRetry }: {
  readonly failure: WorkspaceFailure | undefined;
  readonly busy: boolean;
  readonly onRetry: () => void;
}) {
  return failure === undefined
    ? <div className="oh-workbench-opening"><p role="status">正在打开作品…</p><Skeleton rows={9} /></div>
    : <div className="oh-workbench-failed"><WorkspaceFailureNotice failure={failure} stale={false} busy={busy} onRetry={onRetry} /></div>;
}

const STUDIO_CLASSES = {
  game: { studio: "oh-game-studio", toolbar: "oh-game-toolbar", tabs: "oh-game-mode-tabs", actions: "oh-game-toolbar-actions", chat: "oh-game-chat-toggle" },
  video: { studio: "oh-video-studio", toolbar: "oh-video-toolbar", tabs: "oh-video-mode-tabs", actions: "oh-video-workspace-actions", chat: "oh-video-chat-toggle" }
} as const;

/** The game or video studio without its workspace: the toolbar still switches, retries and closes. */
export function StudioPending({ workbench, id, workbenchModes, onWorkbench, onSettings, onRefresh, onCollapse, chatOpen, onChatOpen, children }: WorkbenchToolbarActions & {
  readonly workbench: "game" | "video";
  readonly id: string;
  readonly chatOpen: boolean;
  readonly onChatOpen: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const classes = STUDIO_CLASSES[workbench];
  const refreshLabel = workbench === "game" ? "刷新游戏项目" : "刷新视频项目";
  return <main id={id} className={classes.studio} data-oh-chat-open={chatOpen}>
    <header className={`oh-workbench-toolbar ${classes.toolbar}`}>
      <div className="oh-workbench-cluster oh-toolbar-lead"><WorkbenchModeTabs className={classes.tabs} current={workbench} modes={workbenchModes} onSelect={onWorkbench} /><WorkbenchSettingsButton onClick={onSettings} /></div>
      <div className={`oh-toolbar-actions ${classes.actions}`}>
        <WorkbenchTooltip label={chatOpen ? "收起对话栏" : "展开对话栏"}><button type="button" className={`oh-toolbar-fold ${classes.chat}`} aria-label="对话" aria-expanded={chatOpen} onClick={() => { onChatOpen(!chatOpen); }}><PanelRightIcon size={15} /><span>对话</span></button></WorkbenchTooltip>
        <WorkbenchTooltip label={refreshLabel}><button type="button" className="oh-workbench-icon-btn" aria-label={refreshLabel} onClick={onRefresh}><RefreshIcon /></button></WorkbenchTooltip>
        <WorkbenchTooltip label="收起创作工作台"><button type="button" className="oh-workbench-collapse oh-workbench-icon-btn" aria-label="收起创作工作台" onClick={onCollapse}><CloseIcon /></button></WorkbenchTooltip>
      </div>
    </header>
    {children}
  </main>;
}

/** An episode whose documents are still being read, or cannot be. */
export function EpisodePending({ error, onRefresh }: { readonly error: string | undefined; readonly onRefresh: () => void }) {
  return error !== undefined
    ? <div className="oh-workbench-failed"><WorkbenchNotice message="暂时读不到本集文稿" action={{ label: "重新读取", onAction: onRefresh }} details={error} /></div>
    : <div className="oh-story-empty oh-loading-state" role="status">正在整理本集概况…</div>;
}

/** A selected document that is still being read, or cannot be. `error` is the technical reason. */
export function DocumentPending({ error, onRetry }: { readonly error: string | undefined; readonly onRetry: () => void }) {
  return error !== undefined
    ? <div className="oh-workbench-failed"><WorkbenchNotice message="这个文件暂时打不开" action={{ label: "重新读取", onAction: onRetry }} details={error} /></div>
    : <div className="oh-story-empty oh-loading-state" role="status">正在打开…</div>;
}

/** Chapters lying in the workspace root of a novel without 正文: the tree cannot show them, so say where they are. */
export function LooseChaptersNotice({ workspace, onTakeOver }: { readonly workspace: WorkspacePayload | undefined; readonly onTakeOver: (prompt: string) => void }) {
  const count = workspace?.looseChapters ?? 0;
  if (workspace === undefined || count === 0 || workspace.files.some((file) => isManuscriptPath(file.path))) return null;
  return <WorkbenchNotice
    role="status"
    message={`文件夹里有 ${String(count)} 个章节文件还没收进「正文」，目录里看不到`}
    action={{ label: "让 AI 接管", onAction: () => { onTakeOver(importChaptersStarter(count)); } }}
  />;
}

const CREATE_EMPTY = {
  story: { icon: <BookSparkIcon size={22} />, title: "开始一部新作品", text: "聊聊想写的故事，大纲与正文会在这里展开。", action: "和 AI 聊聊新故事" },
  drama: { icon: <ClapperIcon size={22} />, title: "从第一集开始创作", text: "聊聊想拍的故事，人物、分镜和成片会在这里展开。", action: "和 AI 讨论第一集" }
} as const;

/** The story or drama workbench of a workspace without work for it. */
export function CreateEmpty({ workbench, onStart }: { readonly workbench: keyof typeof CREATE_EMPTY; readonly onStart: () => void }) {
  const { icon, title, text, action } = CREATE_EMPTY[workbench];
  return <div className="oh-story-create-empty">
    <span className="oh-story-create-icon" aria-hidden="true">{icon}</span>
    <h2>{title}</h2>
    <p>{text}</p>
    <button type="button" className="oh-story-create-primary" onClick={onStart}>{action}</button>
  </div>;
}

export function GameCreateEmpty({ onStart }: { readonly onStart: () => void }) {
  return <div className="oh-game-create-empty"><span className="oh-game-create-icon" aria-hidden="true"><GameSparkIcon size={22} /></span><h2>把故事做成可玩的世界</h2><p>聊聊题材或想法，直接开始做试玩。</p><button type="button" className="oh-game-primary" onClick={onStart}>和 AI 讨论游戏想法</button></div>;
}
