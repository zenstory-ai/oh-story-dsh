import { useEffect, type RefObject } from "react";
import type { WorkbenchMode } from "./file-activity.js";
import type { WorkbenchActions, WorkbenchStore } from "./workbench-memory.js";
import { onEscape } from "./workbench-ui.js";

/** Which of the directory, the studio and the conversation each workbench shows, and how that changes. */
export function useWorkbenchPanes({ workbench, compactLayout, useStore, actions }: {
  readonly workbench: WorkbenchMode;
  readonly compactLayout: boolean;
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
}) {
  const gamePane = useStore((memory) => memory.gamePane);
  const gameChatOpen = useStore((memory) => memory.gameChatOpen);
  const videoPane = useStore((memory) => memory.videoPane);
  const videoChatOpen = useStore((memory) => memory.videoChatOpen);
  const dramaPane = useStore((memory) => memory.dramaPane);
  const dramaFilesOpen = useStore((memory) => memory.dramaFilesOpen);
  const dramaChatOpen = useStore((memory) => memory.dramaChatOpen);
  const storyPane = useStore((memory) => memory.storyPane);
  const storyChatOpen = useStore((memory) => memory.storyChatOpen);
  const storyFilesOpen = useStore((memory) => memory.storyFilesOpen);
  const storySidebarCollapsed = useStore((memory) => memory.storySidebarCollapsed);
  /** At phone width the open conversation covers the whole drama studio, its tabs' panels and drawer included. */
  const dramaChatCovers = compactLayout && dramaChatOpen;
  const chatOpen = { story: storyChatOpen, drama: dramaChatOpen, game: gameChatOpen, video: videoChatOpen }[workbench];
  const compactPane = workbench === "game" ? gamePane : workbench === "video" ? videoPane : storyPane;
  return {
    dramaPane, dramaFilesOpen, dramaChatOpen, dramaChatCovers,
    dramaCanvasActive: workbench === "drama" && dramaPane === "canvas",
    dramaDirectoryOpen: dramaFilesOpen && !dramaChatCovers,
    storyChatOpen, storyFilesOpen, storySidebarCollapsed,
    storyDirectoryOpen: compactLayout ? storyFilesOpen : !storySidebarCollapsed,
    gameChatOpen, videoChatOpen,
    chatVisible: chatOpen && (!compactLayout || workbench === "drama" || compactPane === "chat"),
    compactPane,
    selectCompactPane: (pane: "studio" | "chat"): void => {
      if (workbench === "game") { actions.setGamePane(pane); if (pane === "chat") actions.setGameChatOpen(true); }
      else if (workbench === "video") { actions.setVideoPane(pane); if (pane === "chat") actions.setVideoChatOpen(true); }
      else { actions.setStoryPane(pane); if (pane === "chat") { actions.setStoryChatOpen(true); actions.setStoryFilesOpen(false); } }
    },
    /** Bring the conversation on screen, for a topic the creator wants to discuss. */
    openChat: (mode: WorkbenchMode): void => {
      if (mode === "drama") actions.setDramaChatOpen(true);
      else if (mode === "story") { actions.setStoryChatOpen(true); actions.setStoryPane("chat"); }
      else if (mode === "game") { actions.setGameChatOpen(true); actions.setGamePane("chat"); }
      else { actions.setVideoChatOpen(true); actions.setVideoPane("chat"); }
    },
    toggleDramaFiles: (): void => {
      actions.setDramaFilesOpen(dramaChatCovers || !dramaFilesOpen);
      if (compactLayout) actions.setDramaChatOpen(false);
    },
    toggleDramaChat: (): void => { actions.setDramaChatOpen(!dramaChatOpen); },
    toggleStoryDirectory: (): void => {
      if (compactLayout) actions.setStoryFilesOpen(!storyFilesOpen);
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

/** Escape or a press outside closes the compact layout's directory drawer. */
export function useDirectoryDrawerDismissal({ surfaceRef, workbench, compactLayout, panes: { dramaChatOpen, dramaFilesOpen, storyFilesOpen }, actions }: {
  readonly surfaceRef: RefObject<HTMLElement | null>;
  readonly workbench: WorkbenchMode;
  readonly compactLayout: boolean;
  readonly panes: WorkbenchPanes;
  readonly actions: WorkbenchActions;
}): void {
  useEffect(() => {
    const drama = workbench === "drama";
    if (!compactLayout || !(drama ? dramaFilesOpen && !dramaChatOpen : workbench === "story" && storyFilesOpen)) return;
    const close = drama ? actions.setDramaFilesOpen : actions.setStoryFilesOpen;
    const toggle = drama ? ".oh-drama-files-toggle" : ".oh-story-files-toggle";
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
  }, [actions, compactLayout, dramaChatOpen, dramaFilesOpen, storyFilesOpen, workbench]);
}
