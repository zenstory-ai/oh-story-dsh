import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GameDocumentEditor } from "../src/client/game-documents.js";
import { readableJson, VideoDocuments } from "../src/client/video-documents.js";
import type { VideoProject } from "../src/client/video-workspace-model.js";
import { zhI18n } from "./support/i18n.js";

const project: VideoProject = {
  id: "ep1",
  root: "video-recaps/ep1",
  title: "雨夜来信",
  state: "working",
  stage: "assemble",
  stageLabel: "已建时间线",
  previews: [],
  artifacts: [
    { path: "video-recaps/ep1/work/EDIT_PLAN.md", version: "1", label: "剪辑与旁白方案", kind: "script" },
    { path: "video-recaps/ep1/work/timeline.json", version: "1", label: "成片时间线", kind: "plan" },
    { path: "video-recaps/ep1/work/check.json", version: "1", label: "成片体检", kind: "quality" },
    { path: "video-recaps/ep1/work/REFERENCE_NOTES.md", version: "1", label: "参考笔记", kind: "plan" },
    { path: "video-recaps/ep1/work/reference_metrics.json", version: "1", label: "参考指标", kind: "quality" },
    { path: "video-recaps/ep1/work/out/custom.srt", version: "1", label: "SRT 字幕（custom.srt）", kind: "subtitle" }
  ]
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

describe("VideoDocuments", () => {
  it("keeps a streamed Agent preview read-only and out of draft and saved indicators", () => {
    const path = `${project.root}/work/EDIT_PLAN.md`;
    const html = renderToStaticMarkup(<VideoDocuments
      project={project}
      editor={makeEditor({ selected: path, mode: "source", buffers: {
        [path]: { content: "# 正在", saved: "# 完整的旧稿", version: "1", source: "agent" }
      } })}
      onChat={vi.fn()}
    />);
    expect(html).toContain("# 正在");
    expect(html).toMatch(/<textarea[^>]*readonly/iu);
    expect(html).not.toMatch(/尚未保存|>保存<|已保存/u);
  });

  it("groups v0.8.0 production records under 高级制作记录（JSON）, keeps them collapsed by default, and keeps timeline.json inspectable", () => {
    const editPlanPath = "video-recaps/ep1/work/EDIT_PLAN.md";
    const defaultHtml = renderToStaticMarkup(<VideoDocuments
      project={project}
      editor={makeEditor({
        selected: editPlanPath,
        buffers: {
          [editPlanPath]: {
            content: "# 方案",
            saved: "# 方案",
            version: "1",
            source: "disk"
          }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(defaultHtml).toContain("<summary>高级制作记录（JSON）</summary>");
    expect(defaultHtml).toMatch(/class="oh-game-doc-picker"><div[^>]*><button[^>]*role="combobox"[^>]*aria-label="选择视频创作文稿"/u);
    expect(defaultHtml).not.toContain("<select");
    expect(defaultHtml).not.toContain("<details open=\"\"><summary>高级制作记录（JSON）</summary>");

    const timelinePath = "video-recaps/ep1/work/timeline.json";
    const html = renderToStaticMarkup(<VideoDocuments
      project={project}
      editor={makeEditor({
        selected: timelinePath,
        buffers: {
          [timelinePath]: {
            content: '{"schema_version":3,"video":[]}',
            saved: '{"schema_version":3,"video":[]}',
            version: "1",
            source: "disk"
          }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(html).toContain("<summary>高级制作记录（JSON）</summary>");
    expect(html).toContain("成片时间线");
    expect(html).toContain("成片体检");
    expect(html).toContain("参考笔记");
    expect(html).toContain("参考指标");
    expect(html).toContain("SRT 字幕（custom.srt）");
    expect(html).toContain('open=""');
    expect(html).toContain("schema_version");
  });

  it("offers 保存 only once there is something to save, and does not repeat that nothing changed", () => {
    const narrationPath = "video-recaps/ep1/work/narration.json";
    const narrationJson = JSON.stringify([{ start: 0, end: 5, narration: "第一段解说" }]);
    const narrationProject: VideoProject = {
      ...project,
      artifacts: [
        { path: narrationPath, version: "1", label: "解说稿", kind: "script" },
        ...project.artifacts
      ]
    };
    const cleanEditingHtml = renderToStaticMarkup(<VideoDocuments
      project={narrationProject}
      editor={makeEditor({
        selected: narrationPath,
        mode: "source",
        buffers: {
          [narrationPath]: { content: narrationJson, saved: narrationJson, version: "1", source: "disk" }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(cleanEditingHtml).not.toMatch(/已保存|oh-story-save/u);

    const dirtyEditingHtml = renderToStaticMarkup(<VideoDocuments
      project={narrationProject}
      editor={makeEditor({
        selected: narrationPath,
        mode: "source",
        buffers: {
          [narrationPath]: {
            content: JSON.stringify([{ start: 0, end: 5, narration: "修改后的解说" }]),
            saved: narrationJson,
            version: "1",
            source: "human"
          }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(dirtyEditingHtml).toContain("改稿草稿 · 尚未保存");
    expect(dirtyEditingHtml).toMatch(/class="oh-story-save"[^>]*>保存<\/button>/u);
  });

  it("displays fileReadError with alert role and retry button instead of infinite loading", () => {
    const path = "video-recaps/ep1/work/EDIT_PLAN.md";
    const html = renderToStaticMarkup(<VideoDocuments
      project={project}
      editor={makeEditor({ selected: path })}
      fileReadError="读取超时（504）"
      onRetryRead={vi.fn()}
      onChat={vi.fn()}
    />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("读取超时（504）");
    expect(html).toContain(">重新读取</button>");
    expect(html).not.toContain("正在打开…");
  });

  it("asks which version to keep in the words GameDocuments uses, without a path", () => {
    const path = "video-recaps/ep1/work/EDIT_PLAN.md";
    const html = renderToStaticMarkup(<VideoDocuments
      project={project}
      editor={makeEditor({
        selected: path,
        buffers: {
          [path]: {
            content: "# 本地草稿",
            saved: "# 旧稿",
            version: "1",
            source: "human",
            conflict: { theirs: "# 磁盘新版", theirsVersion: "2" }
          }
        }
      })}
      onChat={vi.fn()}
    />);
    const notice = /<div class="oh-notice">.*?<\/div><\/div>/u.exec(html)?.[0] ?? "";
    expect(notice).toMatch(/刚被改过，可能是 AI 写的。用哪一版？.*用新版本.*留我的版本.*对比两版/u);
    expect(notice).not.toMatch(/磁盘|video-recaps/u);

    const missingHtml = renderToStaticMarkup(<VideoDocuments
      project={project}
      editor={makeEditor({
        selected: path,
        buffers: {
          [path]: { content: "# 删除前草稿", saved: "# 旧稿", version: "1", source: "human", missing: true }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(missingHtml).toContain("复制草稿");
    expect(missingHtml).toContain("放弃本地草稿");
  });

  it("forwards resolveImageSrc to MarkdownPreview for markdown artifacts", () => {
    const path = "video-recaps/ep1/work/EDIT_PLAN.md";
    const html = renderToStaticMarkup(<VideoDocuments
      project={project}
      editor={makeEditor({
        selected: path,
        buffers: {
          [path]: {
            content: "# 分镜\n\n![封面](frames/cover.png)",
            saved: "# 分镜\n\n![封面](frames/cover.png)",
            version: "1",
            source: "disk"
          }
        }
      })}
      resolveImageSrc={(src) => `api/oh-story/media?path=${encodeURIComponent(src)}`}
      onChat={vi.fn()}
    />);
    expect(html).toContain('src="api/oh-story/media?path=frames%2Fcover.png"');
  });

  it("does not leak an unrelated fileReadError when editor.selected points to another project file", () => {
    const html = renderToStaticMarkup(<VideoDocuments
      project={project}
      editor={makeEditor({ selected: "video-recaps/other-project/work/BRIEF.md" })}
      fileReadError="读取其他项目失败"
      onRetryRead={vi.fn()}
      onChat={vi.fn()}
    />);
    expect(html).toContain("正在打开…");
    expect(html).toContain("oh-loading-state");
    expect(html).not.toContain("读取其他项目失败");
  });

  it("keeps all missing dirty drafts reachable after switching files and shows saved pill and dirty save metadata", () => {
    const activePath = "video-recaps/ep1/work/EDIT_PLAN.md";
    const missingA = "video-recaps/ep1/work/BRIEF.md";
    const missingB = "video-recaps/ep1/work/custom.md";
    const html = renderToStaticMarkup(<VideoDocuments
      project={project}
      editor={makeEditor({
        selected: activePath,
        buffers: {
          [activePath]: { content: "# 修改中", saved: "# 原稿", version: "1", source: "human" },
          [missingA]: { content: "# 删除草稿A", saved: "# 旧", version: "1", source: "human", missing: true },
          [missingB]: { content: "# 删除草稿B", saved: "# 旧", version: "1", source: "human", missing: true }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(html).toContain("需求与画幅（已删除草稿）");
    expect(html).toContain("work/custom.md（已删除草稿）");
    expect(html).toMatch(/class="oh-story-save"[^>]*>保存<\/button>/u);

    const savedHtml = renderToStaticMarkup(<VideoDocuments
      project={project}
      editor={makeEditor({
        selected: activePath,
        buffers: { [activePath]: { content: "# 稳稿", saved: "# 稳稿", version: "1", source: "disk" } }
      })}
      justSaved
      onChat={vi.fn()}
    />);
    expect(savedHtml).toMatch(/<svg[^>]*>.*<\/svg>已保存<\/span>/u);
  });

  it("merges emotional_start/end into 情绪弧线, separates compact vs full-span cards, and drops redundant footnotes/source folds", () => {
    const planPath = "video-recaps/ep1/work/recap_story_plan.json";
    const planJson = JSON.stringify({
      viewer_promise: "两秒看懂一次选择为什么改变结局",
      pov: "跟随做出选择的人",
      dramatic_question: "他会为这个决定付出什么？",
      emotional_start: "犹豫",
      emotional_end: "确认",
      ending_aftertaste: "选择留下回响"
    });
    expect(readableJson(zhI18n, planJson)).toEqual([
      { label: "观众会看到什么", text: "两秒看懂一次选择为什么改变结局", compact: true },
      { label: "从谁的视角讲", text: "跟随做出选择的人", compact: true },
      { label: "让人想看下去的疑问", text: "他会为这个决定付出什么？", compact: true },
      { label: "情绪弧线", text: "犹豫 → 确认", compact: true },
      { label: "留下的余味", text: "选择留下回响", compact: true }
    ]);

    expect(readableJson(zhI18n, JSON.stringify({ emotional_start: "紧张" }))).toEqual([
      { label: "开场情绪", text: "紧张", compact: true }
    ]);
    expect(readableJson(zhI18n, JSON.stringify({ emotional_end: "释然" }))).toEqual([
      { label: "结尾情绪", text: "释然", compact: true }
    ]);

    const longSpine = "主人公在雨夜收到一封未署名的旧信，顺着信中线索回溯十年前的抉择，最终在天亮前完成了与过去的和解。";
    expect(readableJson(zhI18n, JSON.stringify({ narrative_spine: longSpine }))).toEqual([
      { label: "叙事主线", text: longSpine, compact: false }
    ]);

    const planProject: VideoProject = {
      ...project,
      artifacts: [
        { path: planPath, version: "1", label: "故事与表达", kind: "plan" },
        ...project.artifacts
      ]
    };
    const html = renderToStaticMarkup(<VideoDocuments
      project={planProject}
      editor={makeEditor({
        selected: planPath,
        buffers: {
          [planPath]: { content: planJson, saved: planJson, version: "1", source: "disk" }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(html).toContain('class="oh-video-readable-plan"');
    expect(html).toContain("<h3>情绪弧线</h3><p>犹豫 → 确认</p>");
    expect(html).not.toContain("开场情绪");
    expect(html).not.toContain("结尾情绪");
    expect(html).not.toContain('data-span="full"');
    expect(html).not.toContain("文稿来源与原文");
    expect(html).not.toContain("oh-game-document-source");
    expect(html).not.toContain("文稿修改后需要继续制作");

    const sourceDirtyHtml = renderToStaticMarkup(<VideoDocuments
      project={planProject}
      editor={makeEditor({
        selected: planPath,
        mode: "source",
        buffers: {
          [planPath]: { content: `${planJson}\n`, saved: planJson, version: "1", source: "human" }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(sourceDirtyHtml).not.toContain("oh-video-document-note");
    expect(sourceDirtyHtml).not.toContain("文稿修改后需要继续制作");
    expect(sourceDirtyHtml).not.toContain("oh-game-document-source");

    const longHtml = renderToStaticMarkup(<VideoDocuments
      project={planProject}
      editor={makeEditor({
        selected: planPath,
        buffers: {
          [planPath]: { content: JSON.stringify({ narrative_spine: longSpine }), saved: "{}", version: "1", source: "disk" }
        }
      })}
      onChat={vi.fn()}
    />);
    expect(longHtml).toContain('data-span="full"');
  });
});
