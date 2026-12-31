export const STORY_DIRECTORIES = ["正文", "大纲", "设定", "追踪", "对标", "参考资料", "拆文库", "扫榜", "封面"] as const;
export const DRAMA_DIRECTORIES = ["输入", "项目开发", "设定集", "剧集", "交付", "创作者决策", "审查"] as const;
export const GAME_DIRECTORY = "game-adaptations";
export const VIDEO_DIRECTORY = "video-recaps";
// Preview studios need only a small manifest-driven subset, so discover them before a very large
// prose workspace can consume the shared listing budget.
export const CREATIVE_DIRECTORIES = [VIDEO_DIRECTORY, GAME_DIRECTORY, ...STORY_DIRECTORIES, ...DRAMA_DIRECTORIES] as const;
/** Oh Story short fiction keeps one book as three files at the book root (DSH: the workspace root). */
export const SHORT_STORY_FILES = ["正文.md", "设定.md", "小节大纲.md"] as const;
export const SHORT_STORY_FILE_SET: ReadonlySet<string> = new Set<string>(SHORT_STORY_FILES);
/** Upstream's settings file; the folder that holds it is a short-drama project. */
export const DRAMA_PROJECT_FILE = "short-drama.json";
export const ROOT_FILES: ReadonlySet<string> = new Set<string>([DRAMA_PROJECT_FILE, ...SHORT_STORY_FILES]);
/** High-volume build/dependency/VCS directories never scanned or surfaced by creative routes. */
export const SKIPPED_SCAN_DIRECTORIES: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  "dist",
  ".next",
  ".vite",
  "__pycache__"
]);

const STORY_DIRECTORY_SET: ReadonlySet<string> = new Set<string>(STORY_DIRECTORIES);
const DRAMA_DIRECTORY_SET: ReadonlySet<string> = new Set<string>(DRAMA_DIRECTORIES);
const CREATIVE_DIRECTORY_SET: ReadonlySet<string> = new Set<string>(CREATIVE_DIRECTORIES);

const EDITABLE_EXTENSIONS = new Set([".md", ".txt", ".json", ".jsonl"]);
const GAME_EDITABLE_EXTENSIONS = new Set([...EDITABLE_EXTENSIONS, ".html", ".css", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx"]);
const VIDEO_EDITABLE_EXTENSIONS = new Set([...EDITABLE_EXTENSIONS, ".srt", ".ass"]);
const DELIVERY_DOCUMENT_EXTENSIONS = new Set([".pdf", ".docx"]);
const PUBLISH_ROOT_FILE_PATTERN = /^发布资料(?:-[^/]+)?\.md$/u;
export const MAX_BOOK_PREFIX_DEPTH = 4;

export function pathExtension(path: string): string {
  const slash = path.lastIndexOf("/");
  const name = slash < 0 ? path : path.slice(slash + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

export function isPublishRootFile(name: string): boolean {
  return !name.includes("/") && PUBLISH_ROOT_FILE_PATTERN.test(name);
}

/** Reject empty paths, absolute/backslash paths, traversal, and any dot-prefixed segment. */
export function safeRelativePath(path: string): boolean {
  return path !== ""
    && !path.startsWith("/")
    && !path.includes("\\")
    && !path.split("/").some((segment) => segment === "" || segment.startsWith("."));
}

/**
 * Match a multi-book novel layout `{bookPrefix}/{正文|大纲|设定|追踪|...}/...` or
 * `{bookPrefix}/{正文.md|设定.md|小节大纲.md|发布资料*.md}`, allowing nested book roots
 * up to depth 4 (matching Oh Story v0.11.0 `.active-book` discovery).
 */
function multiBookCreativeRoot(path: string): string | undefined {
  const parts = path.split("/");
  if (parts.length < 2) return undefined;
  const maxPrefix = Math.min(MAX_BOOK_PREFIX_DEPTH, parts.length - 1);
  for (let bookDepth = 1; bookDepth <= maxPrefix; bookDepth += 1) {
    const prefix = parts.slice(0, bookDepth);
    if (prefix.some((segment) => segment === "" || SKIPPED_SCAN_DIRECTORIES.has(segment) || CREATIVE_DIRECTORY_SET.has(segment))) {
      return undefined;
    }
    const child = parts[bookDepth]!;
    if (parts.length >= bookDepth + 2 && STORY_DIRECTORY_SET.has(child)) {
      return `${prefix.join("/")}/${child}`;
    }
    if (parts.length === bookDepth + 1 && (SHORT_STORY_FILE_SET.has(child) || isPublishRootFile(child))) {
      return prefix.join("/");
    }
  }
  return undefined;
}

/** The book folder a novel path belongs to: `青云志` for `青云志/正文/第1章.md`, "" when the workspace itself is the book. */
export function storyBook(path: string): string {
  const root = multiBookCreativeRoot(path);
  if (root === undefined) return "";
  const slash = root.lastIndexOf("/");
  return STORY_DIRECTORY_SET.has(root.slice(slash + 1)) ? root.slice(0, slash) : root;
}

/** Multi-book novel layouts keep books in `{书名}/{正文|大纲|设定|追踪|...}/` or `{书名}/正文.md` (up to depth 4). */
export function isMultiBookStoryPath(path: string): boolean {
  return multiBookCreativeRoot(path) !== undefined;
}

/** What an episode is written in, in the order it is worked on. */
export const EPISODE_DOCUMENTS: readonly string[] = ["剧本.md", "视觉设定.md", "分镜.md", "图片提示词.md", "视频提示词.md"];

/** A path below its short-drama project. */
export interface DramaPath {
  /** The project's folder in the workspace, or `""` for a project that is the workspace itself. */
  readonly project: string;
  /** The rest of the path, such as `剧集/EP001/剧本.md`. */
  readonly inProject: string;
}

/**
 * Splits a short-drama path at its project. A project is the workspace itself or a folder directly in
 * it, which is where upstream's `project_tool.py init ./my-drama` puts one.
 */
export function dramaPath(path: string | undefined): DramaPath | undefined {
  if (path === undefined) return undefined;
  const [first = "", second, ...rest] = path.split("/");
  if (path === DRAMA_PROJECT_FILE || DRAMA_DIRECTORY_SET.has(first)) return { project: "", inProject: path };
  if (second === undefined || !isDramaProjectFolder(first)) return undefined;
  if (rest.length === 0 ? second !== DRAMA_PROJECT_FILE : !DRAMA_DIRECTORY_SET.has(second)) return undefined;
  return { project: first, inProject: path.slice(first.length + 1) };
}

/**
 * The folder a path calls a short-drama project without proof. `剧集/` or the settings file make a folder
 * one; 我的小说/设定集/人物.md may just as well be a note of a novel, unless the folder is known as a project.
 */
export function unprovenDramaProject(path: string): string | undefined {
  const { project = "", inProject = "" } = dramaPath(path) ?? {};
  return project === "" || inProject === DRAMA_PROJECT_FILE || inProject.startsWith("剧集/") ? undefined : project;
}

/** Whether a folder directly in the workspace may hold a short-drama project, by its name alone. */
export function isDramaProjectFolder(name: string): boolean {
  return name !== "" && !name.startsWith(".") && !name.includes("\\") && !SKIPPED_SCAN_DIRECTORIES.has(name) && !CREATIVE_DIRECTORY_SET.has(name);
}

/** A path of the project as a path of the workspace. */
export function inDramaProject(project: string, path: string): string {
  return project === "" ? path : `${project}/${path}`;
}

/** A delivery the workbench cannot show itself, such as the screenplay as a PDF: DSH's viewer opens it. */
export function isDeliveryDocument(path: string): boolean {
  return DELIVERY_DOCUMENT_EXTENSIONS.has(pathExtension(path)) && dramaPath(path)?.inProject.startsWith("交付/") === true;
}

export function isCreativeRootPath(path: string): boolean {
  const root = path.split("/", 1)[0];
  return (root !== undefined && CREATIVE_DIRECTORY_SET.has(root))
    || ROOT_FILES.has(path)
    || isPublishRootFile(path)
    || isMultiBookStoryPath(path)
    || dramaPath(path) !== undefined;
}

/**
 * The authoritative creative root directory that must contain `path` after resolution.
 * Returns `""` for workspace-root creative files (such as `正文.md`, `short-drama.json`,
 * or `发布资料*.md`), which are confined to the workspace root itself. The settings file of a
 * short-drama project in its own folder is confined to that folder.
 */
export function creativeRootDirectory(path: string): string | undefined {
  if (!safeRelativePath(path)) return undefined;
  if (ROOT_FILES.has(path) || isPublishRootFile(path)) return "";
  const parts = path.split("/");
  const first = parts[0];
  if (first !== undefined && CREATIVE_DIRECTORY_SET.has(first)) return first;
  const drama = dramaPath(path);
  if (drama !== undefined) return drama.inProject === DRAMA_PROJECT_FILE ? drama.project : inDramaProject(drama.project, drama.inProject.split("/", 1)[0]!);
  return multiBookCreativeRoot(path);
}

export function editableCreativePath(path: string): boolean {
  const extensions = path.startsWith(`${GAME_DIRECTORY}/`) ? GAME_EDITABLE_EXTENSIONS
    : path.startsWith(`${VIDEO_DIRECTORY}/`) ? VIDEO_EDITABLE_EXTENSIONS
      : EDITABLE_EXTENSIONS;
  return extensions.has(pathExtension(path));
}

export function isStoryDirectory(directory: string): boolean {
  return STORY_DIRECTORY_SET.has(directory);
}
