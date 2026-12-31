import { SHORT_STORY_FILES } from "./file-activity.js";

export interface FileTreeInput {
  readonly path: string;
  readonly bytes: number;
}

export interface FileTreeFile {
  readonly kind: "file";
  readonly name: string;
  readonly path: string;
  readonly bytes: number;
}

export interface FileTreeDirectory {
  readonly kind: "directory";
  readonly name: string;
  readonly path: string;
  readonly fileCount: number;
  readonly children: readonly FileTreeNode[];
}

export type FileTreeNode = FileTreeFile | FileTreeDirectory;

interface MutableDirectory {
  readonly name: string;
  readonly path: string;
  readonly directories: Map<string, MutableDirectory>;
  readonly files: FileTreeFile[];
}

function directory(name: string, path: string): MutableDirectory {
  return { name, path, directories: new Map(), files: [] };
}

function compareNames(left: { readonly name: string }, right: { readonly name: string }): number {
  return left.name.localeCompare(right.name, "zh-Hans-CN", { numeric: true });
}

function freezeDirectory(value: MutableDirectory): FileTreeDirectory {
  const directories = [...value.directories.values()].map(freezeDirectory).sort(compareNames);
  const files = [...value.files].sort(compareNames);
  return {
    kind: "directory",
    name: value.name,
    path: value.path,
    fileCount: files.length + directories.reduce((sum, child) => sum + child.fileCount, 0),
    children: [...directories, ...files]
  };
}

/** The name a creator reads: no `.md`, and `第012章_标题` or `细纲_第012章` without the underscore. */
export function displayFileName(name: string): string {
  return name.replace(/(?<=.)\.md$/iu, "").replace(/_(?=第[^_]+[章卷回集])|(?<=^第[^_]+[章卷回集])_/gu, " ");
}

/** {@link displayFileName} of a workspace path. */
export function documentTitle(path: string): string {
  return displayFileName(path.split("/").at(-1) ?? path);
}

export function buildFileTree(files: readonly FileTreeInput[], group: string): readonly FileTreeNode[] {
  const root = directory(group, group);
  for (const file of files) {
    const relative = file.path.startsWith(`${group}/`) ? file.path.slice(group.length + 1) : file.path;
    const segments = relative.split("/").filter((segment) => segment !== "");
    const name = segments.pop();
    if (name === undefined) continue;
    let parent = root;
    for (const segment of segments) {
      const path = `${parent.path}/${segment}`;
      const child = parent.directories.get(segment) ?? directory(segment, path);
      parent.directories.set(segment, child);
      parent = child;
    }
    parent.files.push({ kind: "file", name, path: file.path, bytes: file.bytes });
  }
  return freezeDirectory(root).children;
}

/** The top-level group a workspace file is listed under. */
export function groupForPath(path: string): string {
  if (path === "short-drama.json") return "项目";
  if (SHORT_STORY_FILES.has(path)) return "短篇";
  if (/^发布资料(?:-[^/]+)?\.md$/u.test(path)) return "发布资料";
  return path.split("/", 1)[0] ?? "其他";
}
