import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { documentFormat } from "./document-content.js";
import { composerSeatOf, findSessionSlot, insideComposer, OWNED, topChatFlowOf, widthHandlesOf } from "./dsh-dom-contract.js";
import { creativeRelativePath, workbenchModeForPath, type FileMutationActivity, type WorkbenchMode } from "./file-activity.js";
import { isHumanDraft } from "./game-workspace-types.js";
import type { WorkspacePayload } from "./use-workspace.js";
import type { ColumnLayout, WorkbenchColumns } from "./workbench-columns.js";
import type { WorkbenchActions, WorkbenchStore } from "./workbench-memory.js";
import { compactPaneOf, showCompactPane } from "./workbench-panes.js";

/** Finds, and tags for the plugin's stylesheets, the DSH Session slot the workbench is portalled into. */
export function useWorkbenchSeat(sessionId: string): { readonly marker: RefObject<HTMLSpanElement | null>; readonly target: HTMLElement | undefined } {
  const marker = useRef<HTMLSpanElement>(null);
  const anchorRef = useRef<HTMLElement | null>(null);
  const [target, setTarget] = useState<HTMLElement>();
  useLayoutEffect(() => {
    const doc = marker.current?.ownerDocument;
    if (doc === undefined) return;
    anchorRef.current = null;
    let bodyObserver: MutationObserver | undefined;
    let detachObserver: MutationObserver | undefined;
    // DSH renders the same conversation content inside the right sidebar's subagent chats, so
    // only this Session's main column is a valid seat (see findSessionSlot).
    const watchForDetach = (anchor: HTMLElement): void => {
      detachObserver?.disconnect();
      detachObserver = new MutationObserver(() => {
        if (anchorRef.current?.isConnected === true) return;
        detachObserver?.disconnect();
        detachObserver = undefined;
        anchorRef.current = null;
        setTarget(undefined);
        startBodyScan();
      });
      for (let parent = anchor.parentElement; parent !== null; parent = parent.parentElement) {
        detachObserver.observe(parent, { childList: true });
        if (parent === doc.body) break;
      }
    };
    const locate = (): void => {
      if (anchorRef.current?.isConnected === true) return;
      const anchor = findSessionSlot(doc, sessionId);
      if (anchor === undefined) return;
      anchorRef.current = anchor;
      bodyObserver?.disconnect();
      bodyObserver = undefined;
      setTarget((current) => current === anchor ? current : anchor);
      watchForDetach(anchor);
    };
    const startBodyScan = (): void => {
      locate();
      if (anchorRef.current?.isConnected === true) return;
      bodyObserver?.disconnect();
      bodyObserver = new MutationObserver(locate);
      bodyObserver.observe(doc.body, { childList: true, subtree: true });
    };
    startBodyScan();
    return () => {
      bodyObserver?.disconnect();
      detachObserver?.disconnect();
    };
  }, [sessionId]);
  // The plugin's stylesheets select only plugin-owned attributes; tag the DSH elements they lay out.
  useLayoutEffect(() => {
    const scroller = target?.parentElement;
    if (target === undefined || scroller === undefined || scroller === null) return;
    target.setAttribute(OWNED.sessionSlot, "");
    scroller.setAttribute(OWNED.scroller, "");
    return () => {
      target.removeAttribute(OWNED.sessionSlot);
      scroller.removeAttribute(OWNED.scroller);
    };
  }, [target]);
  return { marker, target };
}

/** Attributes the bridge writes on DSH's scrollport while the workbench is open; all removed on close. */
const SCROLLER_LAYOUT_DATASET = [
  "ohStoryLayout", "ohStoryWorkbench", "ohPanes", "ohStoryTree"
] as const;

/** The narrow layout's 制作/文稿/对话, which floats over the end of the toolbar's first row. */
const PANE_SWITCH = ".oh-game-mobile-switcher";
const PINNED_TOOLBAR = ":is(.oh-story-workspace-toolbar, .oh-drama-workspace-toolbar)";

function typingInWorkbench(doc: Document): boolean {
  const active = doc.activeElement;
  return active !== null && active.matches("textarea, input, [contenteditable]") && active.closest(".oh-story-split-surface") !== null;
}

/** DSH moves its columns for longer than one frame after the window changes. */
const WINDOW_RESIZE_SETTLES_MS = 500;

export interface WorkbenchLayout extends Pick<ColumnLayout, "compact" | "drawer"> {
  readonly columns: WorkbenchColumns;
}

/** Publishes the open workbench's layout on DSH's scrollport and reports what does not fit side by side. */
export function useWorkbenchLayout({ target, open, workbench, workspace, opening, activities, columns, useStore, actions }: {
  readonly target: HTMLElement | undefined;
  readonly open: boolean;
  readonly workbench: WorkbenchMode;
  readonly workspace: WorkspacePayload | undefined;
  /** The workspace is still being read: the columns stand as they will with its files. */
  readonly opening: boolean;
  readonly activities: readonly FileMutationActivity[];
  readonly columns: WorkbenchColumns;
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
}): WorkbenchLayout {
  const studioPane = useStore((memory) => compactPaneOf(memory, workbench));
  const gameChatOpen = useStore((memory) => memory.gameChatOpen);
  const videoChatOpen = useStore((memory) => memory.videoChatOpen);
  const dramaChatOpen = useStore((memory) => memory.dramaChatOpen);
  const dramaFilesOpen = useStore((memory) => memory.dramaFilesOpen);
  const storyChatOpen = useStore((memory) => memory.storyChatOpen);
  const treeDrawerOpen = useStore((memory) => memory.treeDrawerOpen);
  const storySidebarCollapsed = useStore((memory) => memory.storySidebarCollapsed);
  const hasMissingStoryBuffer = useStore((memory) => Object.entries(memory.buffers).some(
    ([path, entry]) => entry.missing === true && workbenchModeForPath(path) === "story"
  ));
  const storyEmpty = useMemo(() => {
    if (workbench !== "story" || opening) return false;
    if (workspace?.files.some((file) => workbenchModeForPath(file.path) === "story") === true) return false;
    if (activities.some((activity) => {
      const path = creativeRelativePath(activity.path, workspace?.cwd);
      return path !== undefined && workbenchModeForPath(path) === "story";
    })) return false;
    return !hasMissingStoryBuffer;
  }, [activities, hasMissingStoryBuffer, opening, workbench, workspace?.cwd, workspace?.files]);
  /** Text being changed stays on screen when the room goes; opening a DSH sidebar moves the focus out of it. A file whose only view is its source is not being changed by being looked at. */
  const editing = useStore((memory) => (workbench === "story" || (workbench === "drama" ? memory.dramaPane === "documents" : workbench === "game" ? memory.gameTab === "design" : memory.videoTab === "docs"))
    && ((memory.editorMode === "source" && documentFormat(memory.selected).previewable) || (memory.selected !== undefined && isHumanDraft(memory.buffers[memory.selected]))));
  const latestEditing = useRef(editing);
  latestEditing.current = editing;
  const [fit, setFit] = useState<Pick<ColumnLayout, "compact" | "drawer">>({ compact: false, drawer: false });
  /** The last fit published on this scrollport; opening the workbench in a narrow place is not a change. */
  const published = useRef<{ readonly scroller: Element; readonly compact: boolean }>(undefined);
  const windowResizedAt = useRef(Number.NEGATIVE_INFINITY);
  /** The workbench whose studio made way for Chat, to be shown again when the room returns. */
  const showedChatFor = useRef<WorkbenchMode>(undefined);
  useLayoutEffect(() => {
    const scroller = target?.parentElement;
    if (scroller === undefined || scroller === null) return;
    if (!open) {
      published.current = undefined;
      return;
    }
    scroller.setAttribute(OWNED.open, "");
    const tagged = new Set<Element>();
    const tag = (element: Element | null, attribute: string): void => {
      if (element === null || element.hasAttribute(attribute)) return;
      element.setAttribute(attribute, "");
      tagged.add(element);
    };
    // The seat overlaps the Chat column here, so a reader parked at the tail has
    // to be carried across every layout pass; losing the tail does not merely
    // scroll it out of sight, it leaves the last lines behind the Composer.
    // Being parked cannot be read inside the pass — a reflow moves the tail
    // before the observer runs — and it cannot be read from scroll events alone
    // either: the Chat settles over several frames after a resize and every one
    // of those frames scrolls without the reader asking. So only a scroll the
    // reader actually drove releases the tail; reaching the bottom always
    // reclaims it.
    const parkedAtTail = (): boolean => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 8;
    let parked = parkedAtTail();
    let drivenAt = 0;
    const markDriven = (event: Event): void => {
      if (event.target instanceof Node && composerSeatOf(scroller)?.contains(event.target) === true) return;
      // A button click (for example switching the editor preview) is not a
      // scrollbar drag. Its subsequent reflow must not release the Chat tail.
      if (event.type === "pointerdown" && event.target !== scroller) return;
      drivenAt = performance.now();
    };
    const trackParked = (): void => {
      if (parkedAtTail()) parked = true;
      else if (performance.now() - drivenAt < 400) parked = false;
    };
    const publishWidths = (): void => {
      const { tree, chat } = columns.get();
      scroller.style.setProperty("--oh-story-files-width", `${String(tree?.width ?? 0)}px`);
      scroller.style.setProperty("--oh-story-chat-width", `${String(chat?.width ?? 0)}px`);
    };
    const followFit = (host: HTMLElement, compact: boolean, chatOpen: boolean): void => {
      const before = published.current?.scroller === host ? published.current : undefined;
      published.current = { scroller: host, compact };
      if (before === undefined) return;
      if (compact && !before.compact) {
        const bySidebar = performance.now() - windowResizedAt.current > WINDOW_RESIZE_SETTLES_MS;
        if (latestEditing.current || typingInWorkbench(host.ownerDocument)) {
          // Chat may be left over as the pane of an earlier narrow layout. A message being written keeps it.
          if (!insideComposer(host.ownerDocument.activeElement)) showCompactPane(actions, workbench, "studio");
        } else if (bySidebar && chatOpen && studioPane === "studio") {
          showedChatFor.current = workbench;
          showCompactPane(actions, workbench, "chat");
        }
      } else if (!compact && before.compact && showedChatFor.current !== undefined) {
        showCompactPane(actions, showedChatFor.current, "studio");
        showedChatFor.current = undefined;
      }
    };
    const publishLayout = (): void => {
      scroller.style.setProperty("--oh-story-scroll-height", `${String(scroller.clientHeight)}px`);
      // Drama's toolbar can take two rows; game and video lay theirs out inside their own studio.
      const toolbarHeight = scroller.querySelector(PINNED_TOOLBAR)?.getBoundingClientRect().height ?? 0;
      if (toolbarHeight > 0) scroller.style.setProperty("--oh-workbench-toolbar-height", `${String(Math.ceil(toolbarHeight))}px`);
      else scroller.style.removeProperty("--oh-workbench-toolbar-height");
      // Publish the seat's measured height beside DSH's own composer-height variable
      // rather than over it, so writing a variable DSH also owns can never turn into a
      // resize duel. DSH 0.1.2 grew the seat with the streaming Todo panel while
      // its variable reported the bare input height, and DSH 0.2.3-alpha.4
      // resets its variable to a registered 152px on the seat and inside the
      // transcript, so rules evaluated there read this measurement instead.
      // Publish only a real measurement: a valid 0px would override every CSS fallback.
      const seat = composerSeatOf(scroller);
      tag(seat, OWNED.composer);
      const seatHeight = seat?.getBoundingClientRect().height ?? 0;
      if (seatHeight > 0) scroller.style.setProperty("--oh-story-composer-height", `${String(seatHeight)}px`);
      else scroller.style.removeProperty("--oh-story-composer-height");
      scroller.dataset.ohStoryWorkbench = workbench;
      const chatOpen = { story: storyChatOpen, drama: dramaChatOpen, game: gameChatOpen, video: videoChatOpen }[workbench];
      const treeColumn = workbench === "story" ? !storyEmpty && !storySidebarCollapsed : workbench === "drama" && dramaFilesOpen;
      const width = scroller.clientWidth;
      const { compact, drawer } = columns.arrange({ width, workbench, treeOpen: treeColumn, chatOpen });
      publishWidths();
      scroller.dataset.ohStoryLayout = compact ? "compact" : width < (workbench === "game" || workbench === "video" ? 960 : 900) ? "medium" : "wide";
      scroller.dataset.ohPanes = compact ? studioPane : chatOpen ? "both" : "studio";
      const treeOpen = drawer ? treeDrawerOpen && !storyEmpty : treeColumn;
      // Beside Chat the switch is a row of its own, and there is no toolbar to keep clear of it.
      const switchWidth = compact && studioPane === "studio" ? scroller.querySelector(PANE_SWITCH)?.getBoundingClientRect().width ?? 0 : 0;
      if (switchWidth > 0) scroller.style.setProperty("--oh-pane-switch-width", `${String(Math.ceil(switchWidth))}px`);
      else scroller.style.removeProperty("--oh-pane-switch-width");
      scroller.dataset.ohStoryTree = !treeOpen ? "closed" : drawer ? "drawer" : "column";
      setFit((current) => current.compact === compact && current.drawer === drawer ? current : { compact, drawer });
      followFit(scroller, compact, chatOpen);
      if (parked) scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
    };
    const observer = new ResizeObserver(publishLayout);
    const observed = new WeakSet<Element>();
    // The official seat and Chat flow mount and remount independently of this
    // bridge. The flow is observed because a resized Chat keeps re-wrapping for
    // several frames afterwards: pinning once against the height the first frame
    // reports leaves the reader behind the Composer again once it settles.
    let flow: Element | null = null;
    const observePanes = (): void => {
      flow = topChatFlowOf(scroller);
      tag(flow, OWNED.chatFlow);
      const seat = composerSeatOf(scroller);
      tag(seat, OWNED.composer);
      for (const handle of widthHandlesOf(scroller)) tag(handle, OWNED.widthHandle);
      for (const pane of [seat, flow, scroller.querySelector(PINNED_TOOLBAR), scroller.querySelector(PANE_SWITCH)]) {
        if (pane === null || observed.has(pane)) continue;
        observed.add(pane);
        observer.observe(pane);
      }
    };
    const markWindowResized = (): void => { windowResizedAt.current = performance.now(); };
    globalThis.addEventListener("resize", markWindowResized);
    publishLayout();
    const stopWidths = columns.subscribe(publishWidths);
    scroller.addEventListener("scroll", trackParked, { passive: true });
    for (const driven of ["wheel", "touchmove", "pointerdown", "keydown"]) {
      scroller.addEventListener(driven, markDriven, { passive: true });
    }
    observer.observe(scroller);
    observePanes();
    const seats = new MutationObserver(() => { observePanes(); publishLayout(); });
    seats.observe(scroller, { childList: true });
    // The flow mounts below the seat's level, and streaming mutates it token by
    // token: look for it again only while the one found last is not connected.
    const panes = new MutationObserver(() => {
      if (flow?.isConnected === true) return;
      observePanes();
    });
    panes.observe(scroller, { childList: true, subtree: true });
    return () => {
      panes.disconnect();
      stopWidths();
      globalThis.removeEventListener("resize", markWindowResized);
      scroller.removeEventListener("scroll", trackParked);
      for (const driven of ["wheel", "touchmove", "pointerdown", "keydown"]) {
        scroller.removeEventListener(driven, markDriven);
      }
      observer.disconnect();
      seats.disconnect();
      scroller.removeAttribute(OWNED.open);
      for (const element of tagged) {
        element.removeAttribute(OWNED.composer);
        element.removeAttribute(OWNED.chatFlow);
        element.removeAttribute(OWNED.widthHandle);
      }
      scroller.style.removeProperty("--oh-story-scroll-height");
      scroller.style.removeProperty("--oh-workbench-toolbar-height");
      scroller.style.removeProperty("--oh-pane-switch-width");
      scroller.style.removeProperty("--oh-story-composer-height");
      scroller.style.removeProperty("--oh-story-files-width");
      scroller.style.removeProperty("--oh-story-chat-width");
      for (const key of SCROLLER_LAYOUT_DATASET) delete scroller.dataset[key];
    };
  }, [actions, columns, dramaChatOpen, dramaFilesOpen, gameChatOpen, open, storyChatOpen, storyEmpty, storySidebarCollapsed, studioPane, target, treeDrawerOpen, videoChatOpen, workbench]);
  return useMemo(() => ({ ...fit, columns }), [columns, fit]);
}

/** Takes the conversation beside the workbench to its end, where a sent message or an open question is. Both DSH and the layout above then stay there. */
export function showNewestMessage(surface: Element | null): void {
  const scroller = surface?.closest(`[${OWNED.open}]`);
  // After the pane that shows Chat is laid out.
  if (scroller != null) globalThis.requestAnimationFrame(() => { scroller.scrollTop = scroller.scrollHeight; });
}
