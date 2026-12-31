import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { initialWorkbenchMode, type WorkbenchMode } from "./file-activity.js";
import type { WorkspaceFailure, WorkspacePayload } from "./use-workspace.js";
import type { WorkbenchActions, WorkbenchStore } from "./workbench-memory.js";
import {
  hasCreativeProject,
  readCreativeWorkbench,
  readDramaChat,
  readWorkbenchPreference,
  resolveWorkbenchOpen,
  workbenchPreferenceStorage,
  writeCreativeWorkbench,
  writeDramaChat,
  writeWorkbenchPreference,
  type WorkbenchPreference
} from "./workbench-presence.js";

/** Whether the workbench is open in this Session, and the creator's way to change it. */
export function useWorkbenchOpen({ workspace, sessionCwd, error, firstVisit, blank, sessionWorkbench, useStore, actions }: {
  readonly workspace: WorkspacePayload | undefined;
  /** The Session's folder as DSH already knows it, before the workspace is read. */
  readonly sessionCwd: string | undefined;
  readonly error: WorkspaceFailure | undefined;
  /** This page has no memory of the Session yet, so its workbench is still the default one. */
  readonly firstVisit: boolean;
  /** The Session has no messages yet. */
  readonly blank: boolean;
  /** The workbench this Session showed before the page was loaded. */
  readonly sessionWorkbench: WorkbenchMode | undefined;
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
}): { readonly open: boolean; readonly creativeProject: boolean; readonly cwd: string | undefined; readonly choose: (preference: WorkbenchPreference) => void } {
  const chosenPreference = useStore((memory) => memory.workbenchPreference);
  const workbench = useStore((memory) => memory.workbench);
  const cwd = workspace?.cwd ?? (error?.unavailable === undefined ? sessionCwd : undefined);
  // The Session Store holds this Session's choice; localStorage carries the workspace's
  // last choice across restarts. Reading it here keeps the decision in the same render
  // that learns the workspace, so a collapsed workbench never flashes the layout open.
  const { storedPreference, lastWorkbench } = useMemo(() => {
    const storage = workbenchPreferenceStorage();
    return { storedPreference: readWorkbenchPreference(storage, cwd), lastWorkbench: readCreativeWorkbench(storage, cwd) };
  }, [cwd]);
  const creativeProject = workspace === undefined ? lastWorkbench !== undefined : hasCreativeProject(workspace);
  const { setDramaChatOpen, setWorkbench, setWorkbenchPreference } = actions;

  // The columns reserved for a workspace that is still being read are those of the workbench this Session last showed, or else of the one last used there.
  const placed = useRef(!firstVisit);
  useLayoutEffect(() => {
    if (placed.current || workspace !== undefined || lastWorkbench === undefined) return;
    placed.current = true;
    setWorkbench(sessionWorkbench ?? lastWorkbench);
  }, [lastWorkbench, sessionWorkbench, setWorkbench, workspace]);

  // The drama workbench opens with 对话 as the creator left it in this workspace, after a reload too.
  const dramaChatOpen = useStore((memory) => memory.dramaChatOpen);
  const dramaChat = useRef({ restored: !firstVisit, known: dramaChatOpen });
  useLayoutEffect(() => {
    const chat = dramaChat.current;
    if (cwd === undefined) return;
    if (!chat.restored) {
      chat.restored = true;
      chat.known = readDramaChat(workbenchPreferenceStorage(), cwd) ?? dramaChatOpen;
      if (chat.known !== dramaChatOpen) { setDramaChatOpen(chat.known); return; }
    }
    // A blank Session opens 对话 by itself, whatever workbench it shows. That is not how the creator wants the other Sessions here.
    if (blank && dramaChatOpen) { chat.known = true; return; }
    if (chat.known === dramaChatOpen || workbench !== "drama") return;
    chat.known = dramaChatOpen;
    writeDramaChat(workbenchPreferenceStorage(), cwd, dramaChatOpen);
  }, [blank, cwd, dramaChatOpen, setDramaChatOpen, workbench]);

  useEffect(() => {
    if (workspace === undefined) return;
    const storage = workbenchPreferenceStorage();
    if (!creativeProject) {
      writeCreativeWorkbench(storage, workspace.cwd, undefined);
      return;
    }
    // A look at a workbench without work must not become the one the next visit opens.
    const working = initialWorkbenchMode(workbench, workspace.files, workspace.games, workspace.videos);
    if (working === workbench || readCreativeWorkbench(storage, workspace.cwd) === undefined) writeCreativeWorkbench(storage, workspace.cwd, working);
  }, [creativeProject, workbench, workspace]);

  const choose = useCallback((preference: WorkbenchPreference): void => {
    setWorkbenchPreference(preference);
    // Opening the workbench before any creative work exists is a one-off visit: remembering it
    // would decide the layout of the creator's first real project in this workspace. A choice
    // the workspace already remembers stays the creator's to change.
    const storage = workbenchPreferenceStorage();
    if (creativeProject || readWorkbenchPreference(storage, cwd) !== undefined) {
      writeWorkbenchPreference(storage, cwd, preference);
    }
  }, [creativeProject, cwd, setWorkbenchPreference]);
  return { open: resolveWorkbenchOpen(chosenPreference ?? storedPreference, creativeProject), creativeProject, cwd, choose };
}
