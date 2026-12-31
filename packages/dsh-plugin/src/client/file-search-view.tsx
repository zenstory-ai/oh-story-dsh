import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createFileSearch, SEARCH_RESULT_LIMIT, type FileGroupList, type FileSearchResult } from "./file-search.js";
import { focusFirstRow, handleTreeKey } from "./file-tree-keys.js";
import { FileTreeNodes, type FileTreeRows } from "./file-tree-view.js";
import { buildFileTree, type FileTreeNode } from "./file-tree.js";
import { useI18n, type PlainKey } from "./i18n.js";
import { CloseIcon } from "./workbench-icons.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

/** What the search does and does not do: it never looks inside a document. */
export const SEARCH_LABEL: PlainKey = "shell.search";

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
  const { t, plural } = useI18n();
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
          placeholder={t(SEARCH_LABEL)}
          aria-label={t(SEARCH_LABEL)}
          spellCheck={false}
          onChange={(event) => { setQuery(event.target.value); }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            focusFirstRow(list.current);
          }}
        />
        <WorkbenchTooltip label={t("shell.search.close")} keys={["Esc"]}><button type="button" className="oh-tree-tool" aria-label={t("shell.search.close")} onClick={onClose}><CloseIcon size={14} /></button></WorkbenchTooltip>
      </div>
    </div>
    <p className="oh-tree-search-status" role="status">{!active ? "" : result.count === 0 ? t("shell.search.none")
      : result.truncated ? t("shell.search.truncated", { limit: SEARCH_RESULT_LIMIT }) : plural("shell.search.count", result.count)}</p>
    {active && <nav ref={list} aria-label={t("shell.search.results", { label })} onKeyDown={(event) => { handleTreeKey(event, () => { field.current?.focus(); }); }}>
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
