import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ProductionIntentEntry } from "../production-intent.js";
import type { MediaRun } from "./background-work.js";
import { useAgentActivity, useAgentFollow, useAgentFollowing, useDocumentMode, type AgentWrites } from "./agent-follow.js";
import { AgentWritingStrip } from "./agent-writing-strip.js";
import { ChatDiscussionFallback, useChatDiscussion } from "./chat-discussion.js";
import { useClientRuntime } from "./client-runtime.js";
import { useDocumentBuffers, useDocumentLoading } from "./document-buffers.js";
import { ChapterNav, DocumentContent, documentFormat, TrackingGuard, useDocumentPaneState } from "./document-content.js";
import { DocumentHeader, DocumentNotices } from "./document-header.js";
import { useDocumentSave, useSaveShortcut } from "./document-save.js";
import { DramaEpisodePane } from "./drama-episode-pane.js";
import { episodeDirectoryForPath, episodeDocumentToReveal, type DramaDocumentTarget } from "./drama-production.js";
import { preferredWorkbenchFile, workbenchModeForPath, type WorkbenchMode } from "./file-activity.js";
import { usePathSet } from "./file-tree-view.js";
import { gameCreativeDocuments } from "./game-canvas-model.js";
import type { GameDocumentEditor } from "./game-documents.js";
import { GameStudio } from "./game-studio.js";
import { editedContent, isHumanDraft } from "./game-workspace-types.js";
import { useProductionIntents } from "./production-intents.js";
import type { ProductionQueueEntry } from "./production-runtime.js";
import { SkillShadowNotice, useSkillShadows } from "./skill-shadow-banner.js";
import { dramaDiscussionPrompt, useDramaEpisode } from "./use-drama-episode.js";
import { useReadingPosition } from "./use-reading-position.js";
import { useStableCallback } from "./use-stable-callback.js";
import type { WorkspaceFailure, WorkspacePayload } from "./use-workspace.js";
import { useWritingScroll } from "./use-writing-scroll.js";
import { VideoStudio } from "./video-studio.js";
import { videoCreativeDocuments } from "./video-workspace-model.js";
import { WorkbenchErrorBoundary } from "./workbench-error-boundary.js";
import { useFileGroups, useRevealSelectedFile, WorkbenchFileTree } from "./workbench-file-tree.js";
import { WorkbenchLauncher, WorkbenchRetryLauncher } from "./workbench-launcher.js";
import { TruncatedBanner } from "./workbench-limits.js";
import type { WorkbenchMemory, WorkbenchSlotProps } from "./workbench-memory.js";
import { useFallbackSelection, useOfficialFileLinks, useWorkbenchNavigation, useWorkbenchTabFocus } from "./workbench-navigation.js";
import { useDirectoryDrawerDismissal, useWorkbenchPanes } from "./workbench-panes.js";
import type { WorkbenchPreference } from "./workbench-presence.js";
import { resolveVisibleWorkbench } from "./workbench-settings.js";
import { WorkbenchSettingsPanel } from "./workbench-settings-panel.js";
import { CreateEmpty, MetadataWarnings, StudioPending, TreeOpening, WorkspaceFailureNotice, WorkspacePending } from "./workbench-states.js";
import { CompactPaneSwitch, DramaToolbar, StoryToolbar } from "./workbench-toolbars.js";
import { useImageSrc } from "./workspace-images.js";

/**
 * Joins the workbench's parts. The hooks below run in this order on purpose: several of their
 * effects write the selection in one commit, and the last write wins.
 */
export function CreativeWorkbench({
  sessionId, agentWrites, sessionRunning, mediaRuns, stopMediaRun, productionQueue, productionIntents, workspace, cwd, workbench, workbenchModes, error,
  workspaceLoading, reload, open, onOpenChange, compactLayout, creativeProject,
  sendProductionPrompt, focusProductionChat, cancelProduction, removeQueuedProduction, useStore, actions
}: {
  readonly sessionId: string;
  readonly agentWrites: AgentWrites;
  readonly sessionRunning: boolean;
  readonly mediaRuns: readonly MediaRun[];
  readonly stopMediaRun: (jobId: string) => Promise<boolean>;
  readonly productionQueue: readonly ProductionQueueEntry[];
  readonly productionIntents: readonly ProductionIntentEntry[];
  readonly workspace: WorkspacePayload | undefined;
  /** The workspace folder, known before its files are. */
  readonly cwd: string | undefined;
  readonly workbench: WorkbenchMode;
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly error: WorkspaceFailure | undefined;
  readonly workspaceLoading: boolean;
  readonly reload: () => void;
  readonly open: boolean;
  readonly onOpenChange: (preference: WorkbenchPreference) => void;
  readonly compactLayout: boolean;
  readonly creativeProject: boolean;
} & Pick<WorkbenchSlotProps, "useStore" | "actions" | "sendProductionPrompt" | "focusProductionChat" | "cancelProduction" | "removeQueuedProduction">) {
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
  const following = useAgentFollowing(agentWrites, useStore, actions);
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
  useDocumentMode({ agent, workbench, selected, selectedMedia, previewable: format.previewable, modeSelection, useStore, actions });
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
  useAgentFollow({ writes: agentWrites, agent, paused: following.paused, documents, cwd: workspace?.cwd, workbench, selected, expandPath, revealPath, reload, useStore, actions });
  useWritingScroll({ textareaRef: reading.textareaRef, agent, following, selected, buffer, editorMode });
  useRevealSelectedFile(navRef, selected);
  /** A document the creator opens themselves. Reading another one leaves the Agent's writing alone. */
  const choosePath = useStableCallback((path: string): void => {
    if (path === activityPath) following.resume();
    else following.pause();
    revealPath(path);
  });
  useOfficialFileLinks({ surfaceRef, enabled: open && normalizedActivities.length === 0, workspace, compactLayout, revealPath: choosePath, actions });
  const { savePath, savedPathNotice, resolveConflict } = useDocumentSave(documents, { sessionId, selected, reload, rememberEditorPosition });
  useSaveShortcut({
    open, selected, buffersRef: documents.buffersRef, savePath,
    editing: workbench === "video" ? videoTab === "docs"
      : workbench === "game" ? gameTab === "design" && activeGame !== undefined
      : !dramaCanvasActive && editorMode !== "production"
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
    // still shows on the button; one that asking again cannot change leaves the way in to its reason.
    if (!creativeProject && error === undefined) return null;
    return <div ref={surfaceRef} className="oh-story-split-surface" data-open="false">
      {workspace === undefined && error !== undefined && error.unavailable === undefined
        ? <WorkbenchRetryLauncher busy={workspaceLoading} onRetry={reload} />
        : <WorkbenchLauncher onOpen={() => { onOpenChange("open"); }} />}
    </div>;
  }

  const collapse = (): void => { onOpenChange("closed"); };
  const openSettings = (): void => { setSettingsOpen(true); };
  const changeWorkbenchModes = (modes: readonly WorkbenchMode[]): void => {
    runtime.workbenchModes.set(cwd, modes);
    const next = resolveVisibleWorkbench(workbench, modes);
    if (next !== workbench) navigation.selectWorkbench(next);
  };
  const chooseWorkbench = (mode: WorkbenchMode): void => {
    if (mode !== workbench) following.pause();
    navigation.selectWorkbench(mode);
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
  const discuss = (mode: WorkbenchMode, prompt?: string): void => {
    panes.openChat(mode);
    discussion.discuss(prompt);
  };
  const discussDrama = (targetId?: string, prompt?: string): void => { discuss("drama", prompt ?? dramaDiscussionPrompt(episode, targetId)); };
  /** A mode the creator picks during a write stays after it. */
  const chooseMode = (next: WorkbenchMemory["editorMode"]): void => {
    actions.setHeldMode(undefined);
    actions.setEditorMode(next);
  };
  const selectEditorMode = (next: WorkbenchMemory["editorMode"]): void => {
    if (next === "preview") rememberEditorPosition();
    if (workbench === "drama") actions.setDramaPane(next === "production" ? "canvas" : "documents");
    chooseMode(next);
  };
  /** 文稿 follows the episode picker. Unsaved edits stay in their own file's buffer. */
  const revealEpisodeDocument = (directory: string | undefined): void => {
    const path = episodeDocumentToReveal(workspace?.files ?? [], directory, selected);
    if (path !== undefined) choosePath(path);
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
    choosePath(target.path);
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
    choosePath(path);
  };
  const gameEditor: GameDocumentEditor = {
    selected, buffers: documents.buffers, mode: editorMode, textareaRef: reading.textareaRef, errors: documents.fileReadErrors,
    onSelect: revealPath, onPick: choosePath, onMode: chooseMode, onSave: savePath, onConflict: resolveConflict,
    onEdit: (path, content) => { documents.setBuffers((current) => {
      const existing = current[path];
      return existing === undefined || existing.source === "agent" ? current : { ...current, [path]: { ...existing, content: editedContent(existing.saved, content), source: "human" } };
    }); },
    onDiscard: (path) => { documents.setBuffers((current) => { const next = { ...current }; delete next[path]; return next; }); actions.setSelected(undefined); },
    onRememberPosition: rememberEditorPosition, onRetry: refresh
  };

  const studioId = `${studioIds}-studio-panel`;
  const videoStudioId = `${studioIds}-video-studio-panel`;
  const storyId = `${studioIds}-story-panel`;
  const hasFiles = fileGroups.groups.length > 0;
  const opening = workspace === undefined && error === undefined;
  const storyEmpty = workbench === "story" && !hasFiles && !opening;
  const justSaved = buffer?.source === "disk" && buffer.saving !== true && savedPathNotice !== undefined && savedPathNotice === selected;
  const showsProduction = dramaCanvasActive
    || (editorReady && !selectedMedia && editorMode === "production" && productionAvailable && episodeProduction !== undefined);
  const toolbar = { workbenchModes, onWorkbench: chooseWorkbench, onSettings: openSettings, onRefresh: refresh, onCollapse: collapse };
  const createEmpty = workbench === "story"
    ? <CreateEmpty workbench="story" onStart={() => { discuss("story", "我想开始写一个新故事，先聊聊题材、主角和想写的感觉。"); }} />
    : <CreateEmpty workbench="drama" onStart={() => { discussDrama(); }} />;

  // A document already in memory, a draft above all, stays on screen whatever the workspace request does.
  const pending = workspace === undefined && (dramaCanvasActive || workbench === "game" || workbench === "video" || buffer === undefined);
  const pendingWork = <WorkspacePending failure={error} busy={workspaceLoading} onRetry={refresh} />;
  const canReturn = activityPath !== undefined && (following.paused || activityPath !== selected)
    && workbenchModes.includes(workbenchModeForPath(activityPath) ?? "story");
  const writingStrip = <AgentWritingStrip activity={agent.activity} activityPath={activityPath} onReturn={canReturn ? () => { openDramaDocument(activityPath); } : undefined} />;
  const notices = <>
    <div className="oh-workbench-notices">
      {error !== undefined && !pending && <WorkspaceFailureNotice failure={error} stale={workspace !== undefined} busy={workspaceLoading} onRetry={refresh} />}
      {skillShadows !== undefined && <SkillShadowNotice advice={skillShadows} />}
    </div>
    {/* The studios say themselves when their build runs; here only the way back is missing. */}
    {(workbench === "story" || workbench === "drama" || (canReturn && following.paused && !activityPath.includes("/build/"))) && writingStrip}
  </>;

  return <div ref={surfaceRef} className="oh-story-split-surface" data-open="true" data-refreshing={refreshStarted || undefined} data-workbench={workbench} data-empty-story={storyEmpty ? "true" : undefined} data-drama-pane={dramaPane} data-drama-files={dramaFilesOpen ? "open" : "closed"} data-drama-chat={panes.dramaChatOpen ? "open" : "closed"} data-story-chat={panes.storyChatOpen ? "open" : "closed"} data-story-files={panes.storyFilesOpen ? "open" : "closed"} data-story-sidebar={panes.storySidebarCollapsed ? "collapsed" : "open"}>
    {settingsOpen && <WorkbenchSettingsPanel modes={workbenchModes} onChange={changeWorkbenchModes} onClose={closeWorkbenchSettings} />}
    {panes.chatVisible && <ChatDiscussionFallback discussion={discussion} />}
    {workbench !== "drama" && <CompactPaneSwitch workbench={workbench} compactPane={panes.compactPane} studioId={workbench === "game" ? studioId : workbench === "video" ? videoStudioId : storyId} onPane={panes.selectCompactPane} />}
    {workbench === "game" && workspace === undefined && <StudioPending {...toolbar} workbench="game" id={studioId} chatOpen={panes.gameChatOpen} onChatOpen={panes.setGameChatVisible}>{notices}{pendingWork}</StudioPending>}
    {workspace !== undefined && gameStudioMounted && <WorkbenchErrorBoundary label="游戏工作台" onCollapse={collapse}>
      <GameStudio
        workspace={workspace}
        notices={workbench === "game" ? notices : undefined}
        building={gameBuilding}
        gameTab={gameTab}
        gameProjectId={gameProjectId}
        hidden={workbench !== "game"}
        onGameTab={(tab) => { actions.setGameTab(tab); actions.setGamePane("studio"); }}
        onGameProject={actions.setGameProjectId}
        paneId={studioId}
        onWorkbench={chooseWorkbench}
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
    {workbench === "video" && workspace === undefined && <StudioPending {...toolbar} workbench="video" id={videoStudioId} chatOpen={panes.videoChatOpen} onChatOpen={panes.setVideoChatVisible}>{notices}{pendingWork}</StudioPending>}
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
        onWorkbench={chooseWorkbench}
        workbenchModes={workbenchModes}
        onWorkbenchSettings={openSettings}
        onCollapse={collapse}
        onRefresh={refresh}
        onCreateProject={() => { actions.setVideoProjectId(""); discuss("video", "我想新建一个视频解说项目，请先帮我确认目标画幅比例（3:4 / 9:16 / 16:9）、构图方式（cover / contain）与原片路径。"); }}
        fileReadError={selectedReadError}
        onRetryRead={() => { if (selected !== undefined) retryReadFile(selected); }}
        notices={workbench === "video" ? notices : undefined}
        truncated={workspace.truncated}
        fileLimit={workspace.fileLimit}
        resolveImageSrc={resolveImageSrc}
        justSaved={justSaved}
      />
    </WorkbenchErrorBoundary>}
    {workbench !== "game" && workbench !== "video" && <>
      {workbench === "drama" && <DramaToolbar {...toolbar} panes={panes} episodes={episode.dramaEpisodes} episode={episode.episodeDirectory} onEpisode={selectDramaEpisode} hasFiles={hasFiles || opening} onPane={selectDramaPane} />}
      {workbench === "story" && <StoryToolbar {...toolbar} panes={panes} hasFiles={hasFiles || opening} manuscript={format.markdown && editorReady ? buffer.content : undefined} />}
      {opening && !hasFiles ? <TreeOpening /> : <WorkbenchFileTree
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
      />}
      <main
        id={workbench === "story" ? storyId : undefined}
        className="oh-story-editor"
        data-drama-canvas={dramaCanvasActive || undefined}
      >
        <DocumentHeader
          hidden={dramaCanvasActive || selected === undefined || pending}
          workbench={workbench}
          selected={selected}
          buffer={buffer}
          media={selectedMedia}
          format={format}
          justSaved={justSaved}
          showProduction={productionAvailable && workbench !== "drama"}
          editorMode={editorMode}
          onMode={selectEditorMode}
          onSave={(path) => { void savePath(path); }}
        />
        {notices}
        <MetadataWarnings messages={workspace?.metadataErrors} />
        {workspace?.truncated === true && <TruncatedBanner limit={workspace.fileLimit} />}
        <DocumentNotices buffer={buffer} onResolveConflict={resolveConflict} />
        {documentState.trackingFile && editorMode === "source" && editorReady && <TrackingGuard locked={documentState.trackingLocked} onToggle={documentState.toggleTrackingLock} />}
        {pending ? pendingWork : showsProduction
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
        {workbench === "story" && editorReady && <ChapterNav files={workspace?.files} selected={selected} onSelect={choosePath} />}
      </main>
    </>}
  </div>;
}
