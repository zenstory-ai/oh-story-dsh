import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import type { FileSystem, FsDirEntry, FsInfo, FsTarget } from "@deepseek-ai/dsh-fs";
import type { Session, SessionEvent } from "@deepseek-ai/dsh-session";
import type { PostToolDecision, PreToolDecision, ToolExecution } from "@deepseek-ai/dsh-tools";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decideChapterExtractorWrite,
  decideStoryMutation,
  detectProseHardDefects,
  detectStoryMutation,
  EXTRACTOR_FENCE_DENIAL,
  extractorFenceGuard,
  IMPORT_MARKER,
  postWriteReminderText,
  PROSE_GATE_DENIAL,
  registerOhStoryHooks,
  validateAnalysisInputWrite,
  validateStoryMutation
} from "../src/native-hooks.js";
import { ohStoryRoleFromEvents, resolvedOhStoryRole, resolveOhStoryRole, UNRECOGNIZED_OH_STORY_ROLE } from "../src/role-identity.js";

const roots: string[] = [];
type StoryFileSystem = Pick<FileSystem, "resolve" | "contains" | "stat" | "listDir" | "readBytes">;
// Upstream (Oh Story 0.8.1) blocks prose under a 细纲 with fewer than 30 characters besides # and whitespace.
const OUTLINE = "# 第一章\n\n江晨接下账号任务，决定当晚就发出第一条混剪，赌上自己在团里的去留。\n";
const VALID_TRACKING_STATE = `${JSON.stringify({ schema_version: 4, state_revision: 1, last_committed_chapter: 1 })}\n`;
const CLEAN_CHAPTER = `# 第一章\n\n${"林深推开铁门，夜风卷着细雨扑在脸上，巷口路灯忽明忽暗，他收紧衣领继续往前走。".repeat(4)}\n`;

function localDshFs(): StoryFileSystem {
  const resolveTarget = async (path: string, options?: { readonly cwd?: string }): Promise<FsTarget> => {
    const displayPath = isAbsolute(path) ? resolve(path) : resolve(options?.cwd ?? ".", path);
    return { targetKey: displayPath as FsTarget["targetKey"], displayPath };
  };
  return {
    resolve: vi.fn(resolveTarget),
    // Separator-agnostic, like DSH's own FileSystem: Windows display paths use backslashes.
    contains: (parent, child) => {
      const path = relative(parent.displayPath, child.displayPath);
      return path === "" || (!path.startsWith("..") && !isAbsolute(path));
    },
    stat: vi.fn(async (target): Promise<FsInfo | undefined> => stat(target.displayPath).then((info) => ({
      version: String(info.mtimeMs) as FsInfo["version"],
      type: info.isFile() ? "file" : info.isDirectory() ? "directory" : "other",
      size: info.size
    }), () => undefined)),
    listDir: vi.fn(async (target): Promise<FsDirEntry[]> => Promise.all((await readdir(target.displayPath, { withFileTypes: true })).map(async (entry) => ({
      name: entry.name,
      type: entry.isFile() ? "file" : entry.isDirectory() ? "directory" : "other",
      target: await resolveTarget(entry.name, { cwd: target.displayPath })
    })))),
    readBytes: vi.fn(async (target): Promise<Uint8Array> => readFile(target.displayPath))
  } as StoryFileSystem;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function workspace(prefix = "oh-story-hook-"): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

async function project(): Promise<string> {
  const root = await workspace();
  await mkdir(join(root, "大纲"));
  await mkdir(join(root, "追踪"));
  return root;
}

function mainSession(root: string, messages: () => readonly unknown[] = () => []): Session {
  return { header: { cwd: root }, deriveMessages: messages } as unknown as Session;
}

function agentOn(root: string, fs: StoryFileSystem, session = mainSession(root), workingDirectory?: unknown): ToolExecution["agent"] {
  return { session, ctx: { get: vi.fn((name: string) => name === "fs" ? fs : name === "workingDirectory" ? workingDirectory : undefined) } } as unknown as ToolExecution["agent"];
}

function execution(name: string, args: unknown, agent: ToolExecution["agent"]): ToolExecution {
  return { name, arguments: args, agent, signal: new AbortController().signal } as unknown as ToolExecution;
}

function descriptor(label: string | undefined): SessionEvent {
  return {
    type: "subagent/descriptor",
    seq: 0,
    time: 0,
    data: { version: 3, mode: "one-shot", provider: "spawn", ...(label === undefined ? {} : { label }) }
  } as unknown as SessionEvent;
}

function childSession(root: string, events: readonly SessionEvent[]): Session {
  return { header: { cwd: root, origin: "subagent", parentSession: "parent" }, inheritedEventCount: 0, readEvents: vi.fn(async () => events) } as unknown as Session;
}

function roleSession(root: string, label: string | undefined): Session {
  return childSession(root, [descriptor(label)]);
}

const allow = async (): Promise<PreToolDecision> => ({ kind: "allow" });

function outlineDenial(chapter: number, outline: string): string {
  return `Oh Story 阻止写入第 ${String(chapter)} 章：未找到对应的 ${outline}/细纲_第${String(chapter).padStart(3, "0")}章*.md。`
    + "先按 story-long-write 单章流程补建细纲再写正文。";
}

async function importMarker(book: string): Promise<void> {
  await mkdir(join(book, ".story", "work"), { recursive: true });
  await writeFile(join(book, ".story", "work", "导入中.md"), "导入《旧稿》\n");
}

describe("native DSH prose guards", () => {
  it("recognizes both DSH filesystem tool families and ignores editor views", () => {
    expect(detectStoryMutation("write", { file_path: "正文/第002章.md" }, "/books/demo"))
      .toMatchObject({ path: "正文/第002章.md", chapter: 2 });
    expect(detectStoryMutation("str_replace_editor", {
      command: "str_replace",
      path: "/books/demo/正文/第003章.md"
    }, "/books/demo")).toMatchObject({ path: "正文/第003章.md", chapter: 3 });
    expect(detectStoryMutation("str_replace_editor", {
      command: "view",
      path: "/books/demo/正文/第003章.md"
    }, "/books/demo")).toBeUndefined();
    // DSH accepts an indented patch header.
    expect(detectStoryMutation("apply_patch", { input: "*** Begin Patch\n  *** Add File: 正文/第006章.md\n+x\n*** End Patch" }, "/books/demo"))
      .toMatchObject({ path: "正文/第006章.md", chapter: 6 });
    expect(detectStoryMutation("write", { file_path: "正文/第004章.md" }, "dsh://workspace/story"))
      .toMatchObject({ root: "dsh://workspace/story", path: "正文/第004章.md", chapter: 4 });
    expect(detectStoryMutation("write", { file_path: "c:/books/demo/正文/分卷/../第005章.md" }, "C:\\books\\demo"))
      .toMatchObject({ root: "C:/books/demo", path: "正文/第005章.md", chapter: 5 });
  });

  it("finds the book that owns 正文/, including books in workspace subdirectories", () => {
    expect(detectStoryMutation("write", { file_path: "我的书/正文/第001章_开局.md" }, "/books"))
      .toMatchObject({ path: "我的书/正文/第001章_开局.md", chapter: 1 });
    expect(detectStoryMutation("write", { file_path: "正文/第一卷/第006章.md" }, "/books/demo"))
      .toMatchObject({ path: "正文/第一卷/第006章.md", chapter: 6 });
    expect(detectStoryMutation("write", { file_path: "正文/短篇.md" }, "/books/demo"))
      .toEqual({ root: "/books/demo", path: "正文/短篇.md" });
    expect(detectStoryMutation("write", { file_path: "正文/卷一_第002章.md" }, "/books/demo"))
      .toEqual({ root: "/books/demo", path: "正文/卷一_第002章.md" });
    expect(detectStoryMutation("write", { file_path: "大纲/细纲_第002章.md" }, "/books/demo")).toBeUndefined();
    expect(detectStoryMutation("write", { file_path: "正文" }, "/books/demo")).toBeUndefined();
    expect(detectStoryMutation("write", { file_path: "../正文/第001章.md" }, "/books/demo")).toBeUndefined();
  });

  it("requires the matching outline for a new chapter even before Tracking exists", async () => {
    // Since Oh Story 0.7.11 planning no longer creates 追踪/: a freshly planned
    // book has 大纲/ but no Tracking until right before its first chapter.
    const root = await workspace();
    await mkdir(join(root, "大纲"));
    await expect(validateStoryMutation(localDshFs(), { root, path: "正文/第001章.md", chapter: 1 }))
      .resolves.toBe(outlineDenial(1, "大纲"));
    await writeFile(join(root, "大纲", "细纲_第001章_开局.md"), OUTLINE);
    await expect(validateStoryMutation(localDshFs(), { root, path: "正文/第001章.md", chapter: 1 }))
      .resolves.toBeUndefined();
  });

  it("lets an import copy existing prose only while 拆文库/{书名} exists and Tracking is absent", async () => {
    const root = await workspace();
    await mkdir(join(root, "大纲"));
    const mutation = { root, path: "正文/第002章.md", chapter: 2 };
    await mkdir(join(root, "拆文库", "对标书"), { recursive: true });
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves.toContain("细纲_第002章");
    await mkdir(join(root, "拆文库", basename(root)), { recursive: true });
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves.toBeUndefined();
    await mkdir(join(root, "追踪"));
    await writeFile(join(root, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves.toContain("细纲_第002章");
  });

  it("opens the import window with DSH's marker only while Tracking state is absent", async () => {
    // Upstream story-import structure-mapping-long.md: Step 1 creates 大纲/ and 追踪/,
    // Step 2 copies the manuscript into 正文/, Step 10 writes 细纲, Phase 4 runs init.
    expect(IMPORT_MARKER).toBe(".story/work/导入中.md");
    const root = await workspace("oh-story-hook-import-");
    await mkdir(join(root, "大纲"));
    await mkdir(join(root, "追踪"));
    await mkdir(join(root, "拆文库", "对标书"), { recursive: true });
    const mutation = { root, path: "正文/第007章_旧稿.md", chapter: 7 };
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves.toBe(outlineDenial(7, "大纲"));
    await importMarker(root);
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves.toBeUndefined();
    await writeFile(join(root, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves.toBe(outlineDenial(7, "大纲"));
  });

  it("reads the import marker from the book directory, not the workspace root", async () => {
    const root = await workspace();
    await mkdir(join(root, "我的书", "大纲"), { recursive: true });
    const mutation = { root, path: "我的书/正文/第001章.md", chapter: 1 };
    await importMarker(root);
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves.toBe(outlineDenial(1, "我的书/大纲"));
    await importMarker(join(root, "我的书"));
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves.toBeUndefined();
  });

  it("requires the matching chapter outline", async () => {
    const root = await project();
    await writeFile(join(root, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    await expect(validateStoryMutation(localDshFs(), { root, path: "正文/第002章.md", chapter: 2 }))
      .resolves.toContain("细纲");
  });

  it("allows a mutation when Tracking and the matching outline exist", async () => {
    const root = await project();
    await writeFile(join(root, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    await writeFile(join(root, "大纲", "细纲_第002章_回声.md"), OUTLINE);
    await expect(validateStoryMutation(localDshFs(), { root, path: "正文/第002章.md", chapter: 2 }))
      .resolves.toBeUndefined();
  });

  it("blocks a chapter whose every outline is empty, like upstream's outlineIsEmpty", async () => {
    const root = await project();
    await writeFile(join(root, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    const mutation = { root, path: "正文/第002章.md", chapter: 2 };
    // BOM, heading marks and whitespace (full-width space included) do not count toward the 30 characters.
    await writeFile(join(root, "大纲", "细纲_第002章.md"), "\uFEFF# 第二章\n\n##　情节点\n- 待定\n");
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves
      .toBe("Oh Story 阻止写入第 2 章：细纲 大纲/细纲_第002章.md 是空的（不计 # 号和空白不到 30 字）。先按 story-long-write 单章流程把细纲写完整（这章发生什么、主角做什么选择），再写正文。");
    await writeFile(join(root, "大纲", "细纲_第02章_回声.md"), OUTLINE);
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves.toBeUndefined();
  });

  it("treats an outline that is not UTF-8 as written, as upstream does", async () => {
    const root = await project();
    await writeFile(join(root, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    await writeFile(join(root, "大纲", "细纲_第002章.md"), Buffer.from([0xff, 0xfe, 0x00]));
    await expect(validateStoryMutation(localDshFs(), { root, path: "正文/第002章.md", chapter: 2 })).resolves.toBeUndefined();
  });

  it("does not gate rewriting an existing chapter on its outline", async () => {
    const root = await project();
    await writeFile(join(root, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    await mkdir(join(root, "正文"));
    await writeFile(join(root, "正文", "第002章.md"), "# 第二章\n");
    await expect(validateStoryMutation(localDshFs(), { root, path: "正文/第002章.md", chapter: 2 }))
      .resolves.toBeUndefined();
  });

  it("guards a book in a workspace subdirectory against its own outline and import analysis", async () => {
    const root = await workspace();
    await mkdir(join(root, "我的书", "大纲"), { recursive: true });
    const mutation = { root, path: "我的书/正文/第001章.md", chapter: 1 };
    await expect(validateStoryMutation(localDshFs(), mutation))
      .resolves.toBe(outlineDenial(1, "我的书/大纲"));
    await mkdir(join(root, "拆文库", "我的书"), { recursive: true });
    await expect(validateStoryMutation(localDshFs(), mutation)).resolves.toBeUndefined();
  });

  it("leaves host-bound writes to DSH instead of judging them against host files", async () => {
    const root = await project();
    const agent = agentOn(root, localDshFs());
    const bound = { ...execution("write", { file_path: "正文/第002章.md", content: "x" }, agent), host: { id: "remote" } } as unknown as ToolExecution;
    await expect(decideStoryMutation(bound, async () => ({ kind: "allow" }))).resolves.toEqual({ kind: "allow" });
    expect(agent?.ctx.get).not.toHaveBeenCalled();
  });

  it("resolves chapter paths of a derived write through definition.origin", async () => {
    const root = await project();
    const agent = agentOn(root, localDshFs());
    const derived = { ...execution("x_write", { file_path: "正文/第002章.md", content: "x" }, agent), definition: { name: "x_write", origin: { name: "write" } } } as unknown as ToolExecution;
    await expect(decideStoryMutation(derived, async () => ({ kind: "allow" }))).resolves.toEqual({ kind: "deny", reason: outlineDenial(2, "大纲"), info: PROSE_GATE_DENIAL });
  });

  it("preserves DSH's downstream permission decision instead of forcing ask", async () => {
    const root = await project();
    const fs = localDshFs();
    const agent = agentOn(root, fs);
    await writeFile(join(root, "大纲", "细纲_第002章.md"), OUTLINE);
    await expect(decideStoryMutation(execution("write", { file_path: "正文/第002章.md" }, agent), async () => ({ kind: "allow" })))
      .resolves.toEqual({ kind: "allow" });
    expect(agent?.ctx.get).toHaveBeenCalledWith("fs");
  });

  it("does not impose long-form guards on a plain short-story workspace", async () => {
    const root = await workspace("oh-story-hook-short-");
    await expect(validateStoryMutation(localDshFs(), { root, path: "正文/短篇.md" })).resolves.toBeUndefined();
  });

  it("leaves a plain workspace with only 正文/ free to create chapter files", async () => {
    const root = await workspace("oh-story-hook-plain-");
    await mkdir(join(root, "正文"));
    await expect(validateStoryMutation(localDshFs(), { root, path: "正文/第001章_通用会话.md", chapter: 1 }))
      .resolves.toBeUndefined();
  });

  it("reads the calling Agent filesystem instead of the host filesystem", async () => {
    const calls: string[] = [];
    const entries = new Map<string, "file" | "directory">([
      ["/virtual-story/大纲", "directory"],
      ["/virtual-story/追踪", "directory"],
      ["/virtual-story/追踪/_tracking-state.json", "file"]
    ]);
    const fs = {
      resolve: vi.fn(async (path: string, options?: { readonly cwd?: string }): Promise<FsTarget> => {
        const displayPath = path.startsWith("/") ? path : `${options?.cwd ?? ""}/${path}`;
        calls.push(displayPath);
        return { targetKey: displayPath as FsTarget["targetKey"], displayPath };
      }),
      contains: vi.fn(() => true),
      stat: vi.fn(async (target: FsTarget): Promise<FsInfo | undefined> => {
        const type = entries.get(target.displayPath);
        return type === undefined ? undefined : { type, version: "v1" as FsInfo["version"] };
      }),
      listDir: vi.fn(async (): Promise<FsDirEntry[]> => [{
        name: "细纲_第002章_虚拟.md",
        type: "file",
        target: {
          targetKey: "/virtual-story/大纲/细纲_第002章_虚拟.md" as FsTarget["targetKey"],
          displayPath: "/virtual-story/大纲/细纲_第002章_虚拟.md"
        }
      }]),
      readBytes: vi.fn(async (target: FsTarget): Promise<Uint8Array> => {
        calls.push(target.displayPath);
        return new TextEncoder().encode(target.displayPath.endsWith("_tracking-state.json") ? VALID_TRACKING_STATE : OUTLINE);
      })
    } as StoryFileSystem;
    const agent = agentOn("/virtual-story", fs);

    await expect(decideStoryMutation(execution("write", { file_path: "正文/第002章.md" }, agent), async () => ({ kind: "allow" })))
      .resolves.toEqual({ kind: "allow" });
    expect(agent?.ctx.get).toHaveBeenCalledWith("fs");
    expect(calls).toEqual(expect.arrayContaining(["/virtual-story/大纲", "/virtual-story/正文/第002章.md", "/virtual-story/大纲/细纲_第002章_虚拟.md"]));
  });

  it("enforces the outline gate when the workspace cwd is a symlink and the tool writes the canonical path", async () => {
    const actualRoot = await project();
    const linkParent = await workspace("oh-story-hook-link-");
    const symlinkRoot = join(linkParent, "book-link");
    await symlink(actualRoot, symlinkRoot);
    const canonicalRoot = await realpath(actualRoot);
    const baseFs = localDshFs();
    const canonicalFs: StoryFileSystem = {
      ...baseFs,
      resolve: vi.fn(async (path: string, options?: { readonly cwd?: string }): Promise<FsTarget> => {
        const raw = isAbsolute(path) ? resolve(path) : resolve(options?.cwd ?? ".", path);
        const parentReal = await realpath(resolve(raw, "..")).catch(() => resolve(raw, ".."));
        const displayPath = await realpath(raw).catch(() => join(parentReal, basename(raw)));
        return { targetKey: displayPath as FsTarget["targetKey"], displayPath };
      })
    };
    const agent = agentOn(symlinkRoot, canonicalFs);
    const canonicalChapter = join(canonicalRoot, "正文", "第002章.md");
    await expect(decideStoryMutation(execution("write", { file_path: canonicalChapter }, agent), allow))
      .resolves.toEqual({ kind: "deny", reason: outlineDenial(2, "大纲"), info: PROSE_GATE_DENIAL });
    await writeFile(join(actualRoot, "大纲", "细纲_第002章.md"), OUTLINE);
    await expect(decideStoryMutation(execution("write", { file_path: canonicalChapter }, agent), allow))
      .resolves.toEqual({ kind: "allow" });
  });
});

describe("chapter-extractor write fence", () => {
  async function analysisProject(): Promise<string> {
    const root = await workspace("oh-story-extractor-");
    await mkdir(join(root, "拆文库", "某书", "_analysis_cache"), { recursive: true });
    await writeFile(join(root, "拆文库", "某书", "_progress.md"), "# 进度\n");
    await mkdir(join(root, "拆文库", "无索引", "_analysis_cache"), { recursive: true });
    await mkdir(join(root, "大纲"));
    await writeFile(join(root, "大纲", "细纲_第001章.md"), OUTLINE);
    return root;
  }

  it("accepts only 输入-{RAW|REUSE}-{起章}-{止章}.md inside a real 拆文目录's _analysis_cache", async () => {
    const root = await analysisProject();
    const fs = localDshFs();
    for (const path of [
      "拆文库/某书/_analysis_cache/输入-RAW-4-6.md",
      "拆文库/某书/_analysis_cache/输入-REUSE-1-3.md",
      join(root, "拆文库", "某书", "_analysis_cache", "输入-RAW-7-7.md")
    ]) await expect(validateAnalysisInputWrite(fs, root, path)).resolves.toBeUndefined();

    await writeFile(join(root, "拆文库", "无索引", "chapter_index.csv"), "chapter\n");
    await expect(validateAnalysisInputWrite(fs, root, "拆文库/无索引/_analysis_cache/输入-RAW-1-3.md")).resolves.toBeUndefined();
  });

  it("names every broken rule, like upstream's analysis-input-guard", async () => {
    const root = await analysisProject();
    const outside = await workspace("oh-story-extractor-outside-");
    await mkdir(join(outside, "_analysis_cache"));
    await writeFile(join(outside, "_progress.md"), "# 进度\n");
    const fs = localDshFs();
    const cases: ReadonlyArray<readonly [string | undefined, readonly string[]]> = [
      ["正文/第001章.md", ["文件名必须是 输入-{RAW|REUSE}-{起章}-{止章}.md", "只能写在拆文目录的 _analysis_cache/ 下"]],
      ["拆文库/某书/_analysis_cache/批次-RAW-4-6.md", ["文件名必须是"]],
      ["拆文库/某书/输入-RAW-4-6.md", ["只能写在拆文目录的 _analysis_cache/ 下"]],
      ["拆文库/某书/_analysis_cache/输入-RAW-6-4.md", ["批次章号范围无效"]],
      ["拆文库/某书/_analysis_cache/输入-RAW-0-2.md", ["批次章号范围无效"]],
      ["拆文库/无索引/_analysis_cache/输入-RAW-1-3.md", ["上级目录不是拆文目录（缺 chapter_index.csv 与 _progress.md）"]],
      [join(outside, "_analysis_cache", "输入-RAW-1-3.md"), ["路径在项目目录之外"]],
      [undefined, ["写入没有给出文件路径"]]
    ];
    for (const [path, reasons] of cases) {
      const reason = await validateAnalysisInputWrite(fs, root, path);
      expect(reason).toContain("Oh Story 阻止 chapter-extractor 写入");
      expect(reason).toContain("只允许写调用方给的 {拆文目录}/_analysis_cache/输入-{批次ID}.md");
      for (const expected of reasons) expect(reason).toContain(expected);
    }

    const statSpy = vi.fn((...args: Parameters<StoryFileSystem["stat"]>) => fs.stat(...args));
    const trackedFs: StoryFileSystem = { ...fs, stat: statSpy };
    await validateAnalysisInputWrite(trackedFs, root, join(outside, "_analysis_cache", "输入-RAW-1-3.md"));
    expect(statSpy).not.toHaveBeenCalled();
  });

  it("keeps the extractor fence closed for writes bound to a remote host", async () => {
    const root = await analysisProject();
    const extractor = agentOn(root, localDshFs(), roleSession(root, "oh-story:chapter-extractor"));
    const next = vi.fn(allow);
    const bound = { ...execution("write", { file_path: "拆文库/某书/_analysis_cache/输入-RAW-4-6.md", content: "x" }, extractor), host: { id: "remote" } } as unknown as ToolExecution;
    await expect(decideChapterExtractorWrite(bound, next)).resolves.toMatchObject({ kind: "deny", reason: expect.stringContaining("无法确认项目目录") });
    expect(next).not.toHaveBeenCalled();
  });

  // DSH's exec-host `prefix` style offers per-host copies such as `build_write`, derived through
  // `definition.origin`; the fence follows that chain instead of the call name.
  it("keeps the extractor fence closed for host-prefixed copies bound through host", async () => {
    const root = await analysisProject();
    const extractor = agentOn(root, localDshFs(), roleSession(root, "oh-story:chapter-extractor"));
    const derived = (name: string) => ({ name: `build_${name}`, origin: { name } });
    for (const name of ["write", "edit", "apply_patch"]) {
      const next = vi.fn(allow);
      const bound = { ...execution(`build_${name}`, { file_path: "拆文库/某书/_analysis_cache/输入-RAW-4-6.md", content: "x" }, extractor), definition: derived(name), host: { id: "build" } } as unknown as ToolExecution;
      await expect(decideChapterExtractorWrite(bound, next), name).resolves.toMatchObject({ kind: "deny" });
      expect(next, name).not.toHaveBeenCalled();
    }
    const read = vi.fn(allow);
    const boundRead = { ...execution("build_read", { file_path: "正文/第001章.md" }, extractor), definition: derived("read"), host: { id: "build" } } as unknown as ToolExecution;
    await expect(decideChapterExtractorWrite(boundRead, read)).resolves.toEqual({ kind: "allow" });
    expect(read).toHaveBeenCalledOnce();
  });

  it("identifies the extractor from its DSH subagent descriptor and fences only its file mutations", async () => {
    const root = await analysisProject();
    const fs = localDshFs();
    const extractor = agentOn(root, fs, roleSession(root, "oh-story:chapter-extractor"));
    const next = vi.fn(allow);

    await expect(decideChapterExtractorWrite(execution("write", { file_path: "拆文库/某书/_analysis_cache/输入-RAW-4-6.md", content: "x" }, extractor), next))
      .resolves.toEqual({ kind: "allow" });
    await expect(decideChapterExtractorWrite(execution("edit", { file_path: "拆文库/某书/_analysis_cache/输入-RAW-4-6.md", old_string: "a", new_string: "b" }, extractor), next))
      .resolves.toEqual({ kind: "allow" });
    await expect(decideChapterExtractorWrite(execution("read", { file_path: "原文/原文.txt" }, extractor), next))
      .resolves.toEqual({ kind: "allow" });
    await expect(decideChapterExtractorWrite(execution("str_replace_editor", { command: "view", path: "正文/第001章.md" }, extractor), next))
      .resolves.toEqual({ kind: "allow" });
    expect(next).toHaveBeenCalledTimes(4);

    for (const call of [
      execution("write", { file_path: "正文/第001章.md", content: "x" }, extractor),
      execution("edit", { file_path: "拆文库/某书/章节/第1章_摘要.md", old_string: "a", new_string: "b" }, extractor),
      execution("str_replace_editor", { command: "create", path: "设定/角色/甲.md", file_text: "x" }, extractor),
      execution("write", { content: "x" }, extractor)
    ]) {
      const decision = await decideChapterExtractorWrite(call, next);
      expect(decision).toMatchObject({ kind: "deny" });
      expect((decision as { readonly reason: string }).reason).toContain("chapter-extractor");
    }
    expect(next).toHaveBeenCalledTimes(4);
  });

  it("fails closed when the extractor's Agent exposes no filesystem", async () => {
    const root = await analysisProject();
    const session = roleSession(root, "oh-story:chapter-extractor");
    const agent = { session, ctx: { get: vi.fn(() => undefined) } } as unknown as ToolExecution["agent"];
    const next = vi.fn(allow);
    const decision = await decideChapterExtractorWrite(
      execution("write", { file_path: "拆文库/某书/_analysis_cache/输入-RAW-4-6.md", content: "x" }, agent),
      next
    );
    expect(decision).toEqual({
      kind: "deny",
      reason: "Oh Story 阻止 chapter-extractor 写入：无法确认项目目录。只允许写调用方给的 {拆文目录}/_analysis_cache/输入-{批次ID}.md（批次 ID 如 RAW-4-6），不写其他文件。",
      info: EXTRACTOR_FENCE_DENIAL
    });
    expect(agent?.ctx.get).toHaveBeenCalledWith("fs");
    expect(next).not.toHaveBeenCalled();
  });

  it("leaves the main Agent, other Roles, and non-Oh-Story subagents unfenced", async () => {
    const root = await analysisProject();
    const fs = localDshFs();
    const write = { file_path: "正文/第001章.md", content: "x" };
    for (const session of [
      mainSession(root),
      roleSession(root, "oh-story:narrative-writer"),
      roleSession(root, "summarize the codebase"),
      roleSession(root, undefined)
    ]) {
      const next = vi.fn(allow);
      await expect(decideChapterExtractorWrite(execution("write", write, agentOn(root, fs, session)), next))
        .resolves.toEqual({ kind: "allow" });
      expect(next).toHaveBeenCalledOnce();
    }
  });

  it("fails closed for a child labelled as an oh-story Role the plugin cannot identify", async () => {
    const root = await analysisProject();
    const fs = localDshFs();
    const batch = { file_path: "拆文库/某书/_analysis_cache/输入-RAW-4-6.md", content: "x" };
    // A current-version descriptor with a field DSH's fold rejects, still carrying our label.
    const malformed = childSession(root, [{
      type: "subagent/descriptor", seq: 0, time: 0,
      data: { version: 3, mode: "one-shot", provider: "spawn", label: "oh-story:chapter-extractor", extra: true }
    } as unknown as SessionEvent]);
    const future = childSession(root, [{
      type: "subagent/descriptor", seq: 0, time: 0, data: { version: 4, mode: "one-shot", provider: "spawn", label: "oh-story:narrative-writer" }
    } as unknown as SessionEvent]);
    for (const session of [roleSession(root, "oh-story:unknown-role"), malformed, future]) {
      await expect(resolveOhStoryRole(session)).resolves.toBe(UNRECOGNIZED_OH_STORY_ROLE);
      const agent = agentOn(root, fs, session);
      const next = vi.fn(allow);
      for (const call of [execution("write", batch, agent), execution("apply_patch", { input: "*** Begin Patch\n*** Add File: 正文/第002章.md\n+x\n*** End Patch" }, agent)]) {
        await expect(decideChapterExtractorWrite(call, next)).resolves.toMatchObject({ kind: "deny", reason: expect.stringContaining("无法确认它是哪个 Role"), info: EXTRACTOR_FENCE_DENIAL });
        expect(extractorFenceGuard(call)).toMatchObject({ reason: expect.stringContaining("无法确认它是哪个 Role"), info: EXTRACTOR_FENCE_DENIAL });
      }
      await expect(decideChapterExtractorWrite(execution("read", { file_path: "原文/原文.txt" }, agent), next)).resolves.toEqual({ kind: "allow" });
      expect(next).toHaveBeenCalledOnce();
    }
  });

  it("reads each child's log once and never a main Session's", async () => {
    const extractor = roleSession("/books/demo", "oh-story:chapter-extractor");
    const ordinary = roleSession("/books/demo", "review the diff");
    expect(resolvedOhStoryRole(extractor)).toBeUndefined();
    for (let call = 0; call < 2; call += 1) {
      await expect(resolveOhStoryRole(extractor)).resolves.toBe("chapter-extractor");
      await expect(resolveOhStoryRole(ordinary)).resolves.toBeUndefined();
    }
    expect(resolvedOhStoryRole(extractor)).toBe("chapter-extractor");
    expect(extractor.readEvents).toHaveBeenCalledOnce();
    expect(ordinary.readEvents).toHaveBeenCalledOnce();
    const main = { header: { cwd: "/books/demo" }, readEvents: vi.fn() } as unknown as Session;
    await expect(resolveOhStoryRole(main)).resolves.toBeUndefined();
    expect(main.readEvents).not.toHaveBeenCalled();
    expect(ohStoryRoleFromEvents([])).toBeUndefined();
  });

  it("repeats the literal extractor checks as a guard that holds whatever pre-execute decides", async () => {
    const root = await analysisProject();
    const fs = localDshFs();
    const extractor = agentOn(root, fs, roleSession(root, "oh-story:chapter-extractor"));
    const batch = "拆文库/某书/_analysis_cache/输入-RAW-4-6.md";
    // The plugin reads the Role when DSH creates the child, before its first tool call.
    await resolveOhStoryRole(extractor!.session);
    for (const call of [
      execution("write", { file_path: "正文/第001章.md", content: "x" }, extractor),
      // DSH accepts an indented patch header.
      execution("apply_patch", { input: "*** Begin Patch\n  *** Update File: 正文/第001章.md\n@@\n-a\n+b\n*** End Patch" }, extractor),
      execution("write", { content: "x" }, extractor),
      execution("edit", { file_path: "拆文库/某书/_analysis_cache/输入-RAW-6-4.md", old_string: "a", new_string: "b" }, extractor),
      execution("str_replace_editor", { command: "create", path: "拆文库/某书/输入-RAW-4-6.md", file_text: "x" }, extractor)
    ]) {
      const denial = extractorFenceGuard(call);
      expect(denial).toMatchObject({ info: EXTRACTOR_FENCE_DENIAL });
      // The guard's reason is the same text the pre-execute listener gives for the same call.
      const decided = await decideChapterExtractorWrite(call, vi.fn(allow));
      expect(decided).toEqual({ kind: "deny", reason: denial!.reason, info: EXTRACTOR_FENCE_DENIAL });
    }
    // Spellings the resolver accepts never trip the guard; containment and markers stay in pre-execute.
    for (const path of [batch, `./${batch}`, `拆文库/某书/../某书/_analysis_cache/输入-RAW-4-6.md`, join(root, batch), join(root, batch).replaceAll("/", "\\")]) {
      expect(extractorFenceGuard(execution("write", { file_path: path, content: "x" }, extractor)), path).toBeUndefined();
    }
    expect(extractorFenceGuard(execution("write", { file_path: "拆文库/无索引/_analysis_cache/输入-RAW-4-6.md", content: "x" }, extractor))).toBeUndefined();
    expect(extractorFenceGuard(execution("read", { file_path: "正文/第001章.md" }, extractor))).toBeUndefined();
    expect(extractorFenceGuard(execution("write", { file_path: "正文/第001章.md", content: "x" }, agentOn(root, fs)))).toBeUndefined();
  });

  it("treats the first descriptor as authoritative", async () => {
    await expect(resolveOhStoryRole(childSession("/books/demo", [descriptor("oh-story:chapter-extractor"), descriptor("oh-story:narrative-writer")])))
      .resolves.toBe("chapter-extractor");
  });

  it("ends a canceled write as canceled instead of blaming the missing file it could not read", async () => {
    const root = await analysisProject();
    const controller = new AbortController();
    const fs = { ...localDshFs(), stat: vi.fn(async () => { controller.abort(); throw new Error("canceled"); }) };
    const canceled = (path: string, agent: ToolExecution["agent"]) => ({ ...execution("write", { file_path: path, content: "x" }, agent), signal: controller.signal });
    await expect(decideChapterExtractorWrite(canceled("拆文库/某书/_analysis_cache/输入-RAW-4-6.md", agentOn(root, fs, roleSession(root, "oh-story:chapter-extractor"))), vi.fn(allow)))
      .rejects.toMatchObject({ name: "AbortError" });

    const later = new AbortController();
    const listing = { ...localDshFs(), listDir: vi.fn(async () => { later.abort(); throw new Error("canceled"); }) };
    await expect(decideStoryMutation({ ...execution("write", { file_path: "正文/第001章.md", content: "x" }, agentOn(root, listing)), signal: later.signal }, vi.fn(allow)))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("registered native hooks", () => {
  type Handler = (...args: unknown[]) => unknown;

  function registered(): Map<string, Handler[]> {
    const handlers = new Map<string, Handler[]>();
    const add = (name: string, handler: Handler): () => void => {
      handlers.set(name, [...handlers.get(name) ?? [], handler]);
      return () => {};
    };
    const context = {
      on: vi.fn(add),
      tools: { guard: vi.fn((guard: Handler) => add("guard", guard)) }
    } as unknown as Context;
    registerOhStoryHooks(context);
    return handlers;
  }

  /** DSH's pipeline: the pre-execute waterfall, then every guard when the waterfall allowed. */
  async function preExecute(handlers: Map<string, Handler[]>, exec: ToolExecution, earlier: readonly Handler[] = []): Promise<PreToolDecision> {
    const chain = [...earlier, ...handlers.get("tools/pre-execute") ?? []];
    const run = async (index: number): Promise<PreToolDecision> => index >= chain.length
      ? { kind: "allow" }
      : await chain[index]!(exec, () => run(index + 1)) as PreToolDecision;
    const decision = await run(0);
    if (decision.kind !== "allow") return decision;
    for (const guard of handlers.get("guard") ?? []) {
      const denial = guard(exec) as string | { readonly reason: string } | undefined;
      if (denial !== undefined) return { kind: "deny", ...typeof denial === "string" ? { reason: denial } : denial };
    }
    return decision;
  }

  it("joins DSH's tool pipeline with two pre-execute gates, one guard and one post-execute reminder", () => {
    const handlers = registered();
    expect([...handlers.keys()]).toEqual(["tools/pre-execute", "guard", "tools/post-execute"]);
    expect(handlers.get("tools/pre-execute")).toHaveLength(2);
    expect(handlers.get("guard")).toEqual([extractorFenceGuard]);
  });

  it("follows the Session to the directory it was moved to", async () => {
    const handlers = registered();
    const original = await workspace("oh-story-hook-original-");
    const moved = await project();
    await writeFile(join(moved, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    const workingDirectory = { get: () => moved, ensure: vi.fn(async () => moved) };
    const main = agentOn(original, localDshFs(), mainSession(original), workingDirectory);
    const write = execution("write", { file_path: "正文/第001章.md", content: "x" }, main);
    await expect(preExecute(handlers, write)).resolves.toEqual({ kind: "deny", reason: outlineDenial(1, "大纲"), info: PROSE_GATE_DENIAL });
    expect(workingDirectory.ensure).toHaveBeenCalledWith(main, write.signal);
    const accept = async (): Promise<PostToolDecision> => ({ kind: "accept" } as PostToolDecision);
    await mkdir(join(moved, "正文"));
    await writeFile(join(moved, "正文", "第001章.md"), CLEAN_CHAPTER);
    await expect(handlers.get("tools/post-execute")![0]!(write, { isError: false }, accept))
      .resolves.toMatchObject({ additionalContexts: [expect.anything()] });

    const analysis = await workspace("oh-story-hook-analysis-");
    await mkdir(join(analysis, "拆文库", "某书", "_analysis_cache"), { recursive: true });
    await writeFile(join(analysis, "拆文库", "某书", "_progress.md"), "x");
    const extractor = agentOn(original, localDshFs(), roleSession(original, "oh-story:chapter-extractor"), { get: () => analysis, ensure: async () => analysis });
    await expect(preExecute(handlers, execution("write", { file_path: "拆文库/某书/_analysis_cache/输入-RAW-4-6.md", content: "x" }, extractor)))
      .resolves.toEqual({ kind: "allow" });
  });

  it("keeps the extractor fenced when an earlier pre-execute listener allows without asking the rest", async () => {
    const handlers = registered();
    const root = await workspace();
    const extractor = agentOn(root, localDshFs(), roleSession(root, "oh-story:chapter-extractor"));
    const permissive: Handler = async () => ({ kind: "allow" });
    await resolveOhStoryRole(extractor!.session);
    await expect(preExecute(handlers, execution("write", { file_path: "正文/第001章.md", content: "x" }, extractor), [permissive]))
      .resolves.toMatchObject({ kind: "deny", reason: expect.stringContaining("chapter-extractor"), info: EXTRACTOR_FENCE_DENIAL });
  });

  it("denies a first chapter without its 细纲 through the registered pre-execute chain", async () => {
    // A freshly planned book: 大纲/ exists, 追踪/ does not, and no 细纲 yet.
    const handlers = registered();
    const root = await workspace();
    await mkdir(join(root, "大纲"));
    const main = agentOn(root, localDshFs());
    for (const call of [
      execution("write", { file_path: "正文/第001章.md", content: "x" }, main),
      execution("str_replace_editor", { command: "create", path: join(root, "正文", "第001章.md"), file_text: "x" }, main)
    ]) await expect(preExecute(handlers, call)).resolves.toEqual({ kind: "deny", reason: outlineDenial(1, "大纲"), info: PROSE_GATE_DENIAL });

    await writeFile(join(root, "大纲", "细纲_第001章.md"), OUTLINE);
    await expect(preExecute(handlers, execution("write", { file_path: "正文/第001章.md", content: "x" }, main)))
      .resolves.toEqual({ kind: "allow" });
  });

  it("fails the extractor fence closed through the registered chain when fs is unavailable", async () => {
    const handlers = registered();
    const root = await workspace();
    const session = roleSession(root, "oh-story:chapter-extractor");
    const agent = { session, ctx: { get: vi.fn(() => undefined) } } as unknown as ToolExecution["agent"];
    await expect(preExecute(handlers, execution("write", { file_path: "拆文库/某书/_analysis_cache/输入-RAW-1-3.md", content: "x" }, agent)))
      .resolves.toMatchObject({ kind: "deny", reason: expect.stringContaining("无法确认项目目录") });
  });

  it("skips the post-write reminder for writes bound to a remote host", async () => {
    const handlers = registered();
    const postExecute = handlers.get("tools/post-execute")![0]!;
    const downstream = { kind: "accept" } as PostToolDecision;
    const book = await project();
    await writeFile(join(book, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    await mkdir(join(book, "正文"));
    await writeFile(join(book, "正文", "第001章.md"), CLEAN_CHAPTER);
    const agent = agentOn(book, localDshFs());
    const bound = { ...execution("write", { file_path: "正文/第001章.md", content: "x" }, agent), host: { id: "remote" } } as ToolExecution;
    await expect(postExecute(bound, { isError: false }, async () => downstream)).resolves.toBe(downstream);
  });

  it("reminds the writer to commit Tracking with upstream scripts at chapter close, never by hand", async () => {
    const handlers = registered();
    const postExecute = handlers.get("tools/post-execute")![0]!;
    const accept = async (): Promise<PostToolDecision> => ({ kind: "accept" } as PostToolDecision);

    const book = await project();
    await writeFile(join(book, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    await mkdir(join(book, "正文"));
    await writeFile(join(book, "正文", "第001章.md"), CLEAN_CHAPTER);
    const bookWrite = execution("write", { file_path: "正文/第001章.md", content: "x" }, agentOn(book, localDshFs()));
    const decision = await postExecute(bookWrite, { isError: false }, accept) as PostToolDecision & { readonly additionalContexts?: readonly unknown[] };
    expect(decision.additionalContexts).toHaveLength(1);
    const reminder = JSON.stringify(decision.additionalContexts);
    expect(reminder).toContain("oh-story-post-write");
    expect(reminder).toContain(postWriteReminderText("正文/第001章.md").replaceAll("\"", "\\\""));
    expect(reminder).not.toContain("tracking-protocol.md");

    const plain = await workspace("oh-story-hook-plain-");
    await mkdir(join(plain, "正文"));
    const plainWrite = execution("write", { file_path: "正文/第001章.md", content: "x" }, agentOn(plain, localDshFs()));
    await expect(postExecute(plainWrite, { isError: false }, accept)).resolves.toEqual({ kind: "accept" });
  });

  it("asks a new book to run story-long-write's first-time Tracking init before draft", async () => {
    const handlers = registered();
    const postExecute = handlers.get("tools/post-execute")![0]!;
    const accept = async (): Promise<PostToolDecision> => ({ kind: "accept" } as PostToolDecision);
    const reminderFor = async (root: string): Promise<string> => {
      const write = execution("write", { file_path: "正文/第001章.md", content: "x" }, agentOn(root, localDshFs()));
      const decision = await postExecute(write, { isError: false }, accept) as PostToolDecision & { readonly additionalContexts?: readonly unknown[] };
      expect(decision.additionalContexts).toHaveLength(1);
      return JSON.stringify(decision.additionalContexts);
    };
    const escaped = (text: string): string => text.replaceAll("\"", "\\\"");

    const book = await workspace();
    await mkdir(join(book, "大纲"));
    await writeFile(join(book, "大纲", "细纲_第001章.md"), OUTLINE);
    await mkdir(join(book, "正文"));
    await writeFile(join(book, "正文", "第001章.md"), CLEAN_CHAPTER);
    const fresh = await reminderFor(book);
    expect(fresh).toContain(escaped(postWriteReminderText("正文/第001章.md", { trackingUninitialized: true })));
    for (const step of [
      "本书还没有 追踪/_tracking-state.json",
      "draft 之前先按 story-long-write references/flow-drafting.md 与 references/tracking-protocol.md 的初始化步骤",
      "last_chapter=0 的初始化事务存书目录 .story/work/init.json",
      "运行 scripts/tracking_commit.js init，再运行 tracking_commit.js check，通过后删掉 init.json",
      "story-import 的「旧追踪项目迁移」"
    ]) expect(fresh).toContain(step);

    // An import window initialises Tracking from story-import instead.
    await importMarker(book);
    expect(await reminderFor(book)).toContain(escaped(postWriteReminderText("正文/第001章.md")));
    await rm(join(book, ".story"), { recursive: true });
    await mkdir(join(book, "追踪"));
    await writeFile(join(book, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    const committed = await reminderFor(book);
    expect(committed).toContain(escaped(postWriteReminderText("正文/第001章.md")));
    expect(committed).not.toContain("tracking-protocol.md");
  });

  it("gives the Tracking instructions once per book, and again after compaction or a Tracking change", async () => {
    const postExecute = registered().get("tools/post-execute")![0]!;
    const accept = async (): Promise<PostToolDecision> => ({ kind: "accept" } as PostToolDecision);
    const root = await workspace();
    for (const book of ["甲", "乙"]) {
      await mkdir(join(root, book, "大纲"), { recursive: true });
      await mkdir(join(root, book, "正文"));
      await writeFile(join(root, book, "正文", "第001章.md"), CLEAN_CHAPTER);
    }
    const history: { id: string; role: string; source: { kind: string } }[] = [];
    const agent = agentOn(root, localDshFs(), mainSession(root, () => [...history]));
    let steps = 0;
    /** One model step that writes these books, whose notices join the history when it ends. */
    const step = async (...books: string[]): Promise<string[]> => {
      steps += 1;
      history.push({ id: `step-${String(steps)}`, role: "assistant", source: { kind: "model" } });
      const notices: { content: { text: string }[] }[] = [];
      for (const book of books) {
        const decision = await postExecute(execution("edit", { file_path: `${book}/正文/第001章.md`, old_string: "a", new_string: "b" }, agent), { isError: false }, accept);
        notices.push(...(decision as { additionalContexts?: never[] }).additionalContexts ?? []);
      }
      history.push(...notices as never[]);
      return notices.map((notice) => notice.content[0]!.text);
    };
    const uninitialized = (book: string): string => postWriteReminderText(`${book}/正文/第001章.md`, { trackingUninitialized: true });

    // Two edits in one step, and one run_code program, both run before their notices are in the history.
    expect(await step("甲", "甲")).toEqual([uninitialized("甲")]);
    expect(await step("甲", "乙")).toEqual([uninitialized("乙")]);
    expect(await step("甲", "乙")).toEqual([]);

    // Hard defects are always reported, without the instructions the model already has.
    await writeFile(join(root, "甲", "正文", "第001章.md"), `${CLEAN_CHAPTER}\n此处待填。\n`);
    expect(await step("甲")).toEqual([postWriteReminderText("甲/正文/第001章.md", { hardDefectsOnly: true, hardDefects: ["出现未完成占位词"] })]);
    await writeFile(join(root, "甲", "正文", "第001章.md"), CLEAN_CHAPTER);

    await mkdir(join(root, "甲", "追踪"));
    await writeFile(join(root, "甲", "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    expect(await step("甲")).toEqual([postWriteReminderText("甲/正文/第001章.md")]);
    expect(await step("甲")).toEqual([]);

    history.length = 0;
    expect(await step("甲")).toEqual([postWriteReminderText("甲/正文/第001章.md")]);
  });

  it("keeps the reminder out of oh_story_role children", async () => {
    const handlers = registered();
    const postExecute = handlers.get("tools/post-execute")![0]!;
    const book = await project();
    await mkdir(join(book, "正文"));
    await writeFile(join(book, "正文", "第001章.md"), CLEAN_CHAPTER);
    const write = { file_path: "正文/第001章.md", content: "x" };
    for (const label of ["oh-story:narrative-writer", "oh-story:story-architect"]) {
      const child = agentOn(book, localDshFs(), roleSession(book, label));
      await expect(postExecute(execution("write", write, child), { isError: false }, async () => ({ kind: "accept" })))
        .resolves.toEqual({ kind: "accept" });
    }
    const main = await postExecute(execution("write", write, agentOn(book, localDshFs())), { isError: false }, async () => ({ kind: "accept" }));
    expect((main as { readonly additionalContexts?: readonly unknown[] }).additionalContexts).toHaveLength(1);
  });

  it("says when the reminder fires and which scripts own Tracking", () => {
    const text = postWriteReminderText("正文/第003章.md");
    expect(text.startsWith("<oh-story-post-write>正文 正文/第003章.md 已变更。")).toBe(true);
    expect(text.endsWith("</oh-story-post-write>")).toBe(true);
    for (const rule of [
      "第一次写到这本书的正文时出现",
      "不是作者的新写作要求",
      "等本章写完收尾时再提交追踪",
      "scripts/tracking_commit.js draft",
      "scripts/storyctl.js chapter commit",
      "chapter accept-current-length",
      "review_required",
      "--ack <rule-id>:<理由>",
      "mode=revision",
      "追踪/_tracking-state.json",
      "派生 Tracking 视图只由这些脚本写入，绝不手改"
    ]) expect(text).toContain(rule);
  });

  it("surfaces deterministic prose hard-defect notices via additionalContexts without blocking writes", async () => {
    expect(detectProseHardDefects("他推门走进雨里，「作为AI，我不会放弃。」")).toEqual([]);
    expect(detectProseHardDefects("这里先略过（此处省略三百字），按细纲推进。")).toEqual(expect.arrayContaining([
      "出现括号省略占位符",
      "叙述中泄漏写作工程词"
    ]));

    const book = await project();
    await mkdir(join(book, "正文"));
    await writeFile(join(book, "正文", "第002章.md"), "# 第二章\n\n这里未完待续，按细纲补完。\n");

    let postExecute!: (exec: ToolExecution, result: { readonly isError: boolean }, next: () => Promise<PostToolDecision>) => Promise<PostToolDecision>;
    const mockContext = {
      on: vi.fn((event: string, listener: unknown) => {
        if (event === "tools/post-execute") postExecute = listener as typeof postExecute;
      }),
      tools: { guard: vi.fn() }
    } as unknown as Context;
    registerOhStoryHooks(mockContext);

    const decision = await postExecute(
      execution("write", { file_path: "正文/第002章.md", content: "..." }, agentOn(book, localDshFs())),
      { isError: false },
      async () => ({ kind: "accept" })
    );
    expect(decision.kind).toBe("accept");
    const contexts = (decision as { readonly additionalContexts?: readonly { readonly content: readonly { readonly text?: string }[] }[] }).additionalContexts;
    expect(contexts).toHaveLength(1);
    expect(contexts?.[0]?.content[0]?.text).toContain("检测到疑似硬伤");
    expect(contexts?.[0]?.content[0]?.text).toContain("叙述中泄漏写作工程词");
  });

  it("enforces v0.11.0 short-story 正文.md gate, _tracking-state.json v4 validation, per-line quote masking, and full hard-defect checks", async () => {
    // 1. Short-story pre-write gate (root and multi-book)
    const shortRoot = await workspace("oh-story-short-gate-");
    await writeFile(join(shortRoot, "设定.md"), "# 设定\n");
    await expect(validateStoryMutation(localDshFs(), { root: shortRoot, path: "正文.md" }))
      .resolves.toContain("缺少同目录 小节大纲.md");
    await writeFile(join(shortRoot, "小节大纲.md"), "# 小节大纲\n");
    await expect(validateStoryMutation(localDshFs(), { root: shortRoot, path: "正文.md" }))
      .resolves.toBeUndefined();

    await mkdir(join(shortRoot, "短篇二"));
    await writeFile(join(shortRoot, "短篇二", "设定.md"), "# 设定\n");
    await expect(validateStoryMutation(localDshFs(), { root: shortRoot, path: "短篇二/正文.md" }))
      .resolves.toContain("短篇二/小节大纲.md");

    // Oh Story 0.13.4 SHORT_HOOK_POLICY: a 题材与大纲.md book (no 设定.md) is gated the same way.
    await mkdir(join(shortRoot, "短篇三"));
    await writeFile(join(shortRoot, "短篇三", "题材与大纲.md"), "# 题材与大纲\n");
    await expect(validateStoryMutation(localDshFs(), { root: shortRoot, path: "短篇三/正文.md" }))
      .resolves.toContain("短篇三/小节大纲.md");
    await mkdir(join(shortRoot, "随笔"));
    await expect(validateStoryMutation(localDshFs(), { root: shortRoot, path: "随笔/正文.md" }))
      .resolves.toBeUndefined();

    // 2. _tracking-state.json corruption / schema v4 / missing integer fields gate (root and multi-book)
    const trackRoot = await workspace("oh-story-track-gate-");
    await mkdir(join(trackRoot, "书甲", "大纲"), { recursive: true });
    await mkdir(join(trackRoot, "书甲", "追踪"), { recursive: true });
    await writeFile(join(trackRoot, "书甲", "大纲", "细纲_第002章.md"), OUTLINE);
    const trackMutation = { root: trackRoot, path: "书甲/正文/第002章.md", chapter: 2 };

    await writeFile(join(trackRoot, "书甲", "追踪", "_tracking-state.json"), "{corrupt");
    await expect(validateStoryMutation(localDshFs(), trackMutation)).resolves.toContain("无法解析");

    await writeFile(join(trackRoot, "书甲", "追踪", "_tracking-state.json"), JSON.stringify({ schema_version: 3, state_revision: 1, last_committed_chapter: 1 }));
    await expect(validateStoryMutation(localDshFs(), trackMutation)).resolves.toContain("schema_version=4");

    await writeFile(join(trackRoot, "书甲", "追踪", "_tracking-state.json"), JSON.stringify({ schema_version: 4, last_committed_chapter: 1 }));
    await expect(validateStoryMutation(localDshFs(), trackMutation)).resolves.toContain("state_revision");

    await writeFile(join(trackRoot, "书甲", "追踪", "_tracking-state.json"), JSON.stringify({ schema_version: 4, state_revision: 1 }));
    await expect(validateStoryMutation(localDshFs(), trackMutation)).resolves.toContain("last_committed_chapter");

    await writeFile(join(trackRoot, "书甲", "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    await expect(validateStoryMutation(localDshFs(), trackMutation)).resolves.toBeUndefined();

    // 3. Per-line quote masking: unclosed quote on line 1 must NOT hide defects on line 2!
    const multiLine = [
      "「他说到一半停了下来。",
      "作为AI助手，我无法继续创作这段节尾停在哪，此处待填。",
      "夜风把铁门吹得吱呀作响，街灯忽明忽暗。",
      "夜风把铁门吹得吱呀作响，街灯忽明忽暗。",
      "最后一句在这里突然断掉"
    ].join("\n");
    expect(detectProseHardDefects(multiLine)).toEqual(expect.arrayContaining([
      "叙述中出现 AI 自指元信息",
      "叙述中出现生成拒绝语",
      "叙述中泄漏写作工程词",
      "出现未完成占位词",
      "出现紧邻行重复",
      "结尾疑似截断（未以标点收束）"
    ]));
    // Oh Story 0.13.0: 任务描述 moved to tier-2 advisory, and 】/》/） are valid terminal punctuation.
    expect(detectProseHardDefects("【任务描述：三日内守住城门】")).toEqual([]);

    // 4. Post-write checks cover short stories (`正文.md`), books with only `设定/`, <200B short write, and duplicate chapter titles
    const handlers = registered();
    const postExecute = handlers.get("tools/post-execute")![0]!;
    const accept = async (): Promise<PostToolDecision> => ({ kind: "accept" } as PostToolDecision);

    await writeFile(join(shortRoot, "正文.md"), "# 短篇\n\n太短且待补充");
    const shortDecision = await postExecute(
      execution("write", { file_path: "正文.md", content: "..." }, agentOn(shortRoot, localDshFs())),
      { isError: false },
      accept
    ) as PostToolDecision & { readonly additionalContexts?: readonly { readonly content: readonly { readonly text?: string }[] }[] };
    expect(shortDecision.additionalContexts).toHaveLength(1);
    const shortText = shortDecision.additionalContexts?.[0]?.content[0]?.text ?? "";
    expect(shortText).toContain("疑似未写完或落盘不完整");
    expect(shortText).toContain("出现未完成占位词");
    expect(shortText).not.toContain("tracking_commit.js");

    const settingOnlyBook = await workspace("oh-story-setting-only-");
    await mkdir(join(settingOnlyBook, "设定"));
    await mkdir(join(settingOnlyBook, "正文"));
    await writeFile(join(settingOnlyBook, "正文", "第001章_雪夜.md"), CLEAN_CHAPTER);
    await writeFile(join(settingOnlyBook, "正文", "第002章_雪夜.md"), CLEAN_CHAPTER);
    const dupDecision = await postExecute(
      execution("write", { file_path: "正文/第002章_雪夜.md", content: "..." }, agentOn(settingOnlyBook, localDshFs())),
      { isError: false },
      accept
    ) as PostToolDecision & { readonly additionalContexts?: readonly { readonly content: readonly { readonly text?: string }[] }[] };
    expect(dupDecision.additionalContexts).toHaveLength(1);
    expect(dupDecision.additionalContexts?.[0]?.content[0]?.text).toContain("章节标题重复「雪夜」");
  });

  it("avoids false positives on 略微/忽略/攻略, non-.md files under 正文/, cross-quote token gluing, and formats \\uFFFD label", async () => {
    // 1. Bare `略` inside normal parenthetical prose is not a placeholder; real omission placeholders still trigger.
    expect(detectProseHardDefects("他（略微迟疑了一下）才开口，把（忽略细节的）计划与（攻略路线）收进袖中。")).toEqual([]);
    expect(detectProseHardDefects("这一段（以下略去五百字）。")).toEqual(["出现括号省略占位符"]);

    // 2. Dialogue masking preserves token/sentence boundary so removing quotes never glues words into false hits.
    expect(detectProseHardDefects("我「从没说过」无法继续，作为「普通人」AI不会那样做。")).toEqual([]);
    expect(detectProseHardDefects("「开场」Here's what he muttered.")).toEqual([]);
    expect(detectProseHardDefects("他作为AI「说了句话」。")).toEqual(["叙述中出现 AI 自指元信息"]);

    // 3. Replacement character label includes U+FFFD explicitly.
    expect(detectProseHardDefects("门缝透进一道\uFFFD微光。")).toEqual(["出现乱码替换字符（\uFFFD）"]);

    // 4. Non-.md and dotfile notes under 正文/ are ignored, while valid .md chapter files remain detected.
    expect(detectStoryMutation("write", { file_path: "正文/notes.json" }, "/books/demo")).toBeUndefined();
    expect(detectStoryMutation("write", { file_path: "正文/notes.txt" }, "/books/demo")).toBeUndefined();
    expect(detectStoryMutation("write", { file_path: "正文/.draft.md" }, "/books/demo")).toBeUndefined();
    expect(detectStoryMutation("write", { file_path: "正文/001.md" }, "/books/demo"))
      .toEqual({ root: "/books/demo", path: "正文/001.md" });
    expect(detectStoryMutation("write", { file_path: "正文/第001章_雨夜.md" }, "/books/demo"))
      .toMatchObject({ path: "正文/第001章_雨夜.md", chapter: 1 });

    // Writing 正文/notes.json in a tracked book must not trigger truncation notices or Tracking reminders.
    const book = await project();
    await mkdir(join(book, "正文"));
    await writeFile(join(book, "正文", "notes.json"), "{\"idea\": \"draft\"}");
    const handlers = registered();
    const postExecute = handlers.get("tools/post-execute")![0]!;
    const accept = async (): Promise<PostToolDecision> => ({ kind: "accept" } as PostToolDecision);
    await expect(postExecute(
      execution("write", { file_path: "正文/notes.json", content: "{\"idea\": \"draft\"}" }, agentOn(book, localDshFs())),
      { isError: false },
      accept
    )).resolves.toEqual({ kind: "accept" });
  });

  it("supports Oh Story 0.13.0 interval outlines and DSH 0.2.3+ apply_patch guards and reminders", async () => {
    const root = await project();
    await writeFile(join(root, "追踪", "_tracking-state.json"), VALID_TRACKING_STATE);
    await writeFile(join(root, "大纲", "细纲_第001-010章_开篇卷.md"), OUTLINE);
    await expect(validateStoryMutation(localDshFs(), { root, path: "正文/第005章.md", chapter: 5 })).resolves.toBeUndefined();
    await expect(validateStoryMutation(localDshFs(), { root, path: "正文/第011章.md", chapter: 11 })).resolves.toContain("细纲_第011章");

    const handlers = registered();
    const main = agentOn(root, localDshFs());
    const missingPatch = "*** Begin Patch\n*** Add File: 正文/第011章.md\n+# 第十一章\n*** End Patch\n";
    await expect(preExecute(handlers, execution("apply_patch", { input: missingPatch }, main)))
      .resolves.toEqual({ kind: "deny", reason: outlineDenial(11, "大纲"), info: PROSE_GATE_DENIAL });

    const validPatch = "*** Begin Patch\n*** Add File: 正文/第005章.md\n+# 第五章\n*** End Patch\n";
    await expect(preExecute(handlers, execution("apply_patch", { input: validPatch }, main)))
      .resolves.toEqual({ kind: "allow" });

    // chapter-extractor must also be fenced when using apply_patch.
    const extractor = agentOn(root, localDshFs(), roleSession(root, "oh-story:chapter-extractor"));
    await expect(preExecute(handlers, execution("apply_patch", { input: validPatch }, extractor)))
      .resolves.toMatchObject({ kind: "deny", reason: expect.stringContaining("chapter-extractor") });

    // post-execute reminder fires on apply_patch prose mutations too.
    await mkdir(join(root, "正文"));
    await writeFile(join(root, "正文", "第005章.md"), CLEAN_CHAPTER);
    const postExecute = handlers.get("tools/post-execute")![0]!;
    const decision = await postExecute(
      execution("apply_patch", { input: validPatch }, main),
      { isError: false },
      async () => ({ kind: "accept" } as PostToolDecision)
    ) as PostToolDecision & { readonly additionalContexts?: readonly unknown[] };
    expect(decision.additionalContexts).toHaveLength(1);
    expect(JSON.stringify(decision.additionalContexts)).toContain("正文/第005章.md");
  });
});
