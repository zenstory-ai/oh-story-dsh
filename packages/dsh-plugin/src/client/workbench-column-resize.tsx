import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "./i18n.js";
import type { ColumnRange, WorkbenchColumn, WorkbenchColumns } from "./workbench-columns.js";

const KEY_STEP = 16;

function ColumnHandle({ column, label, range, columns }: {
  readonly column: WorkbenchColumn;
  readonly label: string;
  readonly range: ColumnRange;
  readonly columns: WorkbenchColumns;
}) {
  /** Where the drag began; `moved` keeps a plain press from saving the default width as a choice. */
  const drag = useRef<{ readonly x: number; readonly width: number; moved: boolean }>(undefined);
  const [dragging, setDragging] = useState(false);
  // The tree lies before its edge, Chat after it.
  const outward = column === "tree" ? 1 : -1;
  const resize = (width: number): void => { columns.resize(column, Math.min(range.max, Math.max(range.min, width))); };
  const finish = (): void => {
    if (drag.current?.moved === true) columns.save();
    drag.current = undefined;
  };
  // A column can close under the pointer, and then no end of the drag is reported.
  useEffect(() => finish, []);
  return <div
    className="oh-workbench-resize"
    role="separator"
    aria-orientation="vertical"
    aria-label={label}
    aria-valuemin={range.min}
    aria-valuemax={range.max}
    aria-valuenow={range.width}
    tabIndex={0}
    data-column={column}
    data-dragging={dragging || undefined}
    onKeyDown={(event) => {
      const width = event.key === "ArrowRight" ? range.width + outward * KEY_STEP
        : event.key === "ArrowLeft" ? range.width - outward * KEY_STEP
          : event.key === "Home" ? range.min
            : event.key === "End" ? range.max
              : undefined;
      if (width === undefined) return;
      event.preventDefault();
      resize(width);
      columns.save();
    }}
    onDoubleClick={() => {
      columns.resize(column, undefined);
      columns.save();
    }}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, width: range.width, moved: false };
      setDragging(true);
    }}
    onPointerMove={(event) => {
      const origin = drag.current;
      if (origin === undefined || (!origin.moved && event.clientX === origin.x)) return;
      origin.moved = true;
      resize(origin.width + outward * (event.clientX - origin.x));
    }}
    onLostPointerCapture={() => {
      finish();
      setDragging(false);
    }}
  />;
}

/** The edges between the tree, the document and Chat: drag, arrow keys, Home, End, double-click to reset. */
export function ColumnHandles({ columns }: { readonly columns: WorkbenchColumns }) {
  const { t } = useI18n();
  const { tree, chat } = useSyncExternalStore(columns.subscribe, columns.get, columns.get);
  return <>
    {tree !== undefined && <ColumnHandle column="tree" label={t("shell.resize.tree")} range={tree} columns={columns} />}
    {chat !== undefined && <ColumnHandle column="chat" label={t("shell.resize.chat")} range={chat} columns={columns} />}
  </>;
}
