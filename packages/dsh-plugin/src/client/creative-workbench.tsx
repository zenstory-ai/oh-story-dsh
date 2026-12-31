import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ProductionIntentEntry } from "../production-intent.js";
import type { MediaRun } from "./background-work.js";
import { useAgentActivity, useAgentFollow, useDocumentMode, type AgentWrites } from "./agent-follow.js";
import { AgentWritingStrip } from "./agent-writing-strip.js";
import { fileMention } from "./chat-context.js";
import { ChatDiscussionFallback, useChatDiscussion } from "./chat-discussion.js";
import { useClientRuntime } from "./client-runtime.js";
import { useDocumentBuffers, useDocumentLoading } from "./document-buffers.js";
import { ChapterNav, DocumentContent, documentFormat, TrackingGuard, useDocumentPaneState } from "./document-content.js";
import { DocumentHeader, DocumentNotices, readingModes } from "./document-header.js";
import { useDocumentSave } from "./document-save.js";
import { DramaEpisodePane } from "./drama-episode-pane.js";
import { episodeDirectoryForPath, episodeDocumentToReveal, type DramaDocumentTarget } from "./drama-production.js";
import { preferredWorkbenchFile, workbenchModeForPath, type WorkbenchMode } from "./file-activity.js";
import { documentTitle } from "./file-tree.js";
import { usePathSet } from "./file-tree-view.js";
import { gameCreativeDocuments } from "./game-canvas-model.js";
import type { GameDocumentEditor } from "./game-documents.js";
import { GameStudio } from "./game-studio.js";
import { editedContent, isHumanDraft } from "./game-workspace-types.js";
import { useProductionIntents } from "./production-intents.js";
import type { ProductionQueueEntry } from "./production-runtime.js";
import { SkillShadowBanner, useSkillShadows } from "./skill-shadow-banner.js";
import { dramaDiscussionPrompt, useDramaEpisode } from "./use-drama-episode.js";
import { useReadingPosition } from "./use-reading-position.js";
import type { WorkspacePayload } from "./use-workspace.js";
import { VideoStudio } from "./video-studio.js";
import { videoCreativeDocuments } from "./video-workspace-model.js";
import { WorkbenchErrorBoundary } from "./workbench-error-boundary.js";
import { useFileGroups, WorkbenchFileTree } from "./workbench-file-tree.js";
import { WorkbenchLauncher } from "./workbench-launcher.js";
import { TruncatedBanner } from "./workbench-limits.js";
import type { WorkbenchMemory, WorkbenchSlotProps } from "./workbench-memory.js";
import { useFallbackSelection, useOfficialFileLinks, useWorkbenchNavigation, useWorkbenchTabFocus } from "./workbench-navigation.js";
import { useDirectoryDrawerDismissal, useWorkbenchPanes } from "./workbench-panes.js";
import type { WorkbenchPreference } from "./workbench-presence.js";
import { resolveVisibleWorkbench } from "./workbench-settings.js";
import { WorkbenchSettingsPanel } from "./workbench-settings-panel.js";
import { useWorkbenchShortcuts } from "./workbench-shortcuts.js";
import { CreateEmpty, StudioPending, WorkspaceProblems } from "./workbench-states.js";
import { CompactPaneSwitch, DramaToolbar, StoryToolbar } from "./workbench-toolbars.js";
import { useImageSrc } from "./workspace-images.js";

/**
 * Joins the workbench's parts. The hooks below run in this order on purpose: several of their
 * effects write the selection in one commit, and the last write wins.
 */
export function CreativeWorkbench({
  sessionId, agentWrites, sessionRunning, mediaRuns, stopMediaRun, productionQueue, productionIntents, workspace, workbench, workbenchModes, error,
  workspaceLoading, reload, open, onOpenChange, compactLayout, creativeProject,
  sendProductionPrompt, focusProductionChat, cancelProduction, removeQueuedProduction, useContextMenu, useStore, actions
}: {
  readonly sessionId: string;
  readonly agentWrites: AgentWrites;
  readonly sessionRunning: boolean;
  readonly mediaRuns: readonly MediaRun[];
  readonly stopMediaRun: (jobId: string) => Promise<boolean>;
  readonly productionQueue: readonly ProductionQueueEntry[];
  readonly productionIntents: readonly ProductionIntentEntry[];
  readonly workspace: WorkspacePayload | undefined;
  readonly workbench: WorkbenchMode;
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly error: string | undefined;
  readonly workspaceLoading: boolean;
  readonly reload: () => void;
  readonly open: boolean;
  readonly onOpenChange: (preference: WorkbenchPreference) => void;
  readonly compactLayout: boolean;
  readonly creativeProject: boolean;
} & Partial<Pick<WorkbenchSlotProps, "useContextMenu">> & Pick<WorkbenchSlotProps, "useStore" | "actions" | "sendProductionPrompt" | "focusProductionChat" | "cancelProduction" | "removeQueuedProduction">) {
  const runtime = useClientRuntime();
  const skillShadows = useSkillShadows(sessionId, sessionRunning);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const selected = useStore((memory) => memory.selected);
  const editorMode = useStore((memory) => memory.editorMode);
  const expanded = useStore((memory) => memory.expanded);
  const gameTab = useStore((memory) => memory.gameTab);
  const gameProjectId = useStore((memory) => memory.gameProjectId);
  const videoTab = useStore((memory) => memory.videoTab);
  const videoProjectId = useStore((memory) => memory.videoProjectId);
  const videoCanvasByProject = useStore((memory) => memory.videoCanvas);
  const agent = useAgentActivity(agentWrites, workspace?.cwd);
  const { normalizedActivities, activityPaths, activityPath } = agent;
  const panes = useWorkbenchPanes({ workbench, compactLayout, useStore, actions });
  const { dramaPane, dramaCanvasActive, dramaChatCovers, dramaFilesOpen, storyDirectoryOpen } = panes;
  const documents = useDocumentBuffers(useStore, actions);
  const { buffers, retryReadFile } = documents;
  const documentState = useDocumentPaneState(selected);
  const discussion = useChatDiscussion(focusProductionChat);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshStarted, setRefreshStarted] = useState(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => { globalThis.clearTimeout(refreshTimer.current); }, []);

  const buffer = selected === undefined ? undefined : buffers[selected];
  const editorReady = buffer !== undefined && buffer.missing !== true;
  const selectedFile = workspace?.files.find((file) => file.path === selected);
  const selectedMedia = selectedFile?.kind === "media";
  const selectedReadError = selected === undefined ? undefined : documents.fileReadErrors[selected];
  const format = documentFormat(selected);
  const dirtyPaths = usePathSet(Object.entries(buffers).filter(([, value]) => isHumanDraft(value)).map(([path]) => path));
  const missingPaths = usePathSet(Object.entries(buffers).filter(([, value]) => value.missing === true).map(([path]) => path));
  const resolveImageSrc = useImageSrc({ sessionId, files: workspace?.files, selected });
  const activeGame = gameProjectId === "" ? undefined : workspace?.games.find((project) => project.id === gameProjectId) ?? workspace?.games[0];
  const gameDocuments = useMemo(() => activeGame === undefined ? [] : gameCreativeDocuments(activeGame, workspace?.files ?? []), [activeGame, workspace?.files]);
  const activeVideo = videoProjectId === "" ? undefined : workspace?.videos.find((project) => project.id === videoProjectId) ?? workspace?.videos[0];
  const videoDocuments = useMemo(() => activeVideo === undefined ? [] : videoCreativeDocuments(activeVideo), [activeVideo]);
  const episode = useDramaEpisode({ sessionId, workspace, workbench, selected, documents, useStore });
  const { episodeReadPaths, productionAvailable, episodeProduction } = episode;

  const keepTabFocus = useWorkbenchTabFocus(surfaceRef, workbench);
  const reading = useReadingPosition({ selected, buffer, editorMode, dramaCanvasActive });
  const { rememberEditorPosition } = reading;
  const navigation = useWorkbenchNavigation({ workspace, workbench, workbenchModes, selected, rememberEditorPosition, keepTabFocus, useStore, actions });
  const { expandPath, revealPath, modeSelection, initialWorkbenchFor } = navigation;
  useProductionIntents({ productionIntents, workspace, workbenchModes, initialWorkbenchFor, expandPath, useStore, actions });
  useDocumentMode({ agent, workbench, selected, selectedMedia, previewable: format.previewable, modeSelection, setEditorMode: actions.setEditorMode });
  useFallbackSelection({
    workspace, workspaceLoading, workbench, selected, buffers, activityPath,
    activeProjectRoot: workbench === "game" ? activeGame?.root : workbench === "video" ? activeVideo?.root : undefined,
    useStore, actions
  });
  const preloadPaths = useMemo(() => {
    if (workbench === "game") return gameDocuments.map((file) => file.path);
    if (workbench === "video") return videoDocuments.map((file) => file.path);
    return productionAvailable ? episodeReadPaths : [];
  }, [episodeReadPaths, gameDocuments, productionAvailable, videoDocuments, workbench]);
  useDocumentLoading(documents, {
    sessionId, workspace, workspaceLoading, sessionRunning, selected, selectedFile, preloadPaths, activityPaths,
    settledPath: agent.settledPath, rememberEditorPosition
  });
  useAgentFollow({ writes: agentWrites, agent, documents, cwd: workspace?.cwd, workbench, selected, expandPath, revealPath, reload, useStore, actions });
  useOfficialFileLinks({ surfaceRef, enabled: open && normalizedActivities.length === 0, workspace, compactLayout, revealPath, actions });
  const { savePath, savedPathNotice, resolveConflict, undoConflict } = useDocumentSave(documents, { sessionId, selected, reload, rememberEditorPosition });
  const studio = workbench === "game" || workbench === "video";
  const editing = workbench === "video" ? videoTab === "docs"
    : workbench === "game" ? gameTab === "design" && activeGame !== undefined
    : !dramaCanvasActive && editorMode !== "production";
  const modes = readingModes({ previewable: format.previewable, buffer, media: selectedMedia, showProduction: productionAvailable && workbench !== "drama" });
  const selectEditorMode = (next: WorkbenchMemory["editorMode"]): void => {
    if (next === "preview") rememberEditorPosition();
    if (workbench === "drama") actions.setDramaPane(next === "production" ? "canvas" : "documents");
    actions.setEditorMode(next);
  };
  useWorkbenchShortcuts({
    open, canOpen: creativeProject || error !== undefined, onOpenChange, workbench, panes, files: workspace?.files, selected, onSelect: revealPath,
    editing, buffersRef: documents.buffersRef, savePath,
    onToggleReading: editing && editorReady && (studio || modes.length > 0) ? () => { selectEditorMode(editorMode === "source" ? "preview" : "source"); } : undefined
  });
  const fileGroups = useFileGroups({ files: workspace?.files, workbench, activityPath, missingPaths });
  useDirectoryDrawerDismissal({ surfaceRef, workbench, compactLayout, panes, actions });

  // Latch first entry into the game workbench: before that the Studio must not mount, or every
  // session downloads and runs a game in a display:none iframe. Once mounted it
  // stays mounted so the running game survives later navigation.
  const openedGame = useRef(false);
  if (workbench === "game") openedGame.current = true;
  const gameStudioMounted = openedGame.current;
  const openedVideo = useRef(false);
  if (workbench === "video") openedVideo.current = true;
  const videoStudioMounted = openedVideo.current;
  const studioIds = useId();
  const gameBuilding = activeGame !== undefined && normalizedActivities.some(({ path }) => path.startsWith(`${activeGame.root}/build/`));
  const videoBuilding = activeVideo !== undefined && normalizedActivities.some(({ path }) => path.startsWith(`${activeVideo.root}/`));

  if (!open) {
    // Without creative work there is nothing to reveal, so the plugin leaves the
    // official conversation exactly as DSH renders it. A failed workspace request
    // still offers the way in, because that error is only readable inside the workbench.
    if (!creativeProject && error === undefined) return null;
    return <div ref={surfaceRef} className="oh-story-split-surface" data-open="false">
      <WorkbenchLauncher error={error} onOpen={() => { onOpenChange("open"); }} />
    </div>;
  }

  const collapse = (): void => { onOpenChange("closed"); };
  const openSettings = (): void => { setSettingsOpen(true); };
  const changeWorkbenchModes = (modes: readonly WorkbenchMode[]): void => {
    runtime.workbenchModes.set(workspace?.cwd, modes);
    const next = resolveVisibleWorkbench(workbench, modes);
    if (next !== workbench) navigation.selectWorkbench(next);
  };
  const closeWorkbenchSettings = (): void => {
    setSettingsOpen(false);
    globalThis.requestAnimationFrame(() => {
      const buttons = surfaceRef.current?.querySelectorAll<HTMLButtonElement>(".oh-workbench-settings-toggle");
      Array.from(buttons ?? []).find((button) => button.getClientRects().length > 0)?.focus();
    });
  };
  const refresh = (): void => {
    // Most refreshes settle within a frame or two; keep the icon turning long enough to be seen.
    globalThis.clearTimeout(refreshTimer.current);
    setRefreshStarted(true);
    refreshTimer.current = globalThis.setTimeout(() => { setRefreshStarted(false); }, 700);
    documents.retryPreload();
    if (selected !== undefined) retryReadFile(selected);
    reload();
  };
  const discuss = (mode: WorkbenchMode, prompt?: string, path?: string): void => {
    panes.openChat(mode);
    discussion.discuss(prompt, path === undefined || workspace === undefined ? undefined : fileMention(workspace.cwd, path));
  };
  const discussDrama = (targetId?: string, prompt?: string): void => { discuss("drama", prompt ?? dramaDiscussionPrompt(episode, targetId)); };
  /** 文稿 follows the episode picker. Unsaved edits stay in their own file's buffer. */
  const revealEpisodeDocument = (directory: string | undefined): void => {
    const path = episodeDocumentToReveal(workspace?.files ?? [], directory, selected);
    if (path !== undefined) revealPath(path);
  };
  const selectDramaEpisode = (directory: string): void => {
    actions.setDramaEpisode(directory);
    if (dramaPane === "documents") revealEpisodeDocument(directory);
  };
  const selectDramaPane = (pane: WorkbenchMemory["dramaPane"]): void => {
    if (compactLayout) actions.setDramaChatOpen(false);
    if (pane === "canvas") {
      rememberEditorPosition();
      if (dramaPane === "canvas" && !dramaChatCovers) actions.setProductionSection("overview");
      actions.setDramaPane("canvas");
      actions.setDramaFilesOpen(false);
    } else {
      if (dramaPane !== "documents") revealEpisodeDocument(episode.episodeDirectory);
      actions.setDramaPane("documents");
      actions.setDramaFilesOpen(!compactLayout);
      if (editorMode === "production") actions.setEditorMode("preview");
    }
  };
  const navigateProductionTarget = (target: DramaDocumentTarget): void => {
    // Offsets refer to the last complete document, never the partial write.
    if (documents.buffersRef.current[target.path]?.source === "agent") return;
    actions.setDramaPane("documents");
    actions.setDramaFilesOpen(!compactLayout);
    const content = documents.buffersRef.current[target.path]?.content ?? "";
    const before = content.slice(0, target.offset).replaceAll("\r\n", "\n");
    const approximateScrollTop = Math.max(0, before.split(/\r?\n/u).length * 28 - 96);
    reading.editorPositions.current.set(target.path, { ratio: 0, scrollTop: approximateScrollTop, selectionStart: before.length, selectionEnd: before.length });
    modeSelection.current = target.path;
    revealPath(target.path);
    actions.setEditorMode("source");
  };
  const openDramaDocument = (path: string): void => {
    if (workbenchModeForPath(path) === "drama") {
      actions.setDramaPane("documents");
      if (compactLayout) actions.setDramaFilesOpen(false);
      actions.setDramaEpisode(episodeDirectoryForPath(path) ?? episode.episodeDirectory);
      if (editorMode === "production") actions.setEditorMode("preview");
    } else if (workbench === "story") {
      actions.setStoryFilesOpen(false);
    }
    revealPath(path);
  };
  const gameEditor: GameDocumentEditor = {
    selected, buffers: documents.buffers, mode: editorMode, textareaRef: reading.textareaRef, errors: documents.fileReadErrors,
    onSelect: revealPath, onMode: actions.setEditorMode, onSave: savePath, onConflict: resolveConflict, onUndoConflict: undoConflict,
    onDiscuss: (path, prompt) => { discuss(workbench, prompt, path); },
    onEdit: (path, content) => { documents.setBuffers((current) => {
      const existing = current[path];
      return existing === undefined || existing.source === "agent" ? current : { ...current, [path]: { ...existing, content: editedContent(existing.saved, content), source: "human", settled: undefined } };
    }); },
    onDiscard: (path) => { documents.setBuffers((current) => { const next = { ...current }; delete next[path]; return next; }); actions.setSelected(undefined); },
    onRememberPosition: rememberEditorPosition, onRetry: refresh
  };

  const studioId = `${studioIds}-studio-panel`;
  const videoStudioId = `${studioIds}-video-studio-panel`;
  const storyId = `${studioIds}-story-panel`;
  const panelId = `${studioIds}-document-panel`;
  const hasFiles = fileGroups.groups.length > 0;
  const storyEmpty = workbench === "story" && !hasFiles;
  const justSaved = buffer?.source === "disk" && buffer.saving !== true && savedPathNotice !== undefined && savedPathNotice === selected;
  const treeHidden = workbench === "drama" ? !dramaFilesOpen : storyEmpty || !storyDirectoryOpen;
  const headerHidden = dramaCanvasActive || selected === undefined;
  // 制作/文稿 and 预览/源码 switch the same area, so it is named by whichever of their tabs are on.
  const panelTabs = [workbench === "drama" && hasFiles && dramaPane, !headerHidden && modes.includes(editorMode) && editorMode]
    .flatMap((tab) => tab === false ? [] : [`${panelId}-${tab}`]);
  const showsProduction = dramaCanvasActive
    || (editorReady && !selectedMedia && editorMode === "production" && productionAvailable && episodeProduction !== undefined);
  const toolbar = { workbenchModes, onWorkbench: navigation.selectWorkbench, onSettings: openSettings, onRefresh: refresh, onCollapse: collapse };
  const createEmpty = workbench === "story"
    ? <CreateEmpty workbench="story" onStart={() => { discuss("story", "我想开始写一个新故事，先聊聊题材、主角和想写的感觉。"); }} />
    : <CreateEmpty workbench="drama" onStart={() => { discussDrama(); }} />;

  return <div ref={surfaceRef} className="oh-story-split-surface" data-open="true" data-refreshing={refreshStarted || undefined} data-workbench={workbench} data-empty-story={storyEmpty ? "true" : undefined} data-drama-pane={dramaPane} data-drama-files={dramaFilesOpen ? "open" : "closed"} data-drama-chat={panes.dramaChatOpen ? "open" : "closed"} data-story-chat={panes.storyChatOpen ? "open" : "closed"} data-story-files={panes.storyFilesOpen ? "open" : "closed"} data-story-sidebar={panes.storySidebarCollapsed ? "collapsed" : "open"}>
    <SkillShadowBanner key={sessionId} report={skillShadows} />
    {settingsOpen && <WorkbenchSettingsPanel modes={workbenchModes} onChange={changeWorkbenchModes} onClose={closeWorkbenchSettings} />}
    {panes.chatVisible && <ChatDiscussionFallback discussion={discussion} />}
    {workbench !== "drama" && <CompactPaneSwitch workbench={workbench} compactPane={panes.compactPane} studioId={workbench === "game" ? studioId : workbench === "video" ? videoStudioId : storyId} onPane={panes.selectCompactPane} />}
    {workbench === "game" && workspace === undefined && <StudioPending workbench="game" id={studioId} error={error} />}
    {workspace !== undefined && gameStudioMounted && <WorkbenchErrorBoundary label="游戏工作台" onCollapse={collapse}>
      <GameStudio
        workspace={workspace}
        workspaceError={error}
        building={gameBuilding}
        gameTab={gameTab}
        gameProjectId={gameProjectId}
        hidden={workbench !== "game"}
        onGameTab={(tab) => { actions.setGameTab(tab); actions.setGamePane("studio"); }}
        onGameProject={actions.setGameProjectId}
        paneId={studioId}
        onWorkbench={navigation.selectWorkbench}
        workbenchModes={workbenchModes}
        onWorkbenchSettings={openSettings}
        onCollapse={collapse}
        onRefresh={refresh}
        fileReadError={selectedReadError}
        onRetryRead={() => { if (selected !== undefined) retryReadFile(selected); }}
        resolveImageSrc={resolveImageSrc}
        justSaved={justSaved}
        editor={gameEditor}
        chatOpen={panes.gameChatOpen}
        onChatOpen={panes.setGameChatVisible}
        onContinueInChat={(prompt) => { discuss("game", prompt); }}
      />
    </WorkbenchErrorBoundary>}
    {workbench === "video" && workspace === undefined && <StudioPending workbench="video" id={videoStudioId} error={error} />}
    {workspace !== undefined && videoStudioMounted && <WorkbenchErrorBoundary label="视频工作台" onCollapse={collapse}>
      <VideoStudio
        sessionId={sessionId}
        projects={workspace.videos}
        files={workspace.files}
        editor={gameEditor}
        chatOpen={panes.videoChatOpen}
        onChatOpen={panes.setVideoChatVisible}
        onContinueInChat={(prompt) => { discuss("video", prompt); }}
        canvasByProject={videoCanvasByProject}
        onCanvasChange={(id, value) => { actions.setVideoCanvas((current) => ({ ...current, [id]: value })); }}
        running={videoBuilding}
        projectId={videoProjectId}
        tab={videoTab}
        hidden={workbench !== "video"}
        paneId={videoStudioId}
        onProject={actions.setVideoProjectId}
        onTab={actions.setVideoTab}
        onWorkbench={navigation.selectWorkbench}
        workbenchModes={workbenchModes}
        onWorkbenchSettings={openSettings}
        onCollapse={collapse}
        onRefresh={refresh}
        onCreateProject={() => { actions.setVideoProjectId(""); discuss("video", "我想新建一个视频解说项目，请先帮我确认目标画幅比例（3:4 / 9:16 / 16:9）、构图方式（cover / contain）与原片路径。"); }}
        fileReadError={selectedReadError}
        onRetryRead={() => { if (selected !== undefined) retryReadFile(selected); }}
        workspaceError={error}
        truncated={workspace.truncated}
        fileLimit={workspace.fileLimit}
        resolveImageSrc={resolveImageSrc}
        justSaved={justSaved}
      />
    </WorkbenchErrorBoundary>}
    {workbench !== "game" && workbench !== "video" && <>
      {workbench === "drama" && <DramaToolbar {...toolbar} panes={panes} episodes={episode.dramaEpisodes} episode={episode.episodeDirectory} onEpisode={selectDramaEpisode} hasFiles={hasFiles} panelId={panelId} onPane={selectDramaPane} />}
      {workbench === "story" && <StoryToolbar {...toolbar} panes={panes} hasFiles={hasFiles} manuscript={format.markdown && editorReady ? buffer.content : undefined} />}
      <WorkbenchFileTree
        key={workbench}
        sessionId={sessionId}
        useContextMenu={useContextMenu}
        fileGroups={fileGroups}
        navRef={navRef}
        workbench={workbench}
        hidden={storyEmpty}
        collapsed={workbench === "drama" ? !panes.dramaDirectoryOpen : !storyDirectoryOpen}
        expanded={expanded}
        onExpanded={actions.setExpanded}
        selected={selected}
        activityPath={activityPath}
        dirtyPaths={dirtyPaths}
        missingPaths={missingPaths}
        onSelect={openDramaDocument}
        error={error}
        metadataErrors={workspace?.metadataErrors}
        onRefresh={refresh}
      />
      <main
        id={workbench === "story" ? storyId : undefined}
        className="oh-story-editor"
        data-drama-canvas={dramaCanvasActive || undefined}
      >
        <DocumentHeader
          hidden={headerHidden}
          workbench={workbench}
          selected={selected}
          buffer={buffer}
          format={format}
          justSaved={justSaved}
          modes={modes}
          editorMode={editorMode}
          panelId={panelId}
          editorRef={reading.textareaRef}
          onMode={selectEditorMode}
          onSave={(path) => { void savePath(path); }}
          onDiscuss={(path) => { discuss(workbench, `我想讨论「${documentTitle(path)}」。文稿：${path}。请先和我讨论思路。`, path); }}
        />
        {treeHidden && <WorkspaceProblems error={error} metadataErrors={workspace?.metadataErrors} warningRole="status" onRefresh={refresh} />}
        {workspace?.truncated === true && <TruncatedBanner limit={workspace.fileLimit} />}
        <AgentWritingStrip activity={agent.activity} activityPath={activityPath} selected={selected} />
        <DocumentNotices selected={selected} buffer={buffer} onResolveConflict={resolveConflict} onUndoConflict={undoConflict} />
        {documentState.trackingFile && editorMode === "source" && editorReady && <TrackingGuard locked={documentState.trackingLocked} onToggle={documentState.toggleTrackingLock} />}
        <div id={panelId} className="oh-story-document-panel" role={panelTabs.length === 0 ? undefined : "tabpanel"} aria-labelledby={panelTabs.length === 0 ? undefined : panelTabs.join(" ")}>
          {showsProduction
            ? episodeProduction === undefined ? createEmpty : <DramaEpisodePane
              key={episode.episodeDirectory ?? "drama"}
              sessionId={sessionId}
              episode={episode}
              production={episodeProduction}
              buffers={buffers}
              useStore={useStore}
              actions={actions}
              sessionRunning={sessionRunning}
              mediaRuns={mediaRuns}
              onStopMediaRun={stopMediaRun}
              queue={productionQueue}
              onNavigate={navigateProductionTarget}
              onOpenMedia={openDramaDocument}
              onContinueInChat={discussDrama}
              onDispatchPrompt={async (prompt) => {
                actions.setDramaChatOpen(true);
                await sendProductionPrompt(prompt);
              }}
              onCancelTurn={cancelProduction}
              onRemoveQueued={removeQueuedProduction}
              onRefresh={refresh}
            />
            : selected === undefined
              ? createEmpty
              : <DocumentContent
                sessionId={sessionId}
                selected={selected}
                file={selectedFile}
                buffer={buffer}
                format={format}
                editorMode={editorMode}
                readError={selectedReadError}
                onRetryRead={() => { retryReadFile(selected); }}
                state={documentState}
                reading={reading}
                resolveImageSrc={resolveImageSrc}
                setBuffers={documents.setBuffers}
                onDiscard={() => {
                  documents.setBuffers((current) => {
                    const next = { ...current };
                    delete next[selected];
                    return next;
                  });
                  actions.setSelected(workspace === undefined ? undefined : preferredWorkbenchFile(workspace.files, workbench));
                }}
              />}
        </div>
        {workbench === "story" && editorReady && <ChapterNav files={workspace?.files} selected={selected} onSelect={revealPath} />}
      </main>
    </>}
  </div>;
}
