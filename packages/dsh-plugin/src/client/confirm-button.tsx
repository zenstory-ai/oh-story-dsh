import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  title
}: {
  readonly label: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  readonly title?: string | undefined;
}) {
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
    return <button
      ref={triggerRef}
      type="button"
      className={className}
      title={title}
      disabled={disabled}
      onClick={() => { setArmed(true); }}
    >{label}</button>;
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
    >取消</button>
  </span>;
}
