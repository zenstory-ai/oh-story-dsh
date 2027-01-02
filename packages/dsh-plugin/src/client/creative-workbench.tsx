import { useEffect, useId, useMemo, useRef, useState } from "react";
import { isDeliveryDocument } from "../creative-paths.js";
import type { ProductionIntentEntry } from "../production-intent.js";
import type { MediaRun } from "./background-work.js";
import { useAgentActivity, useAgentFollow, useAgentFollowing, useDocumentMode, type AgentWrites } from "./agent-follow.js";
import { AgentWritingStrip } from "./agent-writing-strip.js";
import { fileMention } from "./chat-context.js";
import { ChatDiscussionFallback, useAddedReference, useChatDiscussion } from "./chat-discussion.js";
import { useClientRuntime } from "./client-runtime.js";
import { CREATIVE_STARTERS } from "./creative-starters.js";
import { useDocumentBuffers, useDocumentLoading } from "./document-buffers.js";
import { ChapterNav, DocumentContent, documentFormat, TrackingGuard, useDocumentPaneState } from "./document-content.js";
import { DocumentHeader, DocumentNotices, readingModes } from "./document-header.js";
import { useDocumentSave } from "./document-save.js";
import { DramaEpisodePane } from "./drama-episode-pane.js";
import { episodeDirectoryForPath, episodeDocumentToReveal, type DramaDocumentTarget } from "./drama-production.js";
import { isAgentRecord, preferredWorkbenchFile, workbenchModeForPath, type WorkbenchMode } from "./file-activity.js";
import { documentTitle } from "./file-tree.js";
import { usePathSet } from "./file-tree-view.js";
import { gameCreativeDocuments } from "./game-canvas-model.js";
import type { GameDocumentEditor } from "./game-documents.js";
import { GameStudio } from "./game-studio.js";
import { editedContent, isHumanDraft } from "./game-workspace-types.js";
import { useI18n } from "./i18n.js";
import { useLastOpened, type OpenedWork } from "./last-opened.js";
import { keepUnsavedSetting } from "./media-setting-editor.js";
import { selectedPassage } from "./passage.js";
import { useProductionIntents } from "./production-intents.js";
import type { ProductionQueueEntry } from "./production-runtime.js";
import { SkillShadowNotice, useSkillShadows } from "./skill-shadow-banner.js";
import { useBookWords } from "./use-book-words.js";
import { dramaDiscussionPrompt, useDramaEpisode } from "./use-drama-episode.js";
import { useReadingPosition } from "./use-reading-position.js";
import { useStableCallback } from "./use-stable-callback.js";
import type { WorkspaceFailure, WorkspacePayload } from "./use-workspace.js";
import { useWritingScroll } from "./use-writing-scroll.js";
import { VideoStudio } from "./video-studio.js";
import { videoCreativeDocuments } from "./video-workspace-model.js";
import { ColumnHandles } from "./workbench-column-resize.js";
import { WorkbenchErrorBoundary } from "./workbench-error-boundary.js";
import { useFileGroups, WorkbenchFileTree } from "./workbench-file-tree.js";
import { WorkbenchLauncher } from "./workbench-launcher.js";
import { showNewestMessage, type WorkbenchLayout } from "./workbench-layout.js";
import { TruncatedBanner } from "./workbench-limits.js";
import type { WorkbenchMemory, WorkbenchSlotProps } from "./workbench-memory.js";
import { useFallbackSelection, useOfficialFileLinks, useWorkbenchNavigation, useWorkbenchTabFocus } from "./workbench-navigation.js";
import { useDirectoryDrawerDismissal, useWorkbenchPanes } from "./workbench-panes.js";
import type { WorkbenchPreference } from "./workbench-presence.js";
import { resolveVisibleWorkbench } from "./workbench-settings.js";
import { WorkbenchSettingsPanel } from "./workbench-settings-panel.js";
import { useWorkbenchShortcuts } from "./workbench-shortcuts.js";
import { CreateEmpty, FirstDocumentPending, LooseChaptersNotice, MetadataWarnings, StudioPending, TreeOpening, WorkspaceFailureNotice, WorkspacePending } from "./workbench-states.js";
import { StoryArchetypePanel } from "./story-archetype-panel.js";
import { CompactPaneSwitch, DramaToolbar, StoryToolbar } from "./workbench-toolbars.js";
import { useImageSrc } from "./workspace-images.js";

/**
 * Joins the workbench's parts. The hooks below run in this order on purpose: several of their
 * effects write the selection in one commit, and the last write wins.
 */
export function CreativeWorkbench({
  sessionId, firstVisit, lastOpened, agentWrites, sessionRunning, agentWorking, mediaRuns, stopMediaRun, productionQueue, productionIntents, workspace, cwd, workbench, workbenchModes, error,
  workspaceLoading, reload, open, onOpenChange, layout, creativeProject,
  sendProductionPrompt, focusProductionChat, appendToChat, onChatSent, onNextReference, cancelProduction, removeQueuedProduction, useContextMenu, useStore, actions
}: {
  readonly sessionId: string;
  readonly firstVisit: boolean;
  /** What this Session showed before the page was loaded. */
  readonly lastOpened: OpenedWork | undefined;
  readonly agentWrites: AgentWrites;
  readonly sessionRunning: boolean;
  /** The Session or one of its Roles runs. */
  readonly agentWorking: boolean;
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
  readonly layout: WorkbenchLayout;
  readonly creativeProject: boolean;
} & Partial<Pick<WorkbenchSlotProps, "useContextMenu">> & Pick<WorkbenchSlotProps, "useStore" | "actions" | "sendProductionPrompt" | "focusProductionChat" | "appendToChat" | "onChatSent" | "onNextReference" | "cancelProduction" | "removeQueuedProduction">) {
  const runtime = useClientRuntime();
  const { compact: compactLayout, drawer: treeDrawer } = layout;
  const skillShadows = useSkillShadows(sessionId, sessionRunning);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const selected = useStore((memory) => memory.selected);
  const editorMode = useStore((memory) => memory.editorMode);
  const storyArchetypesOpen = useStore((memory) => memory.storyArchetypesOpen);
  const productionIntentSeq = useStore((memory) => memory.productionIntentSeq);
  const expanded = useStore((memory) => memory.expanded);
  const gameTab = useStore((memory) => memory.gameTab);
  const gameProjectId = useStore((memory) => memory.gameProjectId);
  const videoTab = useStore((memory) => memory.videoTab);
  const videoProjectId = useStore((memory) => memory.videoProjectId);
  const videoCanvasByProject = useStore((memory) => memory.videoCanvas);
  const agent = useAgentActivity(agentWrites, workspace);
  const { normalizedActivities, activityPaths, activityPath } = agent;
  const following = useAgentFollowing(agentWrites, useStore, actions);
  const i18n = useI18n();
  const { t } = i18n;
  const panes = useWorkbenchPanes({ workbench, compactLayout, treeDrawer, useStore, actions });
  const { dramaPane, dramaCanvasActive, treeOpen } = panes;
  const documents = useDocumentBuffers(useStore, actions);
  const { buffers, retryReadFile } = documents;
  const documentState = useDocumentPaneState(selected);
  const discussion = useChatDiscussion({ focusProductionChat, appendToChat, onChatSent });
  const awaitReference = useAddedReference(onNextReference, open, () => {
    if (panes.chatVisible) return;
    panes.selectCompactPane("chat");
    discussion.discuss();
  });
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
  const asked = useProductionIntents({ productionIntents, followedSeq: lastOpened?.intentSeq ?? -1, workspace, workbenchModes, initialWorkbenchFor, expandPath, useStore, actions });
  useDocumentMode({ agent, workbench, selected, selectedMedia, draft: isHumanDraft(buffer), empty: buffer?.source === "disk" && buffer.saved.trim() === "", previewable: format.previewable, modeSelection, useStore, actions });
  useFallbackSelection({
    workspace, workspaceLoading, workbench, selected, buffers, activityPath,
    activeProjectRoot: workbench === "game" ? activeGame?.root : workbench === "video" ? activeVideo?.root : undefined,
    useStore, actions
  });
  useLastOpened({
    sessionId, workspace, firstVisit, session: lastOpened, writing: activityPath !== undefined, asked, workbenchModes, navigation, actions,
    shown: {
      workbench,
      path: selectedFile !== undefined && (workbench === "game" ? gameTab === "design" : workbench === "video" ? videoTab === "docs" : !dramaCanvasActive) ? selected : undefined,
      project: workbench === "game" ? activeGame?.id : workbench === "video" ? activeVideo?.id : workbench === "drama" ? episode.episodeDirectory : undefined,
      intentSeq: productionIntentSeq
    }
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
  /** A document the creator opens themselves. Reading another one leaves the Agent's writing alone. */
  const choosePath = useStableCallback((path: string): void => {
    if (path === activityPath) following.resume();
    else following.pause();
    revealPath(path);
  });
  useOfficialFileLinks({ surfaceRef, enabled: open && normalizedActivities.length === 0, workspace, workbenchModes, compactLayout, revealPath: choosePath, actions });
  const { savePath, saveDocument, recreateDocument, savedPathNotice, resolveConflict, undoConflict } = useDocumentSave(documents, { sessionId, selected, reload, rememberEditorPosition });
  const studio = workbench === "game" || workbench === "video";
  const editing = workbench === "video" ? videoTab === "docs"
    : workbench === "game" ? gameTab === "design" && activeGame !== undefined
    : !dramaCanvasActive && editorMode !== "production";
  const modes = readingModes({ previewable: format.previewable, buffer, media: selectedMedia, showProduction: productionAvailable && workbench !== "drama" });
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
  useWorkbenchShortcuts({
    open, canOpen: creativeProject || error !== undefined, onOpenChange, workbench, panes, files: workspace?.files, selected, onSelect: choosePath,
    editing, buffersRef: documents.buffersRef, savePath,
    onToggleReading: editing && editorReady && (studio || modes.length > 0) ? () => { selectEditorMode(editorMode === "source" ? "preview" : "source"); } : undefined
  });
  const fileGroups = useFileGroups({ files: workspace?.files, workbench, activityPath, missingPaths });
  const bookWords = useBookWords({ sessionId, files: workspace?.files, selected, enabled: open && workbench === "story" });
  useDirectoryDrawerDismissal({ surfaceRef, workbench, treeDrawer, panes, actions });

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
      <WorkbenchLauncher sessionId={sessionId} />
    </div>;
  }

  /** These steps close 制作详情, which may hold a key that was typed and not saved. */
  const keepsSetting = (): boolean => keepUnsavedSetting(surfaceRef.current);
  const collapse = (): void => { onOpenChange("closed"); };
  const openSettings = (): void => { setSettingsOpen(true); };
  const changeWorkbenchModes = (modes: readonly WorkbenchMode[]): void => {
    runtime.workbenchModes.set(cwd, modes);
    const next = resolveVisibleWorkbench(workbench, modes);
    if (next !== workbench) navigation.selectWorkbench(next);
  };
  const chooseWorkbench = (mode: WorkbenchMode): void => {
    if (keepsSetting()) return;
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
  const discuss = (mode: WorkbenchMode, prompt?: string, path?: string): void => {
    // Read before Chat takes the place of the document in a compact workbench.
    const passage = path === undefined ? undefined : selectedPassage(surfaceRef.current, path);
    panes.openChat(mode);
    discussion.discuss(prompt, path === undefined || workspace === undefined ? undefined : fileMention(workspace.cwd, path), passage);
  };
  const discussDrama = (targetId?: string, prompt?: string): void => { discuss("drama", prompt ?? dramaDiscussionPrompt(i18n, episode, targetId)); };
  /** 文稿 follows the episode picker. Unsaved edits stay in their own file's buffer. */
  const revealEpisodeDocument = (directory: string | undefined): void => {
    const path = episodeDocumentToReveal(workspace?.files ?? [], directory, selected);
    if (path !== undefined) choosePath(path);
  };
  const selectDramaEpisode = (directory: string): void => {
    if (keepsSetting()) return;
    actions.setDramaEpisode(directory);
    if (dramaPane === "documents") revealEpisodeDocument(directory);
  };
  const selectDramaPane = (pane: WorkbenchMemory["dramaPane"]): void => {
    if (pane === "documents" && keepsSetting()) return;
    if (pane === "canvas") {
      rememberEditorPosition();
      if (dramaPane === "canvas") actions.setProductionSection("overview");
      actions.setDramaPane("canvas");
      actions.setDramaFilesOpen(false);
      actions.setTreeDrawerOpen(false);
    } else {
      if (dramaPane !== "documents") revealEpisodeDocument(episode.episodeDirectory);
      actions.setDramaPane("documents");
      actions.setDramaFilesOpen(true);
      actions.setTreeDrawerOpen(false);
      if (editorMode === "production") actions.setEditorMode("preview");
    }
  };
  const navigateProductionTarget = (target: DramaDocumentTarget): void => {
    // Offsets refer to the last complete document, never the partial write.
    if (documents.buffersRef.current[target.path]?.source === "agent" || keepsSetting()) return;
    actions.setDramaPane("documents");
    actions.setDramaFilesOpen(true);
    actions.setTreeDrawerOpen(false);
    const content = documents.buffersRef.current[target.path]?.content ?? "";
    const before = content.slice(0, target.offset).replaceAll("\r\n", "\n");
    const approximateScrollTop = Math.max(0, before.split(/\r?\n/u).length * 28 - 96);
    reading.editorPositions.current.set(target.path, { ratio: 0, scrollTop: approximateScrollTop, selectionStart: before.length, selectionEnd: before.length });
    modeSelection.current = target.path;
    choosePath(target.path);
    actions.setEditorMode("source");
  };
  const openDramaDocument = (path: string): void => {
    if (keepsSetting()) return;
    // The drawer closes over the row that was pressed; the keyboard goes on from the button that opened it.
    if (treeDrawer && document.activeElement?.closest(".oh-story-tree") != null) {
      surfaceRef.current?.querySelector<HTMLButtonElement>(`.oh-${workbench}-files-toggle`)?.focus();
    }
    if (workbenchModeForPath(path) === "drama") {
      actions.setDramaPane("documents");
      actions.setDramaEpisode(episodeDirectoryForPath(path) ?? episode.episodeDirectory);
      if (editorMode === "production") actions.setEditorMode("preview");
    }
    actions.setTreeDrawerOpen(false);
    choosePath(path);
    if (isDeliveryDocument(path) && workspace !== undefined) runtime.fileViewer.open(sessionId, workspace.cwd, path);
  };
  const gameEditor: GameDocumentEditor = {
    selected, buffers: documents.buffers, mode: editorMode, textareaRef: reading.textareaRef, errors: documents.fileReadErrors,
    onSelect: revealPath, onPick: choosePath, onMode: chooseMode, onSave: savePath, onConflict: resolveConflict, onUndoConflict: undoConflict,
    onDiscuss: (path, prompt) => { discuss(workbench, prompt, path); },
    onEdit: (path, content) => { documents.setBuffers((current) => {
      const existing = current[path];
      return existing === undefined || existing.source === "agent" ? current : { ...current, [path]: { ...existing, content: editedContent(existing.saved, content), source: "human", settled: undefined } };
    }); },
    onRecreate: recreateDocument,
    onDiscard: (path) => { documents.setBuffers((current) => { const next = { ...current }; delete next[path]; return next; }); actions.setSelected(undefined); },
    onRememberPosition: rememberEditorPosition, onRetry: refresh
  };

  const studioId = `${studioIds}-studio-panel`;
  const videoStudioId = `${studioIds}-video-studio-panel`;
  const storyId = `${studioIds}-story-panel`;
  const panelId = `${studioIds}-document-panel`;
  const hasFiles = fileGroups.groups.length > 0;
  const opening = workspace === undefined && error === undefined;
  const storyEmpty = workbench === "story" && !hasFiles && !opening;
  const justSaved = buffer?.source === "disk" && buffer.saving !== true && savedPathNotice !== undefined && savedPathNotice === selected;
  const showsProduction = dramaCanvasActive
    || (editorReady && !selectedMedia && editorMode === "production" && productionAvailable && episodeProduction !== undefined);
  const toolbar = { workbenchModes, onWorkbench: chooseWorkbench, onSettings: openSettings, onRefresh: refresh, onCollapse: collapse };
  const createEmpty = workbench === "story"
    ? <CreateEmpty workbench="story" onStart={() => { discuss("story", t(CREATIVE_STARTERS.story)); }} />
    : <CreateEmpty workbench="drama" onStart={() => { discussDrama(); }} />;

  // A document already in memory, a draft above all, stays on screen whatever the workspace request does.
  const pending = workspace === undefined && (dramaCanvasActive || workbench === "game" || workbench === "video" || buffer === undefined);
  const pendingWork = <WorkspacePending failure={error} busy={workspaceLoading} onRetry={refresh} />;
  const canReturn = activityPath !== undefined && !isAgentRecord(activityPath) && (following.paused || activityPath !== selected)
    && workbenchModes.includes(workbenchModeForPath(activityPath) ?? "story");
  const writingStrip = <AgentWritingStrip activity={agent.activity} activityPath={activityPath} onReturn={canReturn ? () => { openDramaDocument(activityPath); } : undefined} />;
  const headerHidden = dramaCanvasActive || selected === undefined || pending;
  // 制作/文稿 and 预览/编辑 switch the same area, so it is named by whichever of their tabs are on.
  const panelTabs = [workbench === "drama" && (hasFiles || opening) && dramaPane, !headerHidden && modes.includes(editorMode) && editorMode]
    .flatMap((tab) => tab === false ? [] : [`${panelId}-${tab}`]);
  const notices = <>
    <div className="oh-workbench-notices">
      {error !== undefined && !pending && <WorkspaceFailureNotice failure={error} stale={workspace !== undefined} busy={workspaceLoading} onRetry={refresh} />}
      {workbench === "story" && !agentWorking && <LooseChaptersNotice workspace={workspace} onTakeOver={(prompt) => { discuss("story", prompt); }} />}
      {skillShadows !== undefined && <SkillShadowNotice advice={skillShadows} />}
    </div>
    {/* The studios say themselves when their build runs; here only the way back is missing. */}
    {(workbench === "story" || workbench === "drama" || (canReturn && following.paused && !activityPath.includes("/build/"))) && writingStrip}
  </>;

  return <div ref={surfaceRef} className="oh-story-split-surface" data-open="true" data-refreshing={refreshStarted || undefined} data-workbench={workbench} data-drama-pane={dramaPane}>
    {settingsOpen && <WorkbenchSettingsPanel modes={workbenchModes} onChange={changeWorkbenchModes} onClose={closeWorkbenchSettings} />}
    {panes.chatVisible && <ChatDiscussionFallback discussion={discussion} />}
    <CompactPaneSwitch workbench={workbench} compactPane={panes.compactPane} studioId={workbench === "game" ? studioId : workbench === "video" ? videoStudioId : storyId} onPane={panes.selectCompactPane} drama={workbench === "drama" && (hasFiles || opening) ? { pane: dramaPane, onPane: selectDramaPane } : undefined} />
    <ColumnHandles columns={layout.columns} />
    {workbench === "game" && workspace === undefined && <StudioPending {...toolbar} workbench="game" id={studioId} chatOpen={panes.gameChatOpen} onChatOpen={panes.setGameChatVisible}>{notices}{pendingWork}</StudioPending>}
    {workspace !== undefined && gameStudioMounted && <WorkbenchErrorBoundary label={t("shell.workbench.game")} onCollapse={collapse}>
      <GameStudio
        workspace={workspace}
        notices={workbench === "game" ? notices : undefined}
        building={gameBuilding}
        sessionRunning={sessionRunning}
        gameTab={gameTab}
        gameProjectId={gameProjectId}
        hidden={workbench !== "game"}
        onGameTab={(tab) => {
          actions.setGameTab(tab);
          actions.setGamePane("studio");
          // The files may have changed since they were listed, and nothing says so while no Agent runs.
          if (tab !== "design") reload();
        }}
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
    {workspace !== undefined && videoStudioMounted && <WorkbenchErrorBoundary label={t("shared.workbench.video")} onCollapse={collapse}>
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
        sessionRunning={sessionRunning}
        folder={workspace.cwd.split(/[\\/]/u).findLast((part) => part !== "")}
        footage={workspace.footage}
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
        onCreateProject={() => { actions.setVideoProjectId(""); discuss("video", t(CREATIVE_STARTERS.video)); }}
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
      {workbench === "drama" && <DramaToolbar {...toolbar} panes={panes} episodes={episode.dramaEpisodes} episode={episode.episodeDirectory} onEpisode={selectDramaEpisode} hasFiles={hasFiles || opening} panelId={panelId} onPane={selectDramaPane} />}
      {workbench === "story" && <StoryToolbar
        {...toolbar}
        panes={panes}
        hasFiles={hasFiles || opening}
        archetypesOpen={storyArchetypesOpen}
        onToggleArchetypes={() => { actions.setStoryArchetypesOpen(!storyArchetypesOpen); }}
        manuscript={(format.markdown || format.text) && editorReady ? buffer.content : undefined}
        manuscriptPath={selected}
        bookWords={bookWords}
      />}
      {opening && !hasFiles ? <TreeOpening /> : <WorkbenchFileTree
        key={workbench}
        sessionId={sessionId}
        useContextMenu={useContextMenu}
        onMenu={awaitReference}
        fileGroups={fileGroups}
        shortStoryTitle={workspace?.shortStoryTitle}
        navRef={navRef}
        workbench={workbench}
        hidden={storyEmpty}
        collapsed={!treeOpen}
        expanded={expanded}
        onExpanded={actions.setExpanded}
        selected={selected}
        activityPath={activityPath}
        dirtyPaths={dirtyPaths}
        missingPaths={missingPaths}
        onSelect={openDramaDocument}
      />}
      <main
        id={storyId}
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
          onDiscuss={(path) => { discuss(workbench, t("shell.document.discuss", { title: documentTitle(path), path }), path); }}
        />
        {notices}
        <MetadataWarnings messages={workspace?.metadataErrors} />
        {workspace?.truncated === true && <TruncatedBanner limit={workspace.fileLimit} />}
        <DocumentNotices selected={selected} buffer={buffer} onResolveConflict={resolveConflict} onUndoConflict={undoConflict} />
        {documentState.trackingFile && editorMode === "source" && editorReady && <TrackingGuard locked={documentState.trackingLocked} onToggle={documentState.toggleTrackingLock} />}
        {workbench === "story" && storyArchetypesOpen && !storyEmpty && <StoryArchetypePanel
          sessionId={sessionId}
          selectedPath={selected}
          onClose={() => {
            actions.setStoryArchetypesOpen(false);
            globalThis.requestAnimationFrame(() => {
              surfaceRef.current?.querySelector<HTMLButtonElement>(".oh-story-archetypes-toggle")?.focus();
            });
          }}
          onDiscussInChat={(prompt) => { discuss("story", prompt); }}
        />}
        <div id={panelId} className="oh-story-document-panel" role={panelTabs.length === 0 ? undefined : "tabpanel"} aria-labelledby={panelTabs.length === 0 ? undefined : panelTabs.join(" ")}>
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
              onSaveDocument={saveDocument}
              onDispatchPrompt={async (prompt) => {
                panes.openChat("drama");
                await sendProductionPrompt(prompt);
                showNewestMessage(surfaceRef.current);
              }}
              onOpenChat={() => { discuss("drama"); showNewestMessage(surfaceRef.current); }}
              onCancelTurn={cancelProduction}
              onRemoveQueued={removeQueuedProduction}
              onRefresh={refresh}
            />
            : selected === undefined
              ? agentWorking && hasFiles ? <FirstDocumentPending /> : createEmpty
              : <DocumentContent
                sessionId={sessionId}
                cwd={cwd}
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
                onRecreate={() => { recreateDocument(selected); }}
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
        {workbench === "story" && editorReady && <ChapterNav files={workspace?.files} selected={selected} onSelect={choosePath} />}
      </main>
    </>}
  </div>;
}
