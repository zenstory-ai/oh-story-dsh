import { EPISODE_DOCUMENTS } from "../creative-paths.js";
import { createPathOrder, isChapterPath } from "../manuscript.js";
import { SHORT_STORY_FILES } from "./file-activity.js";
import type { I18n, PlainKey } from "./i18n.js";

/** The folders a novelist works with, in creator order: what a chapter is written from comes before the chapters. */
export const STORY_FOLDER_ORDER = ["大纲", "设定", "追踪", "正文"] as const;
/** The folders of a short-drama project, in the order of work. */
export const DRAMA_FOLDER_ORDER = ["输入", "项目开发", "设定集", "剧集", "审查", "创作者决策", "交付"] as const;
const FOLDER_ORDER = [...STORY_FOLDER_ORDER, ...DRAMA_FOLDER_ORDER];
/** An episode's documents in the order they are made, as its overview lists them. */
const EPISODE_DOCUMENT_ORDER = [...EPISODE_DOCUMENTS, "剪辑单.md"];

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

type NameOrder = (left: string, right: string) => number;

/** Known names in creator order, then the rest by name. */
function sortNodes<T extends { readonly name: string }>(nodes: readonly T[], known: readonly string[], byName: NameOrder): T[] {
  const rank = (name: string): number => {
    const index = known.indexOf(name);
    return index < 0 ? known.length : index;
  };
  return [...nodes].sort((left, right) => rank(left.name) - rank(right.name) || byName(left.name, right.name));
}

/** Folders before files, except among chapters: those are read in one order, 序章.md before 第一卷/ and 尾声.md after it. */
function freezeDirectory(value: MutableDirectory, byName: NameOrder): FileTreeDirectory {
  const directories = sortNodes([...value.directories.values()].map((child) => freezeDirectory(child, byName)), FOLDER_ORDER, byName);
  const files = sortNodes(value.files, EPISODE_DOCUMENT_ORDER, byName);
  return {
    kind: "directory",
    name: value.name,
    path: value.path,
    fileCount: files.length + directories.reduce((sum, child) => sum + child.fileCount, 0),
    children: isChapterPath(`${value.path}/1.md`) ? sortNodes([...directories, ...files], [], byName) : [...directories, ...files]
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
  return freezeDirectory(root, createPathOrder()).children;
}

// not-ui: ids of the groups that gather files of the project root; a group's id is the key of its open state
export const ROOT_GROUPS = { project: "项目", shortStory: "短篇", publishing: "发布资料", other: "其他" } as const;

const ROOT_GROUP_LABELS: ReadonlyMap<string, PlainKey> = new Map([
  [ROOT_GROUPS.project, "shell.tree.project"],
  [ROOT_GROUPS.shortStory, "shell.tree.shortStory"],
  [ROOT_GROUPS.publishing, "shell.activity.publishing"],
  [ROOT_GROUPS.other, "shell.tree.other"]
]);

/** The top-level group a workspace file is listed under. */
export function groupForPath(path: string): string {
  if (path === "short-drama.json") return ROOT_GROUPS.project;
  if (SHORT_STORY_FILES.has(path)) return ROOT_GROUPS.shortStory;
  if (/^发布资料(?:-[^/]+)?\.md$/u.test(path)) return ROOT_GROUPS.publishing;
  return path.split("/", 1)[0] ?? ROOT_GROUPS.other;
}

/** The name a group is shown under. A folder keeps its own in every language, also one called like a group. */
export function groupLabel({ t }: I18n, group: string, files: readonly { readonly path: string }[]): string {
  const label = files.some(({ path }) => path.startsWith(`${group}/`)) ? undefined : ROOT_GROUP_LABELS.get(group);
  return label === undefined ? group : t(label);
}
