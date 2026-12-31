import { useEffect, useState, type RefObject } from "react";
import { episodeDirectoryForPath } from "./drama-production.js";
import { workbenchModeForPath, workbenchWithWork, type WorkbenchMode } from "./file-activity.js";
import type { WorkspacePayload } from "./use-workspace.js";
import type { WorkbenchActions } from "./workbench-memory.js";
import type { WorkbenchNavigation } from "./workbench-navigation.js";
import { workbenchPreferenceStorage, type WorkbenchPreferenceStorage } from "./workbench-presence.js";

/** What a workbench had on screen. */
export interface OpenedWork {
  readonly workbench: WorkbenchMode;
  /** The document that filled it, if one did. */
  readonly path?: string | undefined;
  /** The drama episode, or the game or video project. */
  readonly project?: string | undefined;
  /** The Session's last production intent it had followed by then. */
  readonly intentSeq?: number | undefined;
}

export const LAST_OPENED_KEY = "oh-story.last-opened";
/** Sessions and folders together; the ones not seen for longest go first. */
const MAX_REMEMBERED = 100;

const sessionKey = (sessionId: string): string => `session:${sessionId}`;
const folderKey = (cwd: string): string => `folder:${cwd}`;

function openedWork(value: unknown): OpenedWork | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { workbench, path, project, intentSeq } = value as Readonly<Record<string, unknown>>;
  if (workbench !== "story" && workbench !== "drama" && workbench !== "game" && workbench !== "video") return undefined;
  return {
    workbench,
    path: typeof path === "string" ? path : undefined,
    project: typeof project === "string" ? project : undefined,
    intentSeq: typeof intentSeq === "number" ? intentSeq : undefined
  };
}

/** Newest first. Damaged entries are left out. */
function readAll(storage: WorkbenchPreferenceStorage | undefined): readonly (readonly [string, OpenedWork])[] {
  try {
    const entries: unknown = JSON.parse(storage?.getItem(LAST_OPENED_KEY) ?? "[]");
    if (!Array.isArray(entries)) return [];
    return entries.flatMap((entry: unknown) => {
      if (!Array.isArray(entry) || typeof entry[0] !== "string") return [];
      const work = openedWork(entry[1]);
      return work === undefined ? [] : [[entry[0], work] as const];
    });
  } catch { return []; }
}

export function sessionLastOpened(storage: WorkbenchPreferenceStorage | undefined, sessionId: string): OpenedWork | undefined {
  return readAll(storage).find(([key]) => key === sessionKey(sessionId))?.[1];
}

function folderLastOpened(storage: WorkbenchPreferenceStorage | undefined, cwd: string): OpenedWork | undefined {
  return readAll(storage).find(([key]) => key === folderKey(cwd))?.[1];
}

export function rememberLastOpened(storage: WorkbenchPreferenceStorage | undefined, sessionId: string, cwd: string, { intentSeq, ...work }: OpenedWork): void {
  const own = [sessionKey(sessionId), folderKey(cwd)];
  const next = [[own[0], { ...work, intentSeq }], [own[1], work], ...readAll(storage).filter(([key]) => !own.includes(key))].slice(0, MAX_REMEMBERED);
  // Private windows and blocked site data refuse to persist; the page keeps its own memory.
  try { storage?.setItem(LAST_OPENED_KEY, JSON.stringify(next)); }
  catch { /* the next visit then starts on the first document, as a first visit does */ }
}

/**
 * Opens once what this Session had on screen before the page was loaded, or for a Session new to this
 * browser what its folder had, and keeps the record current. A document that is no longer listed
 * stays closed. Runs after the hooks that choose a default document, so that its choice wins; what the
 * Agent asked for since then goes before it.
 */
export function useLastOpened({ sessionId, workspace, firstVisit, session, shown: { workbench, path, project, intentSeq }, writing, asked, workbenchModes, navigation: { revealPath, initialWorkbenchFor }, actions }: {
  readonly sessionId: string;
  readonly workspace: WorkspacePayload | undefined;
  /** This page has no memory of the Session yet. */
  readonly firstVisit: boolean;
  /** This Session's record from before the page was loaded. */
  readonly session: OpenedWork | undefined;
  readonly shown: OpenedWork;
  /** The Agent is writing, and what it writes is on its way to the screen. */
  readonly writing: boolean;
  /** The Agent's own request to show something has already moved the workbench. */
  readonly asked: RefObject<boolean>;
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly navigation: Pick<WorkbenchNavigation, "revealPath" | "initialWorkbenchFor">;
  readonly actions: WorkbenchActions;
}): void {
  const [storage] = useState(workbenchPreferenceStorage);
  // State, so that what stands on screen once the restoring below is done gets recorded, also when it changed nothing.
  const [settled, setSettled] = useState(!firstVisit);

  useEffect(() => {
    if (!settled || workspace === undefined) return;
    // A look at a workbench without work must not become what the next visit opens.
    if (workbenchWithWork(workbench, workspace.files, workspace.games, workspace.videos) !== workbench) return;
    rememberLastOpened(storage, sessionId, workspace.cwd, { workbench, path, project, intentSeq });
  }, [intentSeq, path, project, sessionId, settled, storage, workbench, workspace]);

  useEffect(() => {
    if (settled || workspace === undefined) return;
    setSettled(true);
    const work = session ?? folderLastOpened(storage, workspace.cwd);
    if (work === undefined || writing || asked.current || !workbenchModes.includes(work.workbench)) return;
    if (workbenchWithWork(work.workbench, workspace.files, workspace.games, workspace.videos) !== work.workbench) return;
    if (work.workbench === "drama") actions.setDramaEpisode(work.project);
    if (work.workbench === "game" && workspace.games.some(({ id }) => id === work.project)) actions.setGameProjectId(work.project);
    if (work.workbench === "video" && workspace.videos.some(({ id }) => id === work.project)) actions.setVideoProjectId(work.project);
    if (work.path !== undefined && workbenchModeForPath(work.path) === work.workbench && workspace.files.some((file) => file.path === work.path)) {
      if (work.workbench === "drama") {
        actions.setDramaPane("documents");
        actions.setDramaFilesOpen(true);
        actions.setDramaEpisode(episodeDirectoryForPath(work.path) ?? work.project);
      }
      revealPath(work.path);
      return;
    }
    initialWorkbenchFor.current = workspace.cwd;
    actions.setWorkbench(work.workbench);
  }, [actions, asked, initialWorkbenchFor, revealPath, session, settled, storage, workbenchModes, workspace, writing]);
}
