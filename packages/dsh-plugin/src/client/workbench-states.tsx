import type { ReactNode } from "react";
import type { HostText } from "../host-text.js";
import { isManuscriptPath } from "../manuscript.js";
import { importChaptersStarter } from "./creative-starters.js";
import { useI18n, type PlainKey, type UiText } from "./i18n.js";
import type { WorkspaceFailure, WorkspacePayload } from "./use-workspace.js";
import { ToolbarButtons } from "./toolbar-buttons.js";
import { BookSparkIcon, ClapperIcon, GameSparkIcon } from "./workbench-icons.js";
import { WorkbenchModeTabs } from "./workbench-mode-tabs.js";
import { WorkbenchNotice } from "./workbench-notice.js";
import { WorkbenchSettingsButton } from "./workbench-settings-panel.js";
import type { WorkbenchToolbarActions } from "./workbench-toolbars.js";

/** Project files the plugin could not parse, above whatever still shows. */
export function MetadataWarnings({ messages }: { readonly messages: readonly HostText[] | undefined }) {
  const { text } = useI18n();
  return messages?.map((message) => <div className="oh-story-warning" key={message.zh} role="status">{text(message)}</div>);
}

/** A workspace request that failed. `stale`: the last listing is still on screen. */
export function WorkspaceFailureNotice({ failure, stale, busy, onRetry }: {
  readonly failure: WorkspaceFailure;
  readonly stale: boolean;
  readonly busy: boolean;
  readonly onRetry: () => void;
}) {
  const { t, text } = useI18n();
  if (failure.unavailable !== undefined) return <WorkbenchNotice message={text(failure.unavailable)} />;
  return <WorkbenchNotice
    message={t(stale ? "shell.work.stale" : "shell.work.unreadable")}
    action={{ label: t("shared.retry"), onAction: onRetry, busy }}
    details={text(failure.detail)}
  />;
}

function Skeleton({ rows }: { readonly rows: number }) {
  return <div className="oh-workbench-skeleton" aria-hidden="true">{Array.from({ length: rows }, (_, index) => <i key={index} />)}</div>;
}

/** The project tree's place while the workspace is being read. */
export function TreeOpening() {
  const { t } = useI18n();
  return <aside className="oh-story-tree" aria-hidden="true"><div className="oh-tree-bar"><span>{t("shell.tree")}</span></div><Skeleton rows={7} /></aside>;
}

/** The work's place before its workspace is read, or when it cannot be. */
export function WorkspacePending({ failure, busy, onRetry }: {
  readonly failure: WorkspaceFailure | undefined;
  readonly busy: boolean;
  readonly onRetry: () => void;
}) {
  const { t } = useI18n();
  return failure === undefined
    ? <div className="oh-workbench-opening"><p role="status">{t("shell.work.opening")}</p><Skeleton rows={9} /></div>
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
  const { t } = useI18n();
  return <main id={id} className={classes.studio} data-oh-chat-open={chatOpen}>
    <header className={`oh-workbench-toolbar ${classes.toolbar}`}>
      <div className="oh-workbench-cluster oh-toolbar-lead"><WorkbenchModeTabs className={classes.tabs} current={workbench} modes={workbenchModes} onSelect={onWorkbench} /><WorkbenchSettingsButton onClick={onSettings} /></div>
      <div className={`oh-toolbar-actions ${classes.actions}`}>
        <ToolbarButtons chatClass={classes.chat} chatOpen={chatOpen} onChatOpen={onChatOpen} refreshLabel={t(workbench === "game" ? "game.refresh" : "video.refresh")} onRefresh={onRefresh} onCollapse={onCollapse} />
      </div>
    </header>
    {children}
  </main>;
}

/** An episode whose documents are still being read, or cannot be. */
export function EpisodePending({ error, onRefresh }: { readonly error: UiText | undefined; readonly onRefresh: () => void }) {
  const { t, text } = useI18n();
  return error !== undefined
    ? <div className="oh-workbench-failed"><WorkbenchNotice message={t("shell.episode.unreadable")} action={{ label: t("shared.reread"), onAction: onRefresh }} details={text(error)} /></div>
    : <div className="oh-story-empty oh-loading-state" role="status">{t("shell.episode.opening")}</div>;
}

/** A selected document that is still being read, or cannot be. `error` is the technical reason. */
export function DocumentPending({ error, onRetry }: { readonly error: UiText | undefined; readonly onRetry: () => void }) {
  const { t, text } = useI18n();
  return error !== undefined
    ? <div className="oh-workbench-failed"><WorkbenchNotice message={t("shell.document.unreadable")} action={{ label: t("shared.reread"), onAction: onRetry }} details={text(error)} /></div>
    : <div className="oh-story-empty oh-loading-state" role="status">{t("shell.document.opening")}</div>;
}

/** Chapters lying in the workspace root of a novel without 正文: the tree cannot show them, so say where they are. */
export function LooseChaptersNotice({ workspace, onTakeOver }: { readonly workspace: WorkspacePayload | undefined; readonly onTakeOver: (prompt: string) => void }) {
  const i18n = useI18n();
  const count = workspace?.looseChapters ?? 0;
  if (workspace === undefined || count === 0 || workspace.files.some((file) => isManuscriptPath(file.path))) return null;
  return <WorkbenchNotice
    role="status"
    message={i18n.plural("shell.looseChapters", count)}
    action={{ label: i18n.t("shell.takeOver"), onAction: () => { onTakeOver(importChaptersStarter(i18n, count)); } }}
  />;
}

const CREATE_EMPTY: Readonly<Record<"story" | "drama", { readonly icon: ReactNode; readonly title: PlainKey; readonly text: PlainKey; readonly action: PlainKey }>> = {
  story: { icon: <BookSparkIcon size={22} />, title: "shell.create.story.title", text: "shell.create.story.text", action: "shell.create.story.action" },
  drama: { icon: <ClapperIcon size={22} />, title: "shell.create.drama.title", text: "shell.create.drama.text", action: "shell.create.drama.action" }
};

/** The story or drama workbench of a workspace without work for it. */
export function CreateEmpty({ workbench, onStart }: { readonly workbench: keyof typeof CREATE_EMPTY; readonly onStart: () => void }) {
  const { t } = useI18n();
  const { icon, title, text, action } = CREATE_EMPTY[workbench];
  return <div className="oh-story-create-empty">
    <span className="oh-story-create-icon" aria-hidden="true">{icon}</span>
    <h2>{t(title)}</h2>
    <p>{t(text)}</p>
    <button type="button" className="oh-story-create-primary" onClick={onStart}>{t(action)}</button>
  </div>;
}

/** In place of that invitation while the Agent works and has written nothing yet but its own records. */
export function FirstDocumentPending() {
  const { t } = useI18n();
  return <div className="oh-story-empty oh-loading-state" role="status">{t("shell.work.first")}</div>;
}

export function GameCreateEmpty({ onStart }: { readonly onStart: () => void }) {
  const { t } = useI18n();
  return <div className="oh-game-create-empty"><span className="oh-game-create-icon" aria-hidden="true"><GameSparkIcon size={22} /></span><h2>{t("game.create.title")}</h2><p>{t("game.create.text")}</p><button type="button" className="oh-game-primary" onClick={onStart}>{t("game.create.action")}</button></div>;
}
