import { memo, useMemo, type CSSProperties } from "react";
import { displayFileName, type FileTreeNode } from "./file-tree.js";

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
  onToggle,
  onSelect
}: {
  readonly nodes: readonly FileTreeNode[];
  readonly depth: number;
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly selected: string | undefined;
  readonly activityPath: string | undefined;
  readonly dirtyPaths: ReadonlySet<string>;
  readonly missingPaths: ReadonlySet<string>;
  readonly onToggle: (path: string, open: boolean) => void;
  readonly onSelect: (path: string) => void;
}) {
  return <>{nodes.map((node) => {
    if (node.kind === "file") {
      const isDirty = dirtyPaths.has(node.path);
      const isMissing = missingPaths.has(node.path);
      return <button
        type="button"
        key={node.path}
        style={{ "--oh-story-indent": `${String(depth * 14)}px` } as CSSProperties}
        title={isMissing ? `${node.path}（已从工作区移除 · 本地草稿）` : isDirty ? `${node.path}（未保存）` : node.path}
        aria-label={node.path}
        data-file-path={node.path}
        data-agent-target={node.path === activityPath || undefined}
        data-dirty={isDirty || undefined}
        data-missing={isMissing || undefined}
        aria-current={node.path === selected ? "page" : undefined}
        onClick={() => { onSelect(node.path); }}
      ><span>{displayFileName(node.name)}</span>{isMissing && <em className="oh-story-file-missing">已删除</em>}{isDirty && <i className="oh-story-dirty-dot" title="尚未保存" aria-hidden />}</button>;
    }
    const open = selected?.startsWith(`${node.path}/`) === true || expanded[node.path] === true;
    return <details className="oh-story-file-folder" key={node.path} open={open} onToggle={(event) => { onToggle(node.path, event.currentTarget.open); }}>
      <summary style={{ "--oh-story-indent": `${String(depth * 14)}px` } as CSSProperties} title={node.path}>{node.name}<span>{node.fileCount}</span></summary>
      {open && <FileTreeNodes
        nodes={node.children}
        depth={depth + 1}
        expanded={expanded}
        selected={selected}
        activityPath={activityPath}
        dirtyPaths={dirtyPaths}
        missingPaths={missingPaths}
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
