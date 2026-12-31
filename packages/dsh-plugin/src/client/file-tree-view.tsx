import { memo, useMemo, type CSSProperties, type HTMLAttributes } from "react";
import { displayFileName, type FileTreeNode } from "./file-tree.js";
import { useI18n } from "./i18n.js";

/** DSH's file menu for a row: handlers to spread on it. Absent where DSH has no menu service. */
export type RowMenu = (kind: "file" | "directory", path: string) => Pick<HTMLAttributes<HTMLElement>, "onContextMenu" | "onKeyDown" | "tabIndex">;

/** What every row of a tree shares, whichever list it stands in. */
export interface FileTreeRows {
  readonly selected: string | undefined;
  readonly activityPath: string | undefined;
  readonly dirtyPaths: ReadonlySet<string>;
  readonly missingPaths: ReadonlySet<string>;
  /** Stable while DSH offers the same menu. */
  readonly rowMenu: RowMenu | undefined;
  readonly onSelect: (path: string) => void;
}

/**
 * One level of the workbench file tree. Memoized with stable callbacks and a memoized tree, so a
 * streamed Agent token that changes nothing the tree shows does not re-render every file row. A
 * closed folder renders no rows: a workspace may list up to 30,000 files.
 */
export const FileTreeNodes = memo(function FileTreeNodes({
  nodes,
  depth,
  expanded,
  selected,
  activityPath,
  dirtyPaths,
  missingPaths,
  rowMenu,
  onToggle,
  onSelect
}: FileTreeRows & {
  readonly nodes: readonly FileTreeNode[];
  readonly depth: number;
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly onToggle: (path: string, open: boolean) => void;
}) {
  const { t } = useI18n();
  return <>{nodes.map((node) => {
    if (node.kind === "file") {
      const isDirty = dirtyPaths.has(node.path);
      const isMissing = missingPaths.has(node.path);
      return <button
        key={node.path}
        {...(isMissing ? undefined : rowMenu?.("file", node.path))}
        type="button"
        style={{ "--oh-story-indent": `${String(depth * 14)}px` } as CSSProperties}
        title={isMissing ? t("shell.tree.removedPath", { path: node.path }) : isDirty ? t("shell.tree.unsavedPath", { path: node.path }) : node.path}
        data-file-path={node.path}
        data-agent-target={node.path === activityPath || undefined}
        data-dirty={isDirty || undefined}
        data-missing={isMissing || undefined}
        aria-current={node.path === selected ? "page" : undefined}
        onClick={() => { onSelect(node.path); }}
      ><span>{displayFileName(node.name)}</span>{node.path === activityPath && <span className="oh-hidden-text">{t("shell.tree.writing")}</span>}{isMissing && <em className="oh-story-file-missing">{t("shell.tree.removed")}</em>}{isDirty && <><i className="oh-story-dirty-dot" /><span className="oh-hidden-text">{t("shared.unsaved")}</span></>}</button>;
    }
    const open = selected?.startsWith(`${node.path}/`) === true || expanded[node.path] === true;
    return <details className="oh-story-file-folder" key={node.path} open={open} onToggle={(event) => { onToggle(node.path, event.currentTarget.open); }}>
      <summary {...rowMenu?.("directory", node.path)} style={{ "--oh-story-indent": `${String(depth * 14)}px` } as CSSProperties} title={node.path}>{node.name}<span>{node.fileCount}</span></summary>
      {open && <FileTreeNodes
        nodes={node.children}
        depth={depth + 1}
        expanded={expanded}
        selected={selected}
        activityPath={activityPath}
        dirtyPaths={dirtyPaths}
        missingPaths={missingPaths}
        rowMenu={rowMenu}
        onToggle={onToggle}
        onSelect={onSelect}
      />}
    </details>;
  })}</>;
});

/** The same Set until its paths change, so an edit inside one file leaves the memoized tree alone. */
export function usePathSet(paths: readonly string[]): ReadonlySet<string> {
  const key = paths.join("\0");
  return useMemo(() => new Set(key === "" ? [] : key.split("\0")), [key]);
}
