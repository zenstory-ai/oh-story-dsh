import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GameDocuments, isGameNote, type GameDocumentEditor } from "../src/client/game-documents.js";
import type { GameProject } from "../src/client/game-workspace-types.js";

const project: GameProject = {
  id: "snow-ferry",
  root: "game-adaptations/snow-ferry",
  title: "雪夜渡",
  previewReady: false,
  previewVersion: "0"
};

function makeEditor(overrides: Partial<GameDocumentEditor> = {}): GameDocumentEditor {
  return {
    selected: undefined,
    buffers: {},
    mode: "preview",
    textareaRef: createRef<HTMLTextAreaElement>(),
    errors: {},
    onSelect: vi.fn(),
    onEdit: vi.fn(),
    onSave: vi.fn(),
    onMode: vi.fn(),
    onConflict: vi.fn(),
    onUndoConflict: vi.fn(),
    onDiscuss: vi.fn(),
    onDiscard: vi.fn(),
    onRememberPosition: vi.fn(),
    onRetry: vi.fn(),
    ...overrides
  };
}

describe("GameDocuments", () => {
  it("keeps a streamed Agent preview read-only and out of draft and saved indicators", () => {
    const path = `${project.root}/_progress.md`;
    const html = renderToStaticMarkup(<GameDocuments
      project={project}
      files={[{ path, bytes: 120, version: "1", kind: "text" }]}
      editor={makeEditor({ selected: path, mode: "source", buffers: {
        [path]: { content: "# 正在", saved: "# 完整的旧稿", version: "1", source: "agent" }
      } })}
      onChat={vi.fn()}
    />);
    expect(html).toContain("# 正在");
    expect(html).toMatch(/<textarea[^>]*readonly/iu);
    expect(html).not.toMatch(/尚未保存|>保存<|已保存/u);
  });

  it("shows fileReadError with alert role and retry button instead of infinite loading", () => {
    const path = `${project.root}/_progress.md`;
    const html = renderToStaticMarkup(<GameDocuments
      project={project}
      files={[{ path, bytes: 120, version: "1", kind: "text" }]}
      editor={makeEditor({ selected: path })}
      fileReadError="文件超出读取大小限制（413）"
      onRetryRead={vi.fn()}
      onChat={vi.fn()}
    />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("文件超出读取大小限制（413）");
    expect(html).toContain(">重新读取</button>");
    expect(html).not.toContain("正在打开…");
  });

  it("falls back to non-core project files when core creative documents do not exist yet", () => {
    const path = `${project.root}/qa/verification.json`;
    const html = renderToStaticMarkup(<GameDocuments
      project={project}
      files={[{ path, bytes: 80, version: "1", kind: "text" }]}
      editor={makeEditor()}
      onChat={vi.fn()}
    />);
    expect(html).toContain("verification.json");
    expect(html).toContain('aria-current="page"');
  });

  it("keeps readable notes apart from the game's own files", () => {
    for (const path of ["PLAYTEST_NOTES.md", "source/西游记.txt", "qa/playtest-report.MD"]) expect(isGameNote(path)).toBe(true);
    for (const path of ["build/app/RUN.md", "build/app/js/main.js", "qa/verification.json", ".omc/notepad.md", "build/app/.gitignore"]) expect(isGameNote(path)).toBe(false);

    const file = (relative: string) => ({ path: `${project.root}/${relative}`, bytes: 10, version: "1", kind: "text" as const });
    const html = renderToStaticMarkup(<GameDocuments
      project={project}
      files={[file("build/app/js/main.js"), file("PLAYTEST_NOTES.md")]}
      editor={makeEditor()}
      onChat={vi.fn()}
    />);
    const [notes, engineering] = html.split("<details").slice(1);
    expect(notes).toContain("<summary>更多项目文件</summary>");
    expect(notes).toContain('title="game-adaptations/snow-ferry/PLAYTEST_NOTES.md" aria-current="page"');
    expect(notes).not.toContain("main.js");
    expect(engineering).toContain("<summary>游戏工程文件</summary>");
    expect(engineering).toMatch(/<button[^>]*title="game-adaptations\/snow-ferry\/build\/app\/js\/main\.js"[^>]*><span>build\/app\/js\/main\.js<\/span>/u);
    expect(engineering).not.toContain("aria-label=\"game-adaptations");
    expect(html).not.toContain("<select");
    expect(html).toContain('role="combobox"');
    expect(html).toContain('<button type="button">讨论</button>');
  });

  it("asks which version to keep by the document's title, without a path", () => {
    const path = `${project.root}/PRODUCT_BRIEF.md`;
    const html = renderToStaticMarkup(<GameDocuments
      project={project}
      files={[{ path, bytes: 40, version: "2", kind: "text" }]}
      editor={makeEditor({
        selected: path,
        buffers: {
          [path]: {
            content: "# 本地草稿",
            saved: "# 旧版本",
            version: "1",
            source: "human",
            conflict: { theirs: "# 磁盘版本", theirsVersion: "2" }
          }
        }
      })}
      onChat={vi.fn()}
    />);
    const notice = /<div class="oh-notice">.*?<\/div><\/div>/u.exec(html)?.[0] ?? "";
    expect(notice).toMatch(/^[^「]*「我们想做的游戏」刚被改过，可能是 AI 写的。用哪一版？.*用新版本.*留我的版本.*对比两版/u);
    expect(notice).not.toMatch(/磁盘|game-adaptations/u);
    // Where the page scrolls under it.
    expect(html).toContain(`<div class="oh-game-document-notices">${notice}`);
  });

  it("keeps all missing dirty drafts reachable in nav and select, shows saved pill, dirty save button and loading state", () => {
    const activePath = `${project.root}/PRODUCT_BRIEF.md`;
    const missingA = `${project.root}/design/GAME_DESIGN.md`;
    const missingB = `${project.root}/notes.md`;
    const html = renderToStaticMarkup(<GameDocuments
      project={project}
      files={[{ path: activePath, bytes: 20, version: "1", kind: "text" }]}
      editor={makeEditor({
        selected: activePath,
        buffers: {
          [activePath]: { content: "# 改稿", saved: "# 原稿", version: "1", source: "human" },
          [missingA]: { content: "# 删前草稿", saved: "# 旧", version: "1", source: "human", missing: true },
          [missingB]: { content: "随笔草稿", saved: "", version: "1", source: "human", missing: true }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(html).toContain("选择与玩法（已删除草稿）");
    expect(html).toContain("notes.md（已删除草稿）");
    expect(html).toMatch(/class="oh-story-save"[^>]*>保存<\/button>/u);

    const savedHtml = renderToStaticMarkup(<GameDocuments
      project={project}
      files={[{ path: activePath, bytes: 20, version: "1", kind: "text" }]}
      editor={makeEditor({
        selected: activePath,
        buffers: { [activePath]: { content: "# 稳稿", saved: "# 稳稿", version: "1", source: "disk" } }
      })}
      justSaved
      onChat={vi.fn()}
    />);
    expect(savedHtml).toMatch(/<svg[^>]*>.*<\/svg>已保存<\/span>/u);

    const missingHtml = renderToStaticMarkup(<GameDocuments
      project={project}
      files={[{ path: activePath, bytes: 20, version: "1", kind: "text" }]}
      editor={makeEditor({
        selected: missingA,
        buffers: {
          [missingA]: { content: "# 删前草稿", saved: "# 旧", version: "1", source: "human", missing: true }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(missingHtml).toContain("复制草稿");
    expect(missingHtml).toContain("放弃本地草稿");

    const loadingHtml = renderToStaticMarkup(<GameDocuments
      project={project}
      files={[{ path: activePath, bytes: 20, version: "1", kind: "text" }]}
      editor={makeEditor({ selected: activePath })}
      onChat={vi.fn()}
    />);
    expect(loadingHtml).toContain("oh-loading-state");
    expect(savedHtml).not.toContain("oh-game-document-source");
    expect(savedHtml).not.toContain("文稿来源");
    expect(savedHtml).toContain(`title="${activePath}"`);
  });
});
