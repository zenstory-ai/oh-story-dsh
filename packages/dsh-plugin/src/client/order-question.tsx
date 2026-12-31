import { useEffect, useRef } from "react";
import type { UnseenJob } from "./production-media-runs.js";
import { onEscape } from "./workbench-ui.js";

/**
 * What the creator has answered about one order. The two questions cost different things, so one yes
 * never stands for the other; it is carried along while the other question is asked.
 */
export interface OrderAnswers {
  /** Go on although no service of this kind is connected. */
  readonly withoutService?: true;
  /** The earlier jobs, by ID, the creator agreed to repeat. A job that turns up later is asked about again. */
  readonly repeating?: readonly string[];
}

export function agreedToRepeat(unseen: readonly UnseenJob[], { repeating = [] }: OrderAnswers): boolean {
  return unseen.every(({ id }) => repeating.includes(id));
}

/**
 * Asks before a paid order that may repeat one still going on out of sight. It takes the focus, which
 * also scrolls it into view, and starts on 取消, so that a repeated Enter never pays.
 */
export function OrderQuestion({ text, onConfirm, onCancel }: {
  readonly text: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const trigger = document.activeElement;
    cancel.current?.focus();
    return () => { if (trigger instanceof HTMLElement) trigger.focus(); };
  }, [text]);
  useEffect(() => onEscape(() => group.current, onCancel), [onCancel]);
  return <div ref={group} className="oh-notice" role="alertdialog" aria-label="确认重新生成" aria-describedby="oh-story-order-question">
    <span id="oh-story-order-question" className="oh-notice-message">{text}</span>
    <button type="button" className="oh-notice-action oh-confirm-danger" onClick={onConfirm}>仍要重新生成</button>
    <button ref={cancel} type="button" className="oh-notice-action" onClick={onCancel}>取消</button>
  </div>;
}
