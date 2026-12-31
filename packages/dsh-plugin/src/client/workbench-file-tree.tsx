import { useEffect, useMemo, type RefObject } from "react";
import { workbenchModeForPath, type WorkbenchMode } from "./file-activity.js";
import { buildFileTree, groupForPath, type FileTreeNode } from "./file-tree.js";
import { FileTreeNodes } from "./file-tree-view.js";
import { useStableCallback } from "./use-stable-callback.js";
import type { WorkspaceFile } from "./use-workspace.js";
import type { WorkbenchActions } from "./workbench-memory.js";
import { WorkspaceProblems } from "./workbench-states.js";

const STORY_AUXILIARY_GROUPS = new Set(["拆文库", "扫榜", "封面", "发布资料", "对标", "参考资料"]);

const GROUP_ORDER: Readonly<Record<WorkbenchMode, readonly string[]>> = {
  story: ["短篇", "正文", "大纲", "设定", "追踪", "拆文库", "扫榜", "封面", "发布资料", "对标", "参考资料"],
  drama: ["项目", "输入", "项目开发", "设定集", "剧集", "审查", "创作者决策", "交付"],
  game: ["game-adaptations"],
  video: ["video-recaps"]
};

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
export function useRevealSelectedFile(navRef: RefObject<HTMLElement | null>, selected: string | undefined): void {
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
export function WorkbenchFileTree({ fileGroups: { groups, groupTrees }, navRef, workbench, hidden, collapsed, expanded, onExpanded, selected, activityPath, dirtyPaths, missingPaths, onSelect, error, metadataErrors, onRefresh }: {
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
  readonly error: string | undefined;
  readonly metadataErrors: readonly string[] | undefined;
  readonly onRefresh: () => void;
}) {
  const selectedGroup = selected === undefined ? undefined : groupForPath(selected);
  const toggleGroup = useStableCallback((key: string, open: boolean): void => {
    onExpanded((current) => ({ ...current, [key]: open }));
  });
  const selectFile = useStableCallback(onSelect);
  return <aside className="oh-story-tree" hidden={hidden} aria-hidden={hidden || collapsed || undefined}>
    <WorkspaceProblems error={error} metadataErrors={metadataErrors} onRefresh={onRefresh} />
    <nav ref={navRef} aria-label={workbench === "story" ? "小说项目文件" : "短剧项目文件"}>
      {groups.map(([directory, files]) => {
        const groupOpen = selectedGroup === directory || expanded[directory] === true;
        return <details className="oh-story-file-group" key={directory} open={groupOpen} onToggle={(event) => { toggleGroup(directory, event.currentTarget.open); }}>
          <summary>{directory}<span>{files.length}</span></summary>
          {groupOpen && <FileTreeNodes
            nodes={groupTrees.get(directory) ?? EMPTY_FILE_TREE}
            depth={1}
            expanded={expanded}
            selected={selected}
            activityPath={activityPath}
            dirtyPaths={dirtyPaths}
            missingPaths={missingPaths}
            onToggle={toggleGroup}
            onSelect={selectFile}
          />}
        </details>;
      })}
    </nav>
  </aside>;
}
