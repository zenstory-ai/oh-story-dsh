import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { DocumentBuffers } from "./document-buffers.js";
import { episodeDirectoryForPath, episodeDocumentToReveal } from "./drama-production.js";
import { creativeRelativePath, dramaProjectFolders, initialWorkbenchMode, preferredWorkbenchFile, workbenchModeForPath, workbenchWithWork, type WorkbenchMode } from "./file-activity.js";
import { groupForPath } from "./file-tree.js";
import type { WorkspacePayload } from "./use-workspace.js";
import { showCompactPane } from "./workbench-panes.js";
import type { WorkbenchActions, WorkbenchStore } from "./workbench-memory.js";

/** Returns what to call before a switch, so a switch made from the workbench tabs leaves the keyboard on them. */
export function useWorkbenchTabFocus(surfaceRef: RefObject<HTMLElement | null>, workbench: WorkbenchMode): () => void {
  const followWorkbenchTabFocus = useRef(false);
  useLayoutEffect(() => {
    if (!followWorkbenchTabFocus.current) return;
    followWorkbenchTabFocus.current = false;
    // Drama moves the same navigation into its workspace toolbar. Keep keyboard
    // focus on the newly mounted switcher trigger, not its detached predecessor.
    const triggers = surfaceRef.current?.querySelectorAll<HTMLButtonElement>('[data-oh-story-mode-tabs] .oh-workbench-switcher-trigger');
    Array.from(triggers ?? []).find((trigger) => trigger.getClientRects().length > 0)?.focus();
  }, [workbench]);
  return () => {
    const focused = surfaceRef.current?.ownerDocument.activeElement;
    followWorkbenchTabFocus.current = focused?.closest("[data-oh-story-mode-tabs]") != null;
  };
}

/** Which workbench and which file the creator is looking at. */
export function useWorkbenchNavigation({ workspace, workbench, workbenchModes, selected, rememberEditorPosition, keepTabFocus, useStore, actions }: {
  readonly workspace: WorkspacePayload | undefined;
  readonly workbench: WorkbenchMode;
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly selected: string | undefined;
  readonly rememberEditorPosition: () => void;
  readonly keepTabFocus: () => void;
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
}) {
  const { setWorkbench, setSelected, setEditorMode, setExpanded, setGameTab, setGameProjectId, setVideoTab, setVideoProjectId } = actions;
  const gameTab = useStore((memory) => memory.gameTab);
  const videoTab = useStore((memory) => memory.videoTab);
  const dramaEpisode = useStore((memory) => memory.dramaEpisode);
  /** The selection whose reading mode is settled; any other selection gets its default mode. */
  const modeSelection = useRef(selected);
  // A Session starts on 小说; once per workspace, move to the workbench that actually holds work.
  // A blank workspace does not use up that once: the first work the Agent creates there (a
  // drama started from the 编短剧 card, say) still picks its workbench when it appears. Work in a
  // hidden workbench still counts as work, so restoring hidden tabs never re-runs the choice.
  const initialWorkbenchFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (workspace === undefined || initialWorkbenchFor.current === workspace.cwd) return;
    if (workbenchWithWork(workbench, workspace.files, workspace.games, workspace.videos) === undefined) return;
    initialWorkbenchFor.current = workspace.cwd;
    setWorkbench(initialWorkbenchMode(workbench,
      workspace.files.filter((file) => workbenchModes.includes(workbenchModeForPath(file.path) ?? "story")),
      workbenchModes.includes("game") ? workspace.games : [],
      workbenchModes.includes("video") ? workspace.videos : []));
  }, [setWorkbench, workbench, workbenchModes, workspace]);

  const expandPath = useCallback((path: string): void => {
    const segments = path.split("/");
    const ancestors = [groupForPath(path)];
    for (let index = 1; index < segments.length - 1; index += 1) ancestors.push(segments.slice(0, index + 1).join("/"));
    setExpanded((current) => {
      const next = { ...current };
      for (const ancestor of ancestors) next[ancestor] = true;
      return next;
    });
  }, []);

  const revealPath = useCallback((path: string): void => {
    const nextWorkbench = workbenchModeForPath(path) ?? "story";
    if (!workbenchModes.includes(nextWorkbench)) return;
    rememberEditorPosition();
    // An explicit switch settles the once-per-workspace initial choice.
    initialWorkbenchFor.current = workspace?.cwd;
    setWorkbench(nextWorkbench);
    if (nextWorkbench === "game") {
      modeSelection.current = path;
      setEditorMode("preview");
      const project = workspace?.games.find((item) => path.startsWith(`${item.root}/`));
      if (project !== undefined) setGameProjectId(project.id);
      if (!path.includes("/build/app/")) setGameTab("design");
    }
    if (nextWorkbench === "video") {
      modeSelection.current = path;
      setEditorMode("preview");
      const project = workspace?.videos.find((item) => path.startsWith(`${item.root}/`));
      if (project !== undefined) setVideoProjectId(project.id);
      if (!/\.(?:mp4|mov|webm|mkv)$/iu.test(path)) setVideoTab("docs");
    }
    setSelected(path);
    expandPath(path);
  }, [expandPath, rememberEditorPosition, setEditorMode, setGameProjectId, setVideoProjectId, setVideoTab, workbenchModes, workspace?.games, workspace?.videos]);

  const selectWorkbench = (next: WorkbenchMode): void => {
    if (!workbenchModes.includes(next)) return;
    keepTabFocus();
    initialWorkbenchFor.current = workspace?.cwd;
    if (next !== workbench) {
      rememberEditorPosition();
      setEditorMode("preview");
    }
    setWorkbench(next);
    if (next === "game" || next === "video") {
      if ((next === "game" && gameTab === "preview") || (next === "video" && videoTab === "preview")) {
        setSelected(undefined);
      }
      return;
    }
    const preferred = workspace === undefined ? undefined : preferredWorkbenchFile(workspace.files, next);
    // The episode picker survives the trip to another workbench, so 文稿 must reopen that episode.
    const target = next === "drama" ? episodeDocumentToReveal(workspace?.files ?? [], dramaEpisode, preferred) ?? preferred : preferred;
    if (target === undefined) setSelected(undefined);
    else revealPath(target);
  };
  return { expandPath, revealPath, selectWorkbench, modeSelection, initialWorkbenchFor };
}

export type WorkbenchNavigation = ReturnType<typeof useWorkbenchNavigation>;

/** Selects a document of the current workbench whenever the selection does not belong to it. */
export function useFallbackSelection({ workspace, workspaceLoading, workbench, selected, buffers, activityPath, activeProjectRoot, useStore, actions }: {
  readonly workspace: WorkspacePayload | undefined;
  readonly workspaceLoading: boolean;
  readonly workbench: WorkbenchMode;
  readonly selected: string | undefined;
  readonly buffers: DocumentBuffers["buffers"];
  readonly activityPath: string | undefined;
  readonly activeProjectRoot: string | undefined;
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
}): void {
  const setSelected = actions.setSelected;
  const gameTab = useStore((memory) => memory.gameTab);
  const videoTab = useStore((memory) => memory.videoTab);
  useEffect(() => {
    if (workspaceLoading) return;
    if (activityPath !== undefined) return;
    if ((workbench === "game" && gameTab !== "design") || (workbench === "video" && videoTab !== "docs")) return;
    const matchesWorkbench = selected !== undefined
      && ((workspace?.files.some((file) => file.path === selected) ?? false) || buffers[selected] !== undefined)
      && workbenchModeForPath(selected) === workbench
      && (activeProjectRoot === undefined || selected.startsWith(`${activeProjectRoot}/`));
    if (matchesWorkbench) return;
    const scopedFiles = activeProjectRoot === undefined
      ? (workspace?.files ?? [])
      : (workspace?.files ?? []).filter((file) => file.path.startsWith(`${activeProjectRoot}/`));
    setSelected(workspace === undefined ? undefined : preferredWorkbenchFile(scopedFiles, workbench));
  }, [activeProjectRoot, activityPath, buffers, gameTab, selected, videoTab, workbench, workspace, workspaceLoading]);
}

/** Opens a workspace file that the creator clicks in DSH's Chat in the workbench instead, unless its workbench is hidden. */
export function useOfficialFileLinks({ surfaceRef, enabled, workspace, workbenchModes, compactLayout, revealPath, actions }: {
  readonly surfaceRef: RefObject<HTMLElement | null>;
  readonly enabled: boolean;
  readonly workspace: WorkspacePayload | undefined;
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly compactLayout: boolean;
  readonly revealPath: (path: string) => void;
  readonly actions: WorkbenchActions;
}): void {
  useEffect(() => {
    if (!enabled || workspace === undefined) return;
    const sessionSurface = surfaceRef.current?.parentElement;
    if (sessionSurface === undefined || sessionSurface === null) return;
    const knownPaths = new Set(workspace.files.map((file) => file.path));
    const projects = dramaProjectFolders(workspace.files);
    const followOfficialFileLink = (event: MouseEvent): void => {
      const origin = event.target;
      if (!(origin instanceof Element)) return;
      const control = origin.closest<HTMLElement>("button, a");
      if (control === null || control.closest(".oh-story-split-surface") !== null) return;
      const candidates = [control.title, control.getAttribute("aria-label"), control.textContent];
      for (const candidate of candidates) {
        const path = creativeRelativePath(candidate?.trim().replace(/^(?:Open|打开)\s+/u, ""), workspace.cwd, projects);
        if (path === undefined || !knownPaths.has(path)) continue;
        const mode = workbenchModeForPath(path);
        if (!workbenchModes.includes(mode ?? "story")) return;
        event.preventDefault();
        event.stopPropagation();
        revealPath(path);
        // Chat has the whole surface, so the document would open out of sight.
        if (compactLayout && mode !== undefined) showCompactPane(actions, mode, "studio");
        if (mode === "drama") { actions.setDramaPane("documents"); actions.setDramaFilesOpen(true); actions.setDramaEpisode(episodeDirectoryForPath(path)); }
        break;
      }
    };
    sessionSurface.addEventListener("click", followOfficialFileLink, true);
    return () => { sessionSurface.removeEventListener("click", followOfficialFileLink, true); };
  }, [actions, compactLayout, enabled, revealPath, surfaceRef, workbenchModes, workspace]);
}
