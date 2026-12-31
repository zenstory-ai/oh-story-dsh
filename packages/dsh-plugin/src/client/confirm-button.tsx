import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "./i18n.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { onEscape } from "./workbench-ui.js";

/**
 * Non-blocking inline two-step confirmation for destructive creator actions
 * (such as overwriting or discarding an unsaved draft). It stays armed until the creator answers,
 * and focus starts on 取消, so a repeated Enter never confirms.
 */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  disabled = false,
  className,
  hint
}: {
  readonly label: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  /** What confirming costs or cannot undo, in the button's tooltip. */
  readonly hint?: string | undefined;
}) {
  const { t } = useI18n();
  const [armed, setArmed] = useState(false);
  const groupRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  const disarm = (focusTrigger: boolean): void => {
    returnFocus.current = focusTrigger;
    setArmed(false);
  };

  useLayoutEffect(() => {
    if (armed) cancelRef.current?.focus();
    else if (returnFocus.current) triggerRef.current?.focus();
  }, [armed]);

  useEffect(() => armed ? onEscape(() => groupRef.current, () => { disarm(true); }) : undefined, [armed]);

  if (!armed) {
    const trigger = <button
      ref={triggerRef}
      type="button"
      className={className}
      disabled={disabled}
      onClick={() => { setArmed(true); }}
    >{label}</button>;
    return hint === undefined ? trigger : <WorkbenchTooltip label={hint}>{trigger}</WorkbenchTooltip>;
  }

  return <span
    ref={groupRef}
    className="oh-confirm-inline"
    role="group"
    aria-label={confirmLabel}
    // Safari does not focus a clicked button, so a press here would blur 取消 and disarm before the click lands.
    onMouseDown={(event) => { event.preventDefault(); }}
    onBlur={(event) => {
      // The window losing focus also blurs, but leaves the button as the active element.
      if (event.currentTarget.contains(event.relatedTarget) || document.activeElement === event.target) return;
      disarm(event.relatedTarget === null);
    }}
  >
    <button
      type="button"
      className={className === undefined ? "oh-confirm-danger" : `${className} oh-confirm-danger`}
      disabled={disabled}
      onClick={() => {
        disarm(true);
        onConfirm();
      }}
    >{confirmLabel}</button>
    <button
      ref={cancelRef}
      type="button"
      className="oh-confirm-cancel"
      onClick={() => { disarm(true); }}
    >{t("shared.cancel")}</button>
  </span>;
}
