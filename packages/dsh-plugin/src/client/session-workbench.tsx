import { useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal, flushSync } from "react-dom";
import type { ProductionIntentEntry } from "../production-intent.js";
import { useAgentWrites } from "./agent-follow.js";
import { childWorking, isLiveRun, useMediaRuns } from "./background-work.js";
import { useClientRuntime } from "./client-runtime.js";
import { CreativeWorkbench } from "./creative-workbench.js";
import { sessionPendingSubmissions, sessionQueue } from "./dsh-compat.js";
import { sessionLastOpened } from "./last-opened.js";
import { holdsUnsavedSetting, keepUnsavedSetting } from "./media-setting-editor.js";
import { productionQueueFromInbox } from "./production-runtime.js";
import { useWorkbenchOpen } from "./use-workbench-open.js";
import { useWorkspace } from "./use-workspace.js";
import { WorkbenchErrorBoundary } from "./workbench-error-boundary.js";
import { useWorkbenchLayout, useWorkbenchSeat } from "./workbench-layout.js";
import { useWorkbenchMemoryCache, type WorkbenchSlotProps } from "./workbench-memory.js";
import { showCompactPane, useBlankSessionChat } from "./workbench-panes.js";
import { workbenchPreferenceStorage, type WorkbenchPreference } from "./workbench-presence.js";
import { resolveVisibleWorkbench } from "./workbench-settings.js";

const NO_PRODUCTION_INTENTS: readonly ProductionIntentEntry[] = [];

/**
 * DSH 0.1.7's SessionProvider stopped keying its subtree by Session, so switching Sessions
 * would carry one Session's selection, drafts and dedup guards into the next. Keep the
 * one-mount-per-Session contract the workbench was written against.
 */
export function CreativeSplitBridge(props: WorkbenchSlotProps) {
  return <WorkbenchErrorBoundary><SessionWorkbenchMemory key={props.sessionId} {...props} /></WorkbenchErrorBoundary>;
}

/** Restore this Session's workbench memory into a fresh Store before anything reads it. */
function SessionWorkbenchMemory(props: WorkbenchSlotProps) {
  const { sessionId, useStore, actions } = props;
  const memory = useWorkbenchMemoryCache();
  const [firstVisit] = useState(() => memory.get(sessionId) === undefined);
  const hydrated = useStore((state) => state.hydrated);
  // Nothing renders from a fresh instance: its initial state would be mirrored over the saved
  // copy, and the workbench's own effects would act on an empty selection.
  useLayoutEffect(() => {
    if (!hydrated) actions.restore(memory.get(sessionId));
  }, [actions, hydrated, memory, sessionId]);
  return hydrated ? <>
    <WorkbenchMemoryMirror sessionId={sessionId} useStore={useStore} />
    <SessionWorkbenchBridge {...props} firstVisit={firstVisit} />
  </> : null;
}

/** Keeps the page-lifetime copy current without re-rendering the workbench on every edit. */
function WorkbenchMemoryMirror({ sessionId, useStore }: Pick<WorkbenchSlotProps, "sessionId" | "useStore">) {
  const cache = useWorkbenchMemoryCache();
  const memory = useStore((state) => state);
  useLayoutEffect(() => {
    cache.remember(sessionId, memory);
  }, [cache, memory, sessionId]);
  return null;
}

/** Mount beside the official conversation without replacing Chat or Composer. */
function SessionWorkbenchBridge({ sessionId, useSession, useSessions, useProjection, useChat, useStore, actions, sendProductionPrompt, focusProductionChat, appendToChat, onChatSent, onDraftCleared, onNextReference, cancelProduction, removeQueuedProduction, useContextMenu, firstVisit }: WorkbenchSlotProps & { readonly firstVisit: boolean }) {
  const runtime = useClientRuntime();
  const productionIntents = useProjection("ohStoryProduction") ?? NO_PRODUCTION_INTENTS;
  const selectedWorkbench = useStore((memory) => memory.workbench);
  const sessionRunning = useSession((snapshot) => snapshot.running);
  const agentWrites = useAgentWrites(useChat, sessionRunning);
  const inboxRows = useProjection("inbox", (inbox) => inbox?.["next-turn"]);
  const queue = useSession(sessionQueue);
  const pendingSubmissions = useSession(sessionPendingSubmissions);
  const productionQueue = useMemo(() => productionQueueFromInbox(
    queue ?? inboxRows,
    new Set(pendingSubmissions?.filter((item) => item.placement === "transcript").map((item) => item.requestId))
  ), [queue, inboxRows, pendingSubmissions]);
  const mediaRuns = useMediaRuns(runtime.jobs, sessionId, useProjection("ohStoryBackground"));
  const roleWorking = useSessions((sessions) => childWorking(sessions, sessionId));
  const agentWorking = sessionRunning || roleWorking;
  const stopMediaRun = useCallback((jobId: string) => runtime.jobs.stop(sessionId, jobId), [runtime.jobs, sessionId]);
  const { workspace, error, loading: workspaceLoading, reload } = useWorkspace(sessionId, agentWorking || mediaRuns.some(isLiveRun), useProjection("workingDirectory"));
  // A subagent's Session has no workbench, whatever its folder holds.
  const subagent = useSessions((sessions) => sessions.byId[sessionId]?.origin === "subagent");
  const headerCwd = useSession((snapshot) => snapshot.cwd);
  const [lastOpened] = useState(() => firstVisit ? sessionLastOpened(workbenchPreferenceStorage(), sessionId) : undefined);
  const sessionBlank = useSessions((state) => state.byId[sessionId]?.blank === true);
  const { open, creativeProject, cwd, choose } = useWorkbenchOpen({ workspace, sessionCwd: subagent ? undefined : headerCwd, error, firstVisit, blank: sessionBlank, sessionWorkbench: lastOpened?.workbench, useStore, actions });
  const modesStore = runtime.workbenchModes;
  const subscribeModes = useCallback((notify: () => void) => modesStore.subscribe(cwd, notify), [modesStore, cwd]);
  const getModes = useCallback(() => modesStore.get(cwd), [modesStore, cwd]);
  const workbenchModes = useSyncExternalStore(subscribeModes, getModes);
  const workbench = resolveVisibleWorkbench(selectedWorkbench, workbenchModes);
  useLayoutEffect(() => {
    if (selectedWorkbench !== workbench) actions.setWorkbench(workbench);
  }, [actions, selectedWorkbench, workbench]);
  // DSH 0.1.7 opens a fresh home straight into a blank Session in its default workspace, so
  // "no Session yet" no longer marks a first launch. A blank Session without creative work does.
  const startWelcomePrompt = useCallback((prompt: string): boolean => focusProductionChat(prompt), [focusProductionChat]);
  const heroWelcome = runtime.heroWelcome;
  useLayoutEffect(() => {
    const suppress = !sessionBlank || workspaceLoading || workspace === undefined || creativeProject || open;
    heroWelcome.set(sessionId, {
      suppress,
      focusChat: startWelcomePrompt,
      onDraftCleared,
      // The Agent may be taking them over already.
      looseChapters: agentWorking ? 0 : workspace?.looseChapters
    });
  }, [agentWorking, creativeProject, heroWelcome, onDraftCleared, open, sessionBlank, sessionId, startWelcomePrompt, workspace, workspaceLoading]);
  useLayoutEffect(() => () => { heroWelcome.delete(sessionId); }, [heroWelcome, sessionId]);
  const { marker, target } = useWorkbenchSeat(sessionId);
  /** Closing takes 制作详情 off the page, which may hold a key that was typed and not saved. */
  const change = useCallback((preference: WorkbenchPreference): void => {
    const panel = target ?? null;
    if (preference === "closed" && holdsUnsavedSetting(panel)) {
      // In a narrow workbench the conversation or the directory may stand in front of the form.
      flushSync(() => { showCompactPane(actions, workbench, "studio"); actions.setTreeDrawerOpen(false); });
      keepUnsavedSetting(panel);
      return;
    }
    choose(preference);
  }, [actions, choose, target, workbench]);
  const { workbenchToggle } = runtime;
  useLayoutEffect(() => {
    // Without creative work there is nothing to open, unless the workspace could not be read. A
    // Session that cannot have a workbench explains itself inside it; any other failure is retried
    // from the button.
    workbenchToggle.set(sessionId, open || creativeProject || error !== undefined
      ? { open, unread: workspace === undefined && error !== undefined && error.unavailable === undefined, busy: workspaceLoading, retry: reload, choose: change }
      : undefined);
  }, [change, creativeProject, error, open, reload, sessionId, workbenchToggle, workspace, workspaceLoading]);
  useLayoutEffect(() => () => { workbenchToggle.delete(sessionId); }, [sessionId, workbenchToggle]);
  const layout = useWorkbenchLayout({ target, open, workbench, workspace, opening: workspace === undefined && error === undefined, activities: agentWrites.activities, columns: runtime.columns, useStore, actions });
  useBlankSessionChat({ blank: sessionBlank, unseen: firstVisit && lastOpened === undefined, open, seated: target !== undefined, columns: runtime.columns, focusChat: focusProductionChat, actions });
  return <>
    <span ref={marker} className="oh-story-bridge-marker" aria-hidden />
    {target === undefined ? null : createPortal(<CreativeWorkbench
      sessionId={sessionId}
      firstVisit={firstVisit}
      lastOpened={lastOpened}
      agentWrites={agentWrites}
      sessionRunning={sessionRunning}
      agentWorking={agentWorking}
      mediaRuns={mediaRuns}
      stopMediaRun={stopMediaRun}
      productionQueue={productionQueue}
      productionIntents={productionIntents}
      workspace={workspace}
      cwd={cwd}
      workbench={workbench}
      workbenchModes={workbenchModes}
      error={error}
      workspaceLoading={workspaceLoading}
      reload={reload}
      open={open}
      onOpenChange={change}
      layout={layout}
      creativeProject={creativeProject}
      sendProductionPrompt={sendProductionPrompt}
      focusProductionChat={focusProductionChat}
      appendToChat={appendToChat}
      onChatSent={onChatSent}
      onNextReference={onNextReference}
      cancelProduction={cancelProduction}
      removeQueuedProduction={removeQueuedProduction}
      useContextMenu={useContextMenu}
      useStore={useStore}
      actions={actions}
    />, target)}
  </>;
}
