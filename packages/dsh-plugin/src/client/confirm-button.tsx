import { useEffect, useRef, useState } from "react";

const CONFIRM_TIMEOUT_MS = 3_500;

/**
 * Non-blocking inline two-step confirmation for destructive creator actions
 * (such as overwriting or discarding an unsaved draft).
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
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => {
    clearTimeout(timerRef.current);
  }, []);

  useEffect(() => {
    if (!armed) return;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { setArmed(false); }, CONFIRM_TIMEOUT_MS);
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setArmed(false);
    };
    globalThis.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timerRef.current);
      globalThis.removeEventListener("keydown", onKeyDown);
    };
  }, [armed]);

  if (!armed) {
    return <button
      type="button"
      className={className}
      title={title}
      disabled={disabled}
      onClick={() => { setArmed(true); }}
    >{label}</button>;
  }

  return <span className="oh-confirm-inline" role="group" aria-label={confirmLabel}>
    <button
      type="button"
      className={className === undefined ? "oh-confirm-danger" : `${className} oh-confirm-danger`}
      disabled={disabled}
      onClick={() => {
        setArmed(false);
        onConfirm();
      }}
    >{confirmLabel}</button>
    <button
      type="button"
      className="oh-confirm-cancel"
      onClick={() => { setArmed(false); }}
    >取消</button>
  </span>;
}
