import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { WorkbenchMode } from "./file-activity.js";
import type { WorkbenchColumns } from "./workbench-columns.js";
import type { WorkbenchActions, WorkbenchMemory, WorkbenchStore } from "./workbench-memory.js";
import { onEscape } from "./workbench-ui.js";

/** How long a new Session's Composer may take to be ready for the cursor. */
const COMPOSER_MOUNTS_MS = 3_000;

/** The pane a compact workbench shows. */
export function compactPaneOf(memory: WorkbenchMemory, workbench: WorkbenchMode): "studio" | "chat" {
  return memory[({ story: "storyPane", drama: "dramaCompactPane", game: "gamePane", video: "videoPane" } as const)[workbench]];
}

export function showCompactPane(actions: WorkbenchActions, workbench: WorkbenchMode, pane: "studio" | "chat"): void {
  ({ story: actions.setStoryPane, drama: actions.setDramaCompactPane, game: actions.setGamePane, video: actions.setVideoPane })[workbench](pane);
}

/**
 * A blank Session has nothing but its Composer to start with: shows Chat in every workbench, beside
 * the work or, where only one fits, instead of it, and puts the cursor there. Only once, so putting
 * Chat away stays the creator's choice. Runs after the layout, which tells whether both fit.
 */
export function useBlankSessionChat({ blank, unseen, open, seated, columns, focusChat, actions }: {
  readonly blank: boolean;
  /** Neither this page nor this browser has shown the Session before. */
  readonly unseen: boolean;
  readonly open: boolean;
  /** The workbench has its place beside DSH's Chat. */
  readonly seated: boolean;
  readonly columns: WorkbenchColumns;
  readonly focusChat: () => void;
  readonly actions: WorkbenchActions;
}): void {
  const pending = useRef(unseen);
  const focusing = useRef(false);
  useLayoutEffect(() => {
    if (!pending.current || !blank || !open || !seated) return;
    pending.current = false;
    focusing.current = true;
    for (const show of [actions.setStoryChatOpen, actions.setDramaChatOpen, actions.setGameChatOpen, actions.setVideoChatOpen]) show(true);
    // Beside the work the narrow pane stays the work, which a window made narrower later must not replace.
    if (columns.get().compact) for (const workbench of ["story", "drama", "game", "video"] as const) showCompactPane(actions, workbench, "chat");
  }, [actions, blank, columns, open, seated]);
  useEffect(() => {
    if (!focusing.current || !seated) return;
    // The Composer cannot take the cursor before its column has been laid out, and on a slow machine DSH
    // mounts it later still: ask again until the cursor stays, the creator does something, or time is up.
    const until = performance.now() + COMPOSER_MOUNTS_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => { focusing.current = false; leave(); };
    const place = (): void => {
      if (document.activeElement?.matches("input, textarea, [contenteditable]") === true || performance.now() > until) { done(); return; }
      focusChat();
      timer = globalThis.setTimeout(place, 100);
    };
    const frame = globalThis.requestAnimationFrame(place);
    const leave = (): void => {
      globalThis.cancelAnimationFrame(frame);
      globalThis.clearTimeout(timer);
      for (const act of ["pointerdown", "keydown"]) globalThis.removeEventListener(act, done, true);
    };
    for (const act of ["pointerdown", "keydown"]) globalThis.addEventListener(act, done, true);
    return leave;
  }, [blank, focusChat, open, seated]);
}

/** Which of the directory, the studio and the conversation each workbench shows, and how that changes. */
export function useWorkbenchPanes({ workbench, compactLayout, treeDrawer, useStore, actions }: {
  readonly workbench: WorkbenchMode;
  readonly compactLayout: boolean;
  readonly treeDrawer: boolean;
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
}) {
  const gameChatOpen = useStore((memory) => memory.gameChatOpen);
  const videoChatOpen = useStore((memory) => memory.videoChatOpen);
  const dramaPane = useStore((memory) => memory.dramaPane);
  const dramaFilesOpen = useStore((memory) => memory.dramaFilesOpen);
  const dramaChatOpen = useStore((memory) => memory.dramaChatOpen);
  const storyChatOpen = useStore((memory) => memory.storyChatOpen);
  const treeDrawerOpen = useStore((memory) => memory.treeDrawerOpen);
  const storySidebarCollapsed = useStore((memory) => memory.storySidebarCollapsed);
  const compactPane = useStore((memory) => compactPaneOf(memory, workbench));
  const chatOpen = { story: storyChatOpen, drama: dramaChatOpen, game: gameChatOpen, video: videoChatOpen }[workbench];
  const treeOpen = treeDrawer ? treeDrawerOpen : workbench === "drama" ? dramaFilesOpen : !storySidebarCollapsed;
  /** Bring the conversation on screen, for a topic the creator wants to discuss. */
  const openChat = (mode: WorkbenchMode): void => {
    ({ story: actions.setStoryChatOpen, drama: actions.setDramaChatOpen, game: actions.setGameChatOpen, video: actions.setVideoChatOpen })[mode](true);
    showCompactPane(actions, mode, "chat");
  };
  return {
    dramaPane, dramaChatOpen,
    dramaCanvasActive: workbench === "drama" && dramaPane === "canvas",
    storyChatOpen,
    treeOpen,
    gameChatOpen, videoChatOpen,
    chatVisible: chatOpen && (!compactLayout || compactPane === "chat"),
    compactPane,
    openChat,
    selectCompactPane: (pane: "studio" | "chat"): void => {
      if (pane === "studio") { showCompactPane(actions, workbench, pane); return; }
      openChat(workbench);
      actions.setTreeDrawerOpen(false);
    },
    toggleDramaChat: (): void => { actions.setDramaChatOpen(!dramaChatOpen); if (dramaChatOpen) actions.setDramaCompactPane("studio"); },
    toggleTree: (): void => {
      if (treeDrawer) actions.setTreeDrawerOpen(!treeDrawerOpen);
      else if (workbench === "drama") actions.setDramaFilesOpen(!dramaFilesOpen);
      else actions.setStorySidebarCollapsed(!storySidebarCollapsed);
    },
    toggleStoryChat: (): void => { const next = !storyChatOpen; actions.setStoryChatOpen(next); if (!next) actions.setStoryPane("studio"); },
    // The Chat button is wide-layout only; 制作/对话 owns the pane below 720px.
    setVideoChatVisible: (visible: boolean): void => {
      actions.setVideoChatOpen(visible);
      if (!visible) actions.setVideoPane("studio");
    },
    setGameChatVisible: (visible: boolean): void => {
      actions.setGameChatOpen(visible);
      if (!visible) actions.setGamePane("studio");
    }
  };
}

export type WorkbenchPanes = ReturnType<typeof useWorkbenchPanes>;

/** Escape or a press outside closes the directory drawer. */
export function useDirectoryDrawerDismissal({ surfaceRef, workbench, treeDrawer, panes: { treeOpen }, actions }: {
  readonly surfaceRef: RefObject<HTMLElement | null>;
  readonly workbench: WorkbenchMode;
  readonly treeDrawer: boolean;
  readonly panes: WorkbenchPanes;
  readonly actions: WorkbenchActions;
}): void {
  useEffect(() => {
    if (!treeDrawer || !treeOpen || (workbench !== "story" && workbench !== "drama")) return;
    const close = actions.setTreeDrawerOpen;
    const toggle = `.oh-${workbench}-files-toggle`;
    const stopEscape = onEscape(() => surfaceRef.current, () => {
      close(false);
      globalThis.requestAnimationFrame(() => {
        surfaceRef.current?.querySelector<HTMLButtonElement>(toggle)?.focus();
      });
    });
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".oh-story-tree") !== null || target.closest(toggle) !== null) return;
      close(false);
    };
    globalThis.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      stopEscape();
      globalThis.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [actions, surfaceRef, treeDrawer, treeOpen, workbench]);
}
