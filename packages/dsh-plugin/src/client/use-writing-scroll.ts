import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { AgentActivity, AgentFollowing } from "./agent-follow.js";
import { editorText, type GameDocumentBuffer } from "./game-workspace-types.js";

/** Room kept under the newest line, and how close to the end still counts as being there. */
const TAIL_ROOM_PX = 64;

/** Where the newest text ends in a streamed preview of an edit: before whatever it shares with the old ending. */
export function writtenEnd(saved: string, streamed: string): number {
  const most = Math.min(saved.length, streamed.length);
  let shared = 0;
  while (shared < most && saved[saved.length - 1 - shared] === streamed[streamed.length - 1 - shared]) shared += 1;
  return streamed.length - shared;
}

/** The height of the text up to `offset`, soft wraps included. */
function heightUpTo(box: HTMLTextAreaElement, offset: number): number {
  const ruler = box.cloneNode(false) as HTMLTextAreaElement;
  ruler.removeAttribute("aria-label");
  ruler.style.cssText = `position:absolute;visibility:hidden;width:${String(box.offsetWidth)}px;height:0;min-height:0;`;
  ruler.value = box.value.slice(0, offset);
  box.after(ruler);
  const height = ruler.scrollHeight - (Number.parseFloat(getComputedStyle(box).paddingBottom) || 0);
  ruler.remove();
  return height;
}

/**
 * Keeps the newest text of the Agent's write in view until the creator scrolls away from it, and
 * again once they scroll back to the end.
 */
export function useWritingScroll({ textareaRef, agent: { activity, activityPath }, following: { paused, pause, resume }, selected, buffer, editorMode }: {
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly agent: AgentActivity;
  readonly following: AgentFollowing;
  readonly selected: string | undefined;
  readonly buffer: GameDocumentBuffer | undefined;
  readonly editorMode: string;
}): void {
  const writing = activityPath !== undefined && activityPath === selected && buffer?.source === "agent" && editorMode === "source";
  const wholeFile = activity?.operation === "replace-file";
  /** The offset this hook scrolled to; anything else is the creator reading elsewhere. */
  const placed = useRef(0);

  useLayoutEffect(() => {
    const box = textareaRef.current;
    if (!writing || paused || box === null) return;
    const end = wholeFile ? box.value.length : writtenEnd(editorText(buffer.saved), box.value);
    if (end === box.value.length) box.scrollTop = box.scrollHeight;
    else {
      const bottom = heightUpTo(box, end);
      const visible = bottom <= box.scrollTop + box.clientHeight && bottom - TAIL_ROOM_PX >= box.scrollTop;
      if (!visible) box.scrollTop = bottom + TAIL_ROOM_PX - box.clientHeight;
    }
    placed.current = box.scrollTop;
  }, [buffer?.content, buffer?.saved, paused, textareaRef, wholeFile, writing]);

  useEffect(() => {
    const box = textareaRef.current;
    if (!writing || box === null) return;
    const onScroll = (): void => {
      const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight <= TAIL_ROOM_PX;
      // A box that grew or re-wrapped clamps its own offset, and then it stands at the end.
      if (!paused && !atEnd && Math.abs(box.scrollTop - placed.current) > 1) pause();
      else if (paused && atEnd && wholeFile) resume();
    };
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => { box.removeEventListener("scroll", onScroll); };
  }, [pause, paused, resume, textareaRef, wholeFile, writing]);
}
