import type { RunningToolCall } from "@deepseek-ai/dsh-client-ui-conversation/client";
import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import type { DocumentBuffers } from "./document-buffers.js";
import {
  adjacentStoryChapters,
  creativeRelativePath,
  dramaProjectFolders,
  fileMutations,
  isAgentRecord,
  latestSettledMutation,
  latestSettledMutationTurn,
  mutatingCallIds,
  openTurn,
  previewMutation,
  runningToolCalls,
  sameFileMutations,
  sameRunningCalls,
  streamingAssistant,
  undispatchedCalls,
  workbenchModeForPath,
  type FileMutationActivity,
  type WorkbenchMode
} from "./file-activity.js";
import { isGameNote } from "./game-documents.js";
import { isHumanDraft } from "./game-workspace-types.js";
import { useStableCallback } from "./use-stable-callback.js";
import type { WorkspacePayload } from "./use-workspace.js";
import type { WorkbenchActions, WorkbenchMemory, WorkbenchSlotProps, WorkbenchStore } from "./workbench-memory.js";

/** What the Session's Chat says about the Agent's file writes. */
export interface AgentWrites {
  readonly runningCalls: readonly RunningToolCall[];
  /** Active file mutations; a streamed token re-renders only when one changes. */
  readonly activities: readonly FileMutationActivity[];
  readonly settledMutation: string | undefined;
  /** Turn of {@link settledMutation}; only a write from a Turn this mount saw open is followed. */
  readonly settledMutationTurn: number | undefined;
  /** The Session's last Turn while it is open. */
  readonly liveTurn: number | undefined;
}

export function useAgentWrites(useChat: WorkbenchSlotProps["useChat"], sessionRunning: boolean): AgentWrites {
  // Narrow Chat selectors: the workbench re-renders when a file mutation, a settled write or a
  // production intent changes, not on every streamed token of an ordinary reply.
  const runningCalls = useChat(runningToolCalls, sameRunningCalls);
  const mutations = useChat((snapshot) => {
    const running = runningToolCalls(snapshot);
    const partial = streamingAssistant(snapshot.timeline);
    return { live: fileMutations(running, partial, undispatchedCalls(snapshot)), bare: fileMutations(running, partial) };
  }, (left, right) => sameFileMutations(left.live, right.live) && sameFileMutations(left.bare, right.bare));
  const settledMutation = useChat((snapshot) => latestSettledMutation(snapshot));
  const settledMutationTurn = useChat((snapshot) => latestSettledMutationTurn(snapshot));
  const liveTurn = useChat((snapshot) => openTurn(snapshot));
  // A Turn outside the loaded window reports `unknown`; its calls count only while the Session runs.
  const activities = sessionRunning ? mutations.live : mutations.bare;
  return { runningCalls, activities, settledMutation, settledMutationTurn, liveTurn };
}

/** The writes that land in this workspace's creative files. */
export function useAgentActivity({ activities, settledMutation }: AgentWrites, { cwd, files }: Partial<Pick<WorkspacePayload, "cwd" | "files">> = {}) {
  const projects = useMemo(() => dramaProjectFolders(files), [files]);
  const normalizedActivities = useMemo(() => activities.flatMap((activity) => {
    const path = creativeRelativePath(activity.path, cwd, projects);
    return path === undefined ? [] : [{ activity, path }];
  }), [activities, cwd, projects]);
  const primaryActivity = normalizedActivities.findLast(({ path }) => !isAgentRecord(path)) ?? normalizedActivities.at(-1);
  const activityPaths = useMemo(() => new Set(normalizedActivities.map((value) => value.path)), [normalizedActivities]);
  const settledPath = settledMutation === undefined
    ? undefined
    : creativeRelativePath(settledMutation.slice(settledMutation.indexOf("\0") + 1), cwd, projects);
  return { normalizedActivities, activityPaths, settledPath, activity: primaryActivity?.activity, activityPath: primaryActivity?.path };
}

export type AgentActivity = ReturnType<typeof useAgentActivity>;

/**
 * The mode a document opens in, its text box while the Agent writes it, and the mode from before the
 * write once it ends. No Agent text streams into an unsaved draft, so its mode stays the creator's.
 * A chapter opens the way the creator left the last one, and an empty document ready to be written.
 */
export function useDocumentMode({ agent: { activityPaths }, workbench, selected, selectedMedia, draft, empty, previewable, modeSelection, useStore, actions: { setEditorMode, setHeldMode } }: {
  readonly agent: AgentActivity;
  readonly workbench: WorkbenchMode;
  readonly selected: string | undefined;
  readonly selectedMedia: boolean;
  /** The selected document has unsaved changes. */
  readonly draft: boolean;
  /** The selected document was read and holds no text. */
  readonly empty: boolean;
  readonly previewable: boolean;
  readonly modeSelection: RefObject<string | undefined>;
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
}): void {
  const editorMode = useStore((memory) => memory.editorMode);
  const heldMode = useStore((memory) => memory.heldMode);
  const writing = selected !== undefined && !selectedMedia && !draft && activityPaths.has(selected);
  const defaultMode = workbench === "video" || workbench === "game" || selectedMedia || previewable ? "preview" : "source";

  const chapter = selected !== undefined && adjacentStoryChapters([{ path: selected }], selected).index !== undefined;
  /** How the creator last looked at a chapter in this workbench. */
  const chapterMode = useRef<WorkbenchMemory["editorMode"]>(undefined);
  /** The document that opened as a text box only because nothing is written in it yet. */
  const openedEmpty = useRef<string>(undefined);
  useEffect(() => { chapterMode.current = undefined; }, [workbench]);

  useEffect(() => {
    if (!writing) return;
    if (heldMode?.path !== selected) setHeldMode({ path: selected, mode: modeSelection.current === selected && openedEmpty.current !== selected ? editorMode : defaultMode });
    setEditorMode("source");
  }, [writing, selected]);

  useEffect(() => {
    if (modeSelection.current === selected) return;
    modeSelection.current = selected;
    setEditorMode(writing || (chapter && chapterMode.current === "source") ? "source" : defaultMode);
  }, [chapter, defaultMode, selected, writing]);

  useEffect(() => {
    const opens = empty && (workbench === "story" || workbench === "drama");
    if (opens && openedEmpty.current !== selected) setEditorMode("source");
    openedEmpty.current = opens ? selected : undefined;
  }, [empty, selected, workbench]);
  useEffect(() => {
    if (chapter && !writing && heldMode === undefined && modeSelection.current === selected && openedEmpty.current !== selected) chapterMode.current = editorMode;
  });

  useEffect(() => {
    if (heldMode === undefined) return;
    const shown = heldMode.path === selected;
    // Someone who starts typing keeps the text box, also after the write.
    if (activityPaths.has(heldMode.path) && !(shown && draft)) return;
    setHeldMode(undefined);
    if (shown && !draft) setEditorMode(heldMode.mode);
  }, [activityPaths, draft, heldMode, selected]);
}

export interface AgentFollowing {
  /** The creator went to read elsewhere while this Agent Turn writes. */
  readonly paused: boolean;
  readonly pause: () => void;
  readonly resume: () => void;
}

/** Whether this Turn's writes may still move the workbench. A new Turn follows again by itself. */
export function useAgentFollowing({ liveTurn, settledMutationTurn }: AgentWrites, useStore: WorkbenchStore, { setPausedTurn }: WorkbenchActions): AgentFollowing {
  const pausedTurn = useStore((memory) => memory.pausedTurn);
  // DSH names no Turn while the running one is outside the loaded Chat window.
  const turn = liveTurn ?? settledMutationTurn ?? -1;
  return {
    paused: pausedTurn === turn,
    pause: useCallback(() => { setPausedTurn(turn); }, [setPausedTurn, turn]),
    resume: useCallback(() => { setPausedTurn(undefined); }, [setPausedTurn])
  };
}

/** Moves the workbench to what the Agent writes and streams the text into its buffer. */
export function useAgentFollow({ writes, agent, paused, documents, cwd, workbench, selected, expandPath, revealPath, reload, useStore, actions }: {
  readonly writes: AgentWrites;
  readonly agent: AgentActivity;
  readonly paused: boolean;
  readonly documents: Pick<DocumentBuffers, "buffersRef" | "setBuffers">;
  readonly cwd: string | undefined;
  readonly workbench: WorkbenchMode;
  readonly selected: string | undefined;
  readonly expandPath: (path: string) => void;
  readonly revealPath: (path: string) => void;
  readonly reload: () => void;
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
}): void {
  const { runningCalls, settledMutation, settledMutationTurn, liveTurn } = writes;
  const { normalizedActivities, activity, activityPath, settledPath } = agent;
  const { buffersRef, setBuffers } = documents;
  const gameTab = useStore((memory) => memory.gameTab);
  const videoTab = useStore((memory) => memory.videoTab);
  const activityBases = useRef(new Map<string, { readonly path: string; readonly base: string }>());
  const previousSignals = useRef<ReadonlySet<string>>(new Set());
  // The consumed signal lives in the Store so it survives a remount: DSH 0.1.7 reloads a Session's
  // Chat after a switch, and replaying its history must not look like a fresh Agent write.
  const consumedSettledMutation = useStore((memory) => memory.settledMutation);
  // A reloaded Session shows its history as closed Turns; only a Turn seen open is live work.
  const liveTurns = useRef(new Set<number>());
  if (liveTurn !== undefined) liveTurns.current.add(liveTurn);

  /** Calls that already had their one chance to move the selection, and the last write that did. */
  const seenCalls = useRef(new Set<string>());
  const lastFollowed = useRef<string>(undefined);
  const followAgentPath = useStableCallback((path: string, turn: number | undefined): void => {
    expandPath(path);
    if (paused || isAgentRecord(path)) return;
    lastFollowed.current = `${String(turn)}\0${path}`;
    const current = selected === undefined ? undefined : buffersRef.current[selected];
    const preserveUnsavedDraft = path !== selected && isHumanDraft(current);
    if (preserveUnsavedDraft) return;
    // Never preempt a running game or video preview: agent writes may expand the tree, not navigate.
    if ((workbench === "game" && gameTab !== "design") || (workbench === "video" && videoTab !== "docs")) return;
    // Code is not reading matter: the page stays where it is and says that the game is being made.
    if (workbench === "game" && workbenchModeForPath(path) === "game" && !isGameNote(path.split("/").slice(2).join("/"))) return;
    revealPath(path);
  });

  // Before the text below: only a new call or a new file moves the selection, never more text for the same one.
  useEffect(() => {
    if (activity === undefined || activityPath === undefined) return;
    const call = `${activity.callId}\0${activityPath}`;
    if (seenCalls.current.has(call)) return;
    seenCalls.current.add(call);
    for (const { path } of normalizedActivities) expandPath(path);
    followAgentPath(activityPath, liveTurn);
  }, [activity, activityPath, expandPath, followAgentPath, liveTurn, normalizedActivities]);

  useEffect(() => {
    if (normalizedActivities.length === 0) return;
    setBuffers((current) => {
      let next = current;
      for (const { activity: currentActivity, path } of normalizedActivities) {
        const existing = next[path];
        if (existing !== undefined && isHumanDraft(existing)) {
          next = {
            ...next,
            [path]: {
              ...existing,
              conflict: {}
            }
          };
          continue;
        }
        let basis = activityBases.current.get(currentActivity.callId);
        if (basis === undefined || basis.path !== path) {
          basis = { path, base: existing?.content ?? "" };
          activityBases.current.set(currentActivity.callId, basis);
        }
        const preview = previewMutation(currentActivity, basis.base);
        if (preview === undefined || (existing?.source === "agent" && existing.content === preview)) continue;
        next = {
          ...next,
          [path]: {
            content: preview,
            saved: existing?.saved ?? "",
            source: "agent",
            version: existing?.version ?? "",
            settled: existing?.settled
          }
        };
      }
      return next;
    });
  }, [normalizedActivities, setBuffers]);

  useEffect(() => {
    const signals = new Set(mutatingCallIds(runningCalls));
    for (const { activity: currentActivity } of normalizedActivities) signals.add(currentActivity.callId.split(":", 1)[0] ?? currentActivity.callId);
    const settled = [...previousSignals.current].some((callId) => !signals.has(callId));
    for (const callId of activityBases.current.keys()) {
      if (!signals.has(callId.split(":", 1)[0] ?? callId)) activityBases.current.delete(callId);
    }
    previousSignals.current = signals;
    if (!settled) return;
    reload();
  }, [normalizedActivities, reload, runningCalls]);

  useEffect(() => {
    if (settledMutation === undefined || settledMutation === consumedSettledMutation) return;
    // History replayed after a reload or a Session switch is not a fresh Agent write.
    if (settledMutationTurn === undefined || !liveTurns.current.has(settledMutationTurn)) {
      actions.setSettledMutation(settledMutation);
      return;
    }
    // The signal carries an absolute path, so settledPath stays undefined until the
    // workspace (and its cwd) has loaded. Consuming the signal first would burn it: the effect
    // re-runs when cwd arrives, but the guard above then short-circuits and the agent's file is
    // never selected. Wait for cwd instead of dropping the follow.
    if (cwd === undefined) return;
    actions.setSettledMutation(settledMutation);
    if (settledPath !== undefined && lastFollowed.current !== `${String(settledMutationTurn)}\0${settledPath}`) followAgentPath(settledPath, settledMutationTurn);
    reload();
  }, [actions, consumedSettledMutation, cwd, followAgentPath, reload, settledMutation, settledMutationTurn, settledPath]);
}
