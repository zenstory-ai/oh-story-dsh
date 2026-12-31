import type { KeyboardEvent } from "react";

const ROWS = "summary, button[data-file-path]";

/** A row inside a closed folder stays mounted while the folder is only just closing; it is not on screen. */
function visibleRows(tree: Element): HTMLElement[] {
  return [...tree.querySelectorAll<HTMLElement>(ROWS)].filter((row) => {
    const folder = row.tagName === "SUMMARY" ? row.parentElement?.parentElement : row.parentElement;
    return folder?.closest("details:not([open])") == null;
  });
}

/** Up, Down, Home and End move between the tree's visible rows and stop at the ends; `onLeaveTop` takes Up on the first row. */
export function handleTreeKey(event: KeyboardEvent<HTMLElement>, onLeaveTop?: () => void): void {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing) return;
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) || !(event.target instanceof Element)) return;
  const current = event.target.closest<HTMLElement>(ROWS);
  if (current === null) return;
  event.preventDefault();
  const rows = visibleRows(event.currentTarget);
  const index = rows.indexOf(current);
  if (event.key === "ArrowUp" && index === 0) { onLeaveTop?.(); return; }
  const next = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : index + (event.key === "ArrowDown" ? 1 : -1);
  rows[next]?.focus();
}

export function focusFirstRow(tree: Element | null): void {
  tree?.querySelector<HTMLElement>(ROWS)?.focus();
}
