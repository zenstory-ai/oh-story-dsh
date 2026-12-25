import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "./workbench-icons.js";

export interface WorkbenchSelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean | undefined;
}

export interface WorkbenchSelectGroup {
  readonly label: string;
  readonly options: readonly WorkbenchSelectOption[];
}

export interface WorkbenchSelectAction {
  readonly value?: string | undefined;
  readonly label: string;
  readonly onSelect: () => void;
}

export interface WorkbenchSelectProps {
  readonly className?: string | undefined;
  readonly ariaLabel: string;
  readonly title?: string | undefined;
  readonly value: string;
  readonly placeholder?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly options?: readonly WorkbenchSelectOption[] | undefined;
  readonly groups?: readonly WorkbenchSelectGroup[] | undefined;
  readonly trailingAction?: WorkbenchSelectAction | undefined;
  readonly onChange: (value: string) => void;
}

/**
 * DSH-native popover select replacing browser-native `<select>` in toolbars.
 * Renders a `role="combobox"` trigger with a `12px`-radius `role="listbox"` popover,
 * checkmark on the active item, full keyboard navigation, and click-outside/Escape dismissal.
 */
export function WorkbenchSelect({
  className,
  ariaLabel,
  title,
  value,
  placeholder = "",
  disabled = false,
  options = [],
  groups = [],
  trailingAction,
  onChange
}: WorkbenchSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const allOptions = useMemo(() => {
    const flat: WorkbenchSelectOption[] = [...options];
    for (const group of groups) flat.push(...group.options);
    return flat;
  }, [groups, options]);

  const hasInteractiveItems = allOptions.some((option) => option.disabled !== true) || trailingAction !== undefined;
  const isDisabled = disabled || !hasInteractiveItems;
  const effectiveOpen = open && !isDisabled;

  const selectedOption = allOptions.find((option) => option.value === value);
  const displayLabel = selectedOption?.label ?? placeholder;

  useEffect(() => {
    if (!effectiveOpen) return;
    const menu = menuRef.current;
    const active = menu?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]:not(:disabled)')
      ?? menu?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)');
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

  const moveFocus = (delta: number, current: HTMLButtonElement): void => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [])];
    if (items.length === 0) return;
    const currentIndex = items.indexOf(current);
    const nextIndex = currentIndex < 0 ? 0 : (currentIndex + delta + items.length) % items.length;
    items[nextIndex]?.focus();
  };

  const handleOptionKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      moveFocus(1, event.currentTarget);
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      moveFocus(-1, event.currentTarget);
    } else if (event.key === "Home") {
      event.preventDefault();
      menuRef.current?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)')?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)');
      items?.[items.length - 1]?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const renderOption = (option: WorkbenchSelectOption) => {
    const selected = option.value === value;
    return <button
      key={option.value}
      type="button"
      role="option"
      className="oh-select-option"
      aria-selected={selected}
      data-value={option.value}
      disabled={option.disabled}
      tabIndex={selected ? 0 : -1}
      onKeyDown={handleOptionKeyDown}
      onClick={() => {
        setOpen(false);
        if (option.value !== value) onChange(option.value);
        triggerRef.current?.focus();
      }}
    >
      <span className="oh-select-option-label">{option.label}</span>
      {selected && <span className="oh-select-check" aria-hidden="true"><CheckIcon size={13} /></span>}
    </button>;
  };

  return <div
    ref={containerRef}
    className={className === undefined ? "oh-select" : `${className} oh-select`}
    data-open={effectiveOpen || undefined}
    data-disabled={isDisabled || undefined}
  >
    <button
      ref={triggerRef}
      type="button"
      role="combobox"
      className="oh-select-trigger"
      aria-label={ariaLabel}
      aria-haspopup="listbox"
      aria-expanded={effectiveOpen}
      aria-controls={effectiveOpen ? listboxId : undefined}
      data-value={value}
      title={title ?? (displayLabel || ariaLabel)}
      disabled={isDisabled}
      onClick={() => {
        if (!isDisabled) setOpen((current) => !current);
      }}
      onKeyDown={(event) => {
        if (isDisabled) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setOpen(true);
        }
      }}
    >
      <span className="oh-select-label">{displayLabel}</span>
      <ChevronDownIcon className="oh-select-caret" size={14} />
    </button>
    {effectiveOpen && <div ref={menuRef} id={listboxId} className="oh-select-menu" role="listbox" aria-label={ariaLabel}>
      {options.map(renderOption)}
      {groups.map((group) => <div key={group.label} className="oh-select-group" role="group" aria-label={group.label}>
        <div className="oh-select-group-label" role="presentation">{group.label}</div>
        {group.options.map(renderOption)}
      </div>)}
      {trailingAction !== undefined && <button
        type="button"
        role="option"
        className="oh-select-option oh-select-action"
        aria-selected={false}
        data-value={trailingAction.value ?? "__action__"}
        data-action="true"
        tabIndex={-1}
        onKeyDown={handleOptionKeyDown}
        onClick={() => {
          setOpen(false);
          trailingAction.onSelect();
          triggerRef.current?.focus();
        }}
      >
        <span className="oh-select-option-label">{trailingAction.label}</span>
      </button>}
    </div>}
  </div>;
}
