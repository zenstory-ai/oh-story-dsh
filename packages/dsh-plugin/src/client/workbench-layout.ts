import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { composerSeatOf, findSessionSlot, OWNED, topChatFlowOf } from "./dsh-dom-contract.js";
import { creativeRelativePath, workbenchModeForPath, type FileMutationActivity, type WorkbenchMode } from "./file-activity.js";
import type { WorkspacePayload } from "./use-workspace.js";
import { trackLauncherSeam } from "./workbench-launcher.js";
import type { WorkbenchStore } from "./workbench-memory.js";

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
  "ohStoryLayout", "ohStoryWorkbench", "ohStudioPane", "ohGameChat", "ohVideoChat",
  "ohDramaChat", "ohDramaFiles", "ohStoryChat", "ohStoryFiles", "ohStorySidebar", "emptyStory"
] as const;

/** Publishes the open workbench's layout on DSH's scrollport and reports whether it is compact. */
export function useWorkbenchLayout({ target, open, workbench, workspace, opening, activities, useStore }: {
  readonly target: HTMLElement | undefined;
  readonly open: boolean;
  readonly workbench: WorkbenchMode;
  readonly workspace: WorkspacePayload | undefined;
  /** The workspace is still being read: the columns stand as they will with its files. */
  readonly opening: boolean;
  readonly activities: readonly FileMutationActivity[];
  readonly useStore: WorkbenchStore;
}): boolean {
  const gamePane = useStore((memory) => memory.gamePane);
  const gameChatOpen = useStore((memory) => memory.gameChatOpen);
  const videoChatOpen = useStore((memory) => memory.videoChatOpen);
  const videoPane = useStore((memory) => memory.videoPane);
  const dramaChatOpen = useStore((memory) => memory.dramaChatOpen);
  const dramaFilesOpen = useStore((memory) => memory.dramaFilesOpen);
  const storyPane = useStore((memory) => memory.storyPane);
  const storyChatOpen = useStore((memory) => memory.storyChatOpen);
  const storyFilesOpen = useStore((memory) => memory.storyFilesOpen);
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
  const [compactLayout, setCompactLayout] = useState(false);
  useLayoutEffect(() => {
    const scroller = target?.parentElement;
    if (scroller === undefined || scroller === null) return;
    if (!open) {
      setCompactLayout(false);
      return trackLauncherSeam(scroller);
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
    const publishLayout = (): void => {
      scroller.style.setProperty("--oh-story-scroll-height", `${String(scroller.clientHeight)}px`);
      const dramaToolbarHeight = scroller.querySelector(".oh-drama-workspace-toolbar")?.getBoundingClientRect().height;
      if (dramaToolbarHeight !== undefined && dramaToolbarHeight > 0) {
        scroller.style.setProperty("--oh-drama-toolbar-height", `${String(Math.ceil(dramaToolbarHeight))}px`);
      } else {
        scroller.style.removeProperty("--oh-drama-toolbar-height");
      }
      const storyToolbarHeight = scroller.querySelector(".oh-story-workspace-toolbar")?.getBoundingClientRect().height;
      if (storyToolbarHeight !== undefined && storyToolbarHeight > 0) {
        scroller.style.setProperty("--oh-story-toolbar-height", `${String(Math.ceil(storyToolbarHeight))}px`);
      } else {
        scroller.style.removeProperty("--oh-story-toolbar-height");
      }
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
      scroller.dataset.ohGameChat = gameChatOpen ? "open" : "closed";
      scroller.dataset.ohVideoChat = videoChatOpen ? "open" : "closed";
      scroller.dataset.ohDramaChat = dramaChatOpen ? "open" : "closed";
      scroller.dataset.ohDramaFiles = dramaFilesOpen ? "open" : "closed";
      scroller.dataset.ohStoryChat = storyChatOpen ? "open" : "closed";
      scroller.dataset.ohStoryFiles = storyFilesOpen ? "open" : "closed";
      scroller.dataset.ohStorySidebar = storySidebarCollapsed ? "collapsed" : "open";
      if (storyEmpty) scroller.dataset.emptyStory = "true";
      else delete scroller.dataset.emptyStory;
      const studioPane = workbench === "video" ? videoPane : workbench === "story" ? storyPane : gamePane;
      scroller.dataset.ohStudioPane = studioPane;
      const compactAt = workbench === "game" || workbench === "video" ? 720 : 620;
      const mediumAt = workbench === "game" || workbench === "video" ? 960 : 900;
      const layout = scroller.clientWidth < compactAt ? "compact" : scroller.clientWidth < mediumAt ? "medium" : "wide";
      if (scroller.dataset.ohStoryLayout !== layout) scroller.dataset.ohStoryLayout = layout;
      setCompactLayout((current) => current === (layout === "compact") ? current : layout === "compact");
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
      const dramaToolbar = scroller.querySelector(".oh-drama-workspace-toolbar");
      const storyToolbar = scroller.querySelector(".oh-story-workspace-toolbar");
      for (const pane of [seat, flow, dramaToolbar, storyToolbar]) {
        if (pane === null || observed.has(pane)) continue;
        observed.add(pane);
        observer.observe(pane);
      }
    };
    publishLayout();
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
      }
      scroller.style.removeProperty("--oh-story-scroll-height");
      scroller.style.removeProperty("--oh-drama-toolbar-height");
      scroller.style.removeProperty("--oh-story-toolbar-height");
      scroller.style.removeProperty("--oh-story-composer-height");
      for (const key of SCROLLER_LAYOUT_DATASET) delete scroller.dataset[key];
    };
  }, [dramaChatOpen, dramaFilesOpen, gameChatOpen, gamePane, open, storyChatOpen, storyEmpty, storyFilesOpen, storyPane, storySidebarCollapsed, target, videoChatOpen, videoPane, workbench]);
  return compactLayout;
}
