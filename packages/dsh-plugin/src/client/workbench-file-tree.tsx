import type { ContextMenuTargetMap } from "@deepseek-ai/dsh-client-ui-context-menu/client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { workbenchModeForPath, type WorkbenchMode } from "./file-activity.js";
import { buildFileTree, groupForPath, type FileTreeNode } from "./file-tree.js";
import { FileSearch } from "./file-search-view.js";
import { handleTreeKey } from "./file-tree-keys.js";
import { FileTreeNodes, type FileTreeRows, type RowMenu } from "./file-tree-view.js";
import { useStableCallback } from "./use-stable-callback.js";
import type { WorkspaceFile } from "./use-workspace.js";
import { SearchIcon } from "./workbench-icons.js";
import type { WorkbenchActions, WorkbenchSlotProps } from "./workbench-memory.js";
import { WorkspaceProblems } from "./workbench-states.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

const STORY_AUXILIARY_GROUPS = new Set(["拆文库", "扫榜", "封面", "发布资料", "对标", "参考资料"]);

const GROUP_ORDER: Readonly<Record<WorkbenchMode, readonly string[]>> = {
  story: ["短篇", "正文", "大纲", "设定", "追踪", "拆文库", "扫榜", "封面", "发布资料", "对标", "参考资料"],
  drama: ["项目", "输入", "项目开发", "设定集", "剧集", "审查", "创作者决策", "交付"],
  game: ["game-adaptations"],
  video: ["video-recaps"]
};

type SessionId = ContextMenuTargetMap["file"]["sessionId"];

const EMPTY_FILE_TREE: readonly FileTreeNode[] = [];

export interface FileGroups {
  readonly groups: readonly (readonly [string, readonly WorkspaceFile[]])[];
  readonly groupTrees: ReadonlyMap<string, readonly FileTreeNode[]>;
}

/** The workbench's files in creator order, with the file being written and deleted drafts kept in place. */
export function useFileGroups({ files, workbench, activityPath, missingPaths }: {
  readonly files: readonly WorkspaceFile[] | undefined;
  readonly workbench: WorkbenchMode;
  readonly activityPath: string | undefined;
  readonly missingPaths: ReadonlySet<string>;
}): FileGroups {
  const groups = useMemo(() => {
    const value = new Map<string, WorkspaceFile[]>();
    const all = [...(files ?? [])].filter((file) => workbenchModeForPath(file.path) === workbench);
    const seen = new Set(all.map((file) => file.path));
    if (activityPath !== undefined && workbenchModeForPath(activityPath) === workbench && !seen.has(activityPath)) {
      all.push({ path: activityPath, bytes: 0, version: "", kind: "text" });
      seen.add(activityPath);
    }
    for (const path of missingPaths) {
      if (workbenchModeForPath(path) === workbench && !seen.has(path)) {
        all.push({ path, bytes: 0, version: "", kind: "text" });
        seen.add(path);
      }
    }
    all.sort((left, right) => left.path.localeCompare(right.path, "zh-Hans-CN"));
    for (const file of all) {
      const directory = groupForPath(file.path);
      const grouped = value.get(directory) ?? [];
      grouped.push(file);
      value.set(directory, grouped);
    }
    const order = GROUP_ORDER[workbench];
    const groupRank = (name: string): number => {
      if (workbench === "story") {
        const idx = order.indexOf(name);
        if (idx >= 0 && !STORY_AUXILIARY_GROUPS.has(name)) return idx;
        // Place multi-book `{书名}/` folders right after core story groups and ahead of auxiliary folders.
        if (idx < 0) return 5;
        return idx + 1;
      }
      const idx = order.indexOf(name);
      return idx < 0 ? order.length : idx;
    };
    return [...value.entries()].sort(([left], [right]) => (
      groupRank(left) - groupRank(right) || left.localeCompare(right, "zh-Hans-CN")
    ));
  }, [activityPath, files, missingPaths, workbench]);
  const groupTrees = useMemo(() => new Map(groups.map(([directory, grouped]) => [directory, buildFileTree(grouped, directory)])), [groups]);
  return { groups, groupTrees };
}

/** Keeps the selected file's row in view. */
function useRevealSelectedFile(navRef: RefObject<HTMLElement | null>, selected: string | undefined): void {
  useEffect(() => {
    if (selected === undefined) return;
    for (const button of navRef.current?.querySelectorAll<HTMLButtonElement>("button[data-file-path]") ?? []) {
      if (button.dataset.filePath === selected) {
        button.scrollIntoView({ block: "nearest" });
        break;
      }
    }
  }, [selected]);
}

/** The project tree of the story and drama workbenches. */
export function WorkbenchFileTree({ fileGroups: { groups, groupTrees }, navRef, workbench, hidden, collapsed, expanded, onExpanded, selected, activityPath, dirtyPaths, missingPaths, onSelect, sessionId, useContextMenu, error, metadataErrors, onRefresh }: {
  readonly fileGroups: FileGroups;
  readonly navRef: RefObject<HTMLElement | null>;
  readonly workbench: WorkbenchMode;
  readonly hidden: boolean;
  /** The directory column or drawer is closed; the tree stays mounted for its open folders. */
  readonly collapsed: boolean;
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly onExpanded: WorkbenchActions["setExpanded"];
  readonly selected: string | undefined;
  readonly activityPath: string | undefined;
  readonly dirtyPaths: ReadonlySet<string>;
  readonly missingPaths: ReadonlySet<string>;
  readonly onSelect: (path: string) => void;
  readonly sessionId: string;
  readonly useContextMenu: WorkbenchSlotProps["useContextMenu"] | undefined;
  readonly error: string | undefined;
  readonly metadataErrors: readonly string[] | undefined;
  readonly onRefresh: () => void;
}) {
  const selectedGroup = selected === undefined ? undefined : groupForPath(selected);
  const toggleGroup = useStableCallback((key: string, open: boolean): void => {
    onExpanded((current) => ({ ...current, [key]: open }));
  });
  const selectFile = useStableCallback(onSelect);
  const menu = useContextMenu?.();
  const rowMenu = useMemo<RowMenu | undefined>(() => menu === undefined ? undefined
    : (kind, path) => menu.getTriggerProps({ kind, value: { sessionId: sessionId as SessionId, path } }), [menu, sessionId]);
  const rows: FileTreeRows = { selected, activityPath, dirtyPaths, missingPaths, rowMenu, onSelect: selectFile };
  const [searching, setSearching] = useState(false);
  /** Results stand in for the tree, which stays mounted for its open folders and its place. */
  const [filtered, setFiltered] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const closeSearch = (): void => {
    returnFocus.current = true;
    setSearching(false);
    setFiltered(false);
  };
  useLayoutEffect(() => {
    if (!searching && returnFocus.current) searchButton.current?.focus();
    returnFocus.current = false;
  }, [searching]);
  useRevealSelectedFile(navRef, filtered ? undefined : selected);
  const label = workbench === "story" ? "小说项目文件" : "短剧项目文件";
  return <aside className="oh-story-tree" hidden={hidden} aria-hidden={hidden || collapsed || undefined} onKeyDown={(event) => {
    // Before the listeners on `document`, so the same press does not also close the compact drawer.
    if (!searching || event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    closeSearch();
  }}>
    {searching ? <FileSearch groups={groups} label={label} rows={rows} onActive={setFiltered} onClose={closeSearch} />
      : <div className="oh-tree-bar"><span>目录</span><WorkbenchTooltip label="搜索章节或文稿"><button ref={searchButton} type="button" className="oh-tree-tool" aria-label="搜索章节或文稿" onClick={() => { setSearching(true); }}><SearchIcon size={14} /></button></WorkbenchTooltip></div>}
    <WorkspaceProblems error={error} metadataErrors={metadataErrors} onRefresh={onRefresh} />
    <nav ref={navRef} hidden={filtered} aria-label={label} onKeyDown={handleTreeKey}>
      {groups.map(([directory, files]) => {
        const groupOpen = selectedGroup === directory || expanded[directory] === true;
        // 短篇 and 项目 gather files of the project root; only a real folder has a folder menu.
        const folderMenu = files.some((file) => file.path.startsWith(`${directory}/`)) ? rowMenu?.("directory", directory) : undefined;
        return <details className="oh-story-file-group" key={directory} open={groupOpen} onToggle={(event) => { toggleGroup(directory, event.currentTarget.open); }}>
          <summary {...folderMenu}>{directory}<span>{files.length}</span></summary>
          {groupOpen && <FileTreeNodes {...rows} nodes={groupTrees.get(directory) ?? EMPTY_FILE_TREE} depth={1} expanded={expanded} onToggle={toggleGroup} />}
        </details>;
      })}
    </nav>
  </aside>;
}
