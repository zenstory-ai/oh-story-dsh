import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createFileSearch, SEARCH_RESULT_LIMIT, type FileGroupList, type FileSearchResult } from "./file-search.js";
import { focusFirstRow, handleTreeKey } from "./file-tree-keys.js";
import { FileTreeNodes, type FileTreeRows } from "./file-tree-view.js";
import { buildFileTree, type FileTreeNode } from "./file-tree.js";
import { CloseIcon } from "./workbench-icons.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

/** What the search does and does not do: it never looks inside a document. */
export const SEARCH_LABEL = "按文件名查找";

/** The project tree's filter: a field and, once it has text, the matching files with their folders open. */
export function FileSearch({ groups, groupName, label, rows, onActive, onClose }: {
  readonly groups: FileGroupList;
  /** The name a group is shown under. */
  readonly groupName: (group: string) => string;
  /** Accessible name of the list the results stand in for. */
  readonly label: string;
  readonly rows: FileTreeRows;
  /** Whether results are shown in place of the tree. */
  readonly onActive: (active: boolean) => void;
  readonly onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  // Typing stays ahead of the list, however long it is.
  const wanted = useDeferredValue(query);
  const search = useMemo(() => createFileSearch(groups), [groups]);
  const result = useMemo(() => search(wanted), [search, wanted]);
  const active = wanted.trim() !== "";
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLElement>(null);
  useEffect(() => { field.current?.focus(); }, []);
  useEffect(() => { onActive(active); }, [active, onActive]);
  return <>
    <div className="oh-tree-bar">
      <div className="oh-tree-search">
        <input
          ref={field}
          type="search"
          value={query}
          placeholder={SEARCH_LABEL}
          aria-label={SEARCH_LABEL}
          spellCheck={false}
          onChange={(event) => { setQuery(event.target.value); }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            focusFirstRow(list.current);
          }}
        />
        <WorkbenchTooltip label="关闭搜索" keys={["Esc"]}><button type="button" className="oh-tree-tool" aria-label="关闭搜索" onClick={onClose}><CloseIcon size={14} /></button></WorkbenchTooltip>
      </div>
    </div>
    <p className="oh-tree-search-status" role="status">{!active ? "" : result.count === 0 ? "没有这个名字的文件。这里只找文件名，不找正文里的字。"
      : result.truncated ? `只显示前 ${String(SEARCH_RESULT_LIMIT)} 个结果，请多输入几个字。` : `${String(result.count)} 个结果`}</p>
    {active && <nav ref={list} aria-label={`${label}搜索结果`} onKeyDown={(event) => { handleTreeKey(event, () => { field.current?.focus(); }); }}>
      <SearchResults key={wanted} groups={result.groups} groupName={groupName} rows={rows} />
    </nav>}
  </>;
}

function folderPaths(nodes: readonly FileTreeNode[]): string[] {
  return nodes.flatMap((node) => node.kind === "directory" ? [node.path, ...folderPaths(node.children)] : []);
}

function SearchResults({ groups, groupName, rows }: { readonly groups: FileSearchResult["groups"]; readonly groupName: (group: string) => string; readonly rows: FileTreeRows }) {
  const trees = useMemo(() => groups.map(([directory, files]) => ({ directory, count: files.length, nodes: buildFileTree(files, directory) })), [groups]);
  // Folders start open around their matches; closing one here leaves the tree's own folders alone.
  const [expanded, setExpanded] = useState<Readonly<Record<string, boolean>>>(() => (
    Object.fromEntries(trees.flatMap(({ directory, nodes }) => [directory, ...folderPaths(nodes)]).map((path) => [path, true]))
  ));
  const toggle = useRef((path: string, open: boolean): void => {
    setExpanded((current) => current[path] === open ? current : { ...current, [path]: open });
  }).current;
  return <>{trees.map(({ directory, count, nodes }) => <details className="oh-story-file-group" key={directory} open={expanded[directory]} onToggle={(event) => { toggle(directory, event.currentTarget.open); }}>
    <summary>{groupName(directory)}<span>{count}</span></summary>
    {expanded[directory] === true && <FileTreeNodes {...rows} nodes={nodes} depth={1} expanded={expanded} onToggle={toggle} />}
  </details>)}</>;
}
