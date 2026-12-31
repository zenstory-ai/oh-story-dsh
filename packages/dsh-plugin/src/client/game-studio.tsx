import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CREATIVE_STARTERS } from "./creative-starters.js";
import type { WorkbenchMode } from "./file-activity.js";
import { gameCreativeDocuments } from "./game-canvas-model.js";
import { GameDocuments, type GameDocumentEditor } from "./game-documents.js";
import { GamePreview } from "./game-preview.js";
import type { GameWorkspaceTab } from "./game-workspace-types.js";
import { useProjectInWork } from "./use-project-in-work.js";
import type { WorkspacePayload } from "./use-workspace.js";
import { CloseIcon, PanelRightIcon, RefreshIcon } from "./workbench-icons.js";
import { TruncatedBanner } from "./workbench-limits.js";
import { WorkbenchModeTabs } from "./workbench-mode-tabs.js";
import { WorkbenchSelect } from "./workbench-select.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { WorkbenchSettingsButton } from "./workbench-settings-panel.js";
import { GameCreateEmpty } from "./workbench-states.js";
import { handleTabKey } from "./workbench-ui.js";

export function GameStudio({ workspace, notices, building, sessionRunning = false, gameTab, gameProjectId, hidden, onGameTab, onGameProject, paneId, onWorkbench, workbenchModes, onWorkbenchSettings, onCollapse, onRefresh, fileReadError, onRetryRead, resolveImageSrc, justSaved, editor, chatOpen, onChatOpen, onContinueInChat }: {
  readonly workspace: WorkspacePayload;
  readonly notices?: ReactNode;
  readonly building: boolean;
  readonly sessionRunning?: boolean | undefined;
  readonly gameTab: GameWorkspaceTab;
  readonly gameProjectId: string | undefined;
  readonly hidden: boolean;
  readonly onGameTab: (tab: GameWorkspaceTab) => void;
  readonly onGameProject: (id: string) => void;
  readonly paneId: string;
  readonly onWorkbench: (mode: WorkbenchMode) => void;
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly onWorkbenchSettings: () => void;
  readonly onCollapse: () => void;
  readonly onRefresh: () => void;
  readonly fileReadError?: string | null | undefined;
  readonly onRetryRead?: (() => void) | undefined;
  readonly resolveImageSrc?: ((src: string, basePath?: string) => string | undefined) | undefined;
  readonly justSaved?: boolean | undefined;
  readonly editor: GameDocumentEditor;
  readonly chatOpen: boolean;
  readonly onChatOpen: (open: boolean) => void;
  readonly onContinueInChat: (prompt: string) => void;
}) {
  const project = gameProjectId === "" ? undefined : workspace.games.find((item) => item.id === gameProjectId) ?? workspace.games[0];
  const knownGameIds = useRef<ReadonlySet<string>>(new Set(workspace.games.map((item) => item.id)));
  const studioRef = useRef<HTMLElement>(null);
  const tabsId = useId();
  const effectiveTab: "preview" | "design" = gameTab === "design" ? "design" : "preview";
  useLayoutEffect(() => {
    const studio = studioRef.current;
    if (studio === null) return;
    const measure = () => {
      // The document list no longer fits beside the text.
      studio.toggleAttribute("data-oh-game-compact", studio.clientWidth <= 580);
      // The workbench tabs no longer fit beside the 制作/对话 switch.
      studio.toggleAttribute("data-oh-game-narrow", studio.clientWidth <= 340);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(studio);
    return () => { observer.disconnect(); };
  }, []);
  useEffect(() => {
    const currentIds = new Set(workspace.games.map((item) => item.id));
    if (gameProjectId === "") {
      const created = workspace.games.find((item) => !knownGameIds.current.has(item.id));
      if (created !== undefined) onGameProject(created.id);
    }
    knownGameIds.current = currentIds;
  }, [gameProjectId, onGameProject, workspace.games]);
  useEffect(() => { if (project !== undefined && project.id !== gameProjectId) onGameProject(project.id); }, [gameProjectId, onGameProject, project]);
  useEffect(() => {
    if (hidden || project === undefined || effectiveTab !== "design" || editor.selected?.startsWith(`${project.root}/`) === true) return;
    const first = gameCreativeDocuments(project, workspace.files)[0]?.path;
    if (first !== undefined) editor.onSelect(first);
  }, [editor.selected, effectiveTab, hidden, project?.id, workspace.files]);
  const selectTab = (tab: "preview" | "design") => {
    onGameTab(tab);
    if (tab === "design" && project !== undefined && editor.selected?.startsWith(`${project.root}/`) !== true) {
      const first = gameCreativeDocuments(project, workspace.files)[0]?.path;
      if (first !== undefined) editor.onSelect(first);
    }
  };
  // A game that becomes playable behind 文稿 says so; opening 试玩 or an already playable project does not.
  const [playability, setPlayability] = useState({ id: project?.id, ready: project?.previewReady === true, news: false });
  const previewOpen = !hidden && effectiveTab === "preview";
  const ready = project?.previewReady === true;
  const news = playability.id === project?.id && !previewOpen && (playability.news || (ready && !playability.ready));
  if (playability.id !== project?.id || playability.ready !== ready || playability.news !== news) setPlayability({ id: project?.id, ready, news });
  // The line stays while the Session works on the game: with every single write it would move the text being read.
  const making = useProjectInWork(project?.id, project?.previewVersion ?? "", building, sessionRunning);
  const tabLabels = { preview: "试玩", design: "文稿" } as const;
  const tabs = ["preview", "design"] as const;
  return <main ref={studioRef} id={paneId} className="oh-game-studio" hidden={hidden}>
    <header className="oh-workbench-toolbar oh-game-toolbar">
      <div className="oh-workbench-cluster oh-toolbar-lead"><WorkbenchModeTabs className="oh-game-mode-tabs" current="game" modes={workbenchModes} onSelect={onWorkbench} /><WorkbenchSettingsButton onClick={onWorkbenchSettings} /></div>
      {workspace.games.length > 0 && <div className="oh-game-project oh-toolbar-picker"><span>游戏项目</span><WorkbenchSelect ariaLabel="游戏项目；切换将重新载入试玩" value={project?.id ?? ""} placeholder="新建游戏想法" options={[{ value: "", label: "新建游戏想法" }]} groups={[{ label: "我的项目", options: workspace.games.map((item) => ({ value: item.id, label: item.title })) }]} onChange={onGameProject} /></div>}
      {project !== undefined && <div className="oh-game-tabs" role="tablist" aria-label="游戏工作台">{tabs.map((tab) => <button key={tab} type="button" role="tab" tabIndex={effectiveTab === tab ? 0 : -1} aria-selected={effectiveTab === tab} id={`${tabsId}-${tab}-tab`} aria-controls={`${tabsId}-${tab}-panel`} onKeyDown={(event) => { handleTabKey(event, tabs, effectiveTab, selectTab); }} onClick={() => { selectTab(tab); }}>{tabLabels[tab]}</button>)}</div>}
      <div className="oh-toolbar-actions oh-game-toolbar-actions"><WorkbenchTooltip label={chatOpen ? "收起对话栏" : "展开对话栏"}><button type="button" className="oh-toolbar-fold oh-game-chat-toggle" aria-label="对话" aria-expanded={chatOpen} onClick={() => { onChatOpen(!chatOpen); }}><PanelRightIcon size={15} /><span>对话</span></button></WorkbenchTooltip><WorkbenchTooltip label="刷新游戏项目"><button type="button" className="oh-workbench-icon-btn" aria-label="刷新游戏项目" onClick={onRefresh}><RefreshIcon /></button></WorkbenchTooltip><WorkbenchTooltip label="收起创作工作台"><button className="oh-workbench-collapse oh-workbench-icon-btn" type="button" aria-label="收起创作工作台" onClick={onCollapse}><CloseIcon /></button></WorkbenchTooltip></div>
    </header>
    {notices}
    {workspace.truncated === true && <TruncatedBanner limit={workspace.fileLimit} />}
    {news && ready && <div className="oh-game-new-version" role="status"><p><strong>可以试玩了</strong><span>{sessionRunning ? "AI 还在继续完善，你可以先玩。" : "第一版已经做好。"}</span></p><button type="button" onClick={() => { selectTab("preview"); }}>去试玩</button></div>}
    {making && effectiveTab === "design" && !news && <p className="oh-game-making" role="status">● 正在制作画面与玩法</p>}
    {project === undefined ? <GameCreateEmpty onStart={() => { onContinueInChat(CREATIVE_STARTERS.game); }} />
      : <div className="oh-game-panels">
        <div className="oh-game-panel oh-game-play-panel" role="tabpanel" id={`${tabsId}-preview-panel`} aria-labelledby={`${tabsId}-preview-tab`} hidden={effectiveTab !== "preview"}>
          <GamePreview key={project.id} project={project} building={building} sessionRunning={sessionRunning} visible={previewOpen} onDiscuss={onContinueInChat} />
        </div>
        <div className="oh-game-panel" role="tabpanel" id={`${tabsId}-design-panel`} aria-labelledby={`${tabsId}-design-tab`} hidden={effectiveTab !== "design"}>{!hidden && effectiveTab === "design" && <GameDocuments project={project} files={workspace.files} editor={editor} onChat={onContinueInChat} fileReadError={fileReadError} onRetryRead={onRetryRead} resolveImageSrc={resolveImageSrc} justSaved={justSaved} />}</div>
      </div>}
  </main>;
}
