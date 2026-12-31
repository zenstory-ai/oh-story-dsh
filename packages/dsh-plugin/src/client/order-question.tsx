import { useEffect, useRef } from "react";
import { onEscape } from "./workbench-ui.js";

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
  return <div ref={group} className="oh-story-production-notice" role="alertdialog" aria-label="确认重新生成" aria-describedby="oh-story-order-question">
    <span id="oh-story-order-question">{text}</span>
    <span className="oh-confirm-inline">
      <button type="button" className="oh-confirm-danger" onClick={onConfirm}>仍要重新生成</button>
      <button ref={cancel} type="button" className="oh-confirm-cancel" onClick={onCancel}>取消</button>
    </span>
  </div>;
}
