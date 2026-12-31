import { useEffect, useId, useRef, useState } from "react";
import { workbenchLabel, type WorkbenchMode } from "./file-activity.js";
import { useI18n } from "./i18n.js";
import { CheckIcon, ChevronDownIcon } from "./workbench-icons.js";
import { WORKBENCH_MODES } from "./workbench-settings.js";

/**
 * Compact cross-workbench switcher: stays a single ghost trigger (`视频 ▾` / `小说 ▾`)
 * and reveals the four workbenches only on demand.
 */
export function WorkbenchModeTabs({ className, current, onSelect, modes = WORKBENCH_MODES }: {
  readonly className: string;
  readonly current: WorkbenchMode;
  readonly onSelect: (mode: WorkbenchMode) => void;
  readonly modes?: readonly WorkbenchMode[] | undefined;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const canSwitch = modes.length > 1;
  const effectiveOpen = open && canSwitch;

  useEffect(() => {
    if (!effectiveOpen) return;
    const menu = menuRef.current;
    const active = menu?.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]')
      ?? menu?.querySelector<HTMLButtonElement>('[role="menuitemradio"]');
    active?.focus();
  }, [effectiveOpen]);

  useEffect(() => {
    if (!effectiveOpen || typeof document === "undefined") return;
    const onPointerDown = (event: PointerEvent): void => {
      if (containerRef.current !== null && event.target instanceof Node && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [effectiveOpen]);

  const moveFocus = (delta: number, currentIndex: number): void => {
    const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]');
    if (items === undefined || items.length === 0) return;
    const nextIndex = (currentIndex + delta + items.length) % items.length;
    items[nextIndex]?.focus();
  };

  const label = workbenchLabel(i18n, current);

  return <div
    ref={containerRef}
    className={`${className} oh-workbench-switcher`}
    data-oh-story-mode-tabs=""
    data-current-mode={current}
    data-open={effectiveOpen || undefined}
  >
    <button
      ref={triggerRef}
      type="button"
      className="oh-workbench-switcher-trigger"
      aria-label={t("shell.workbench.current", { name: label })}
      aria-haspopup={canSwitch ? "menu" : undefined}
      aria-expanded={canSwitch ? effectiveOpen : undefined}
      aria-controls={effectiveOpen ? menuId : undefined}
      onClick={() => {
        if (canSwitch) setOpen((value) => !value);
      }}
      onKeyDown={(event) => {
        if (!canSwitch) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setOpen(true);
        }
      }}
    >
      <span>{label}</span>
      {canSwitch && <ChevronDownIcon className="oh-workbench-switcher-caret" size={14} />}
    </button>
    {effectiveOpen && <div ref={menuRef} id={menuId} className="oh-workbench-switcher-menu" role="menu" aria-label={t("shell.workbench")}>
      {modes.map((mode, index) => {
        const active = mode === current;
        return <button
          key={mode}
          type="button"
          role="menuitemradio"
          aria-checked={active}
          data-mode={mode}
          tabIndex={active ? 0 : -1}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowRight") {
              event.preventDefault();
              moveFocus(1, index);
            } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
              event.preventDefault();
              moveFocus(-1, index);
            } else if (event.key === "Home") {
              event.preventDefault();
              menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')?.focus();
            } else if (event.key === "End") {
              event.preventDefault();
              const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]');
              items?.[items.length - 1]?.focus();
            } else if (event.key === "Tab") {
              setOpen(false);
            }
          }}
          onClick={() => {
            setOpen(false);
            if (mode !== current) onSelect(mode);
            triggerRef.current?.focus();
          }}
        >
          <span>{workbenchLabel(i18n, mode)}</span>
          {active && <CheckIcon className="oh-workbench-switcher-check" />}
        </button>;
      })}
    </div>}
  </div>;
}
