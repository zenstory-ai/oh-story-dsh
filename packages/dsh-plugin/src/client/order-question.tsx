import { useEffect, useRef } from "react";
import { useI18n } from "./i18n.js";
import type { UnseenJob } from "./production-media-runs.js";
import { isWalkingTabs, onEscape } from "./workbench-ui.js";

/**
 * What the creator has answered about one order. Each question is about something else, so one yes never
 * stands for another; it is carried along while the others are asked.
 */
export interface OrderAnswers {
  /** Go on although no service of this kind is connected. */
  readonly withoutService?: true;
  /** The earlier jobs, by ID, the creator agreed to repeat. A job that turns up later is asked about again. */
  readonly repeating?: readonly string[];
  /** The documents, by path, saved for this order, and the text saved. Text changed since is asked about again. */
  readonly saved?: Readonly<Record<string, string>>;
}

export function agreedToRepeat(unseen: readonly UnseenJob[], { repeating = [] }: OrderAnswers): boolean {
  return unseen.every(({ id }) => repeating.includes(id));
}

/**
 * Asks before an order goes out. It takes the focus, which also scrolls it into view, and starts on 取消,
 * so that a repeated Enter never pays.
 */
export function OrderQuestion({ label, text, confirmLabel, danger = false, onConfirm, onCancel }: {
  readonly label: string;
  readonly text: string;
  readonly confirmLabel: string;
  readonly danger?: boolean | undefined;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const { t } = useI18n();
  const group = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const trigger = document.activeElement;
    if (!isWalkingTabs()) cancel.current?.focus();
    return () => { if (trigger instanceof HTMLElement && !isWalkingTabs()) trigger.focus(); };
  }, [text]);
  useEffect(() => onEscape(() => group.current, onCancel), [onCancel]);
  return <div ref={group} className="oh-notice" role="alertdialog" aria-label={label} aria-describedby="oh-story-order-question">
    <span id="oh-story-order-question" className="oh-notice-message">{text}</span>
    <button type="button" className={danger ? "oh-notice-action oh-confirm-danger" : "oh-notice-action"} onClick={onConfirm}>{confirmLabel}</button>
    <button ref={cancel} type="button" className="oh-notice-action" onClick={onCancel}>{t("shared.cancel")}</button>
  </div>;
}
