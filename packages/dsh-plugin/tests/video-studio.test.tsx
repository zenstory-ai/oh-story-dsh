import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { summarizeVideoProject } from "../src/video-project.js";
import { projectVideoNarrative } from "../src/video-narrative.js";
import type { GameDocumentEditor } from "../src/client/game-documents.js";
import { message } from "../src/client/i18n.js";
import {
  openDialogSafely,
  resolveVideoDetailsArtifact,
  resolveVideoDetailsError,
  VideoDetails
} from "../src/client/video-details.js";
import {
  acknowledgePreviewVersion,
  applyLoadedSeek,
  discoverNewerPreview,
  hasNarrativeVersionChanged,
  mapPreviewSwitchTime,
  observeStudioNarrow,
  previewAssetVersionKey,
  qcMarkerPositions,
  resolveReviewHintSeek,
  resolveVideoTab,
  VideoQcMarkerRail,
  VideoQualityCheckPanel,
  VideoStudio,
  VideoTimelineRail,
  videoTimelineRailModel,
  type VideoPreviewAsset,
  type VideoProject,
  type VideoQualityCheckSummary
} from "../src/client/video-studio.js";
import { zhI18n } from "./support/i18n.js";

const editor: GameDocumentEditor = {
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
  onRetry: vi.fn()
};

const asset = (
  role: VideoPreviewAsset["role"],
  path: string,
  extra: Partial<VideoPreviewAsset> = {}
): VideoPreviewAsset => ({
  role,
  label: role === "source" ? "原片" : role === "final" ? "最终成片" : "粗剪预览",
  path,
  version: "v1",
  bytes: 1024,
  mimeType: "video/mp4",
  ...extra
});

const sampleQualityCheck: VideoQualityCheckSummary = {
  ok: true,
  status: "warn",
  summary: "体检通过，2 处要看一下",
  path: "video-recaps/recap/work/check.json",
  version: "v1",
  checks: [
    { key: "container_valid", label: "容器格式", status: "pass", detail: "mp4" },
    { key: "audio_health", label: "音频响度与边缘", status: "warn", detail: "1 处切点人声截断" },
    { key: "visual_health", label: "画面黑屏与定格", status: "warn", detail: "1 处黑屏" }
  ],
  reviewHints: [
    {
      check: "visual_health",
      code: "black_span",
      label: "黑屏片段",
      message: "12.5s–14s 检测到黑屏（1.5s）",
      severity: "warn",
      timestamp: 12.5,
      endTimestamp: 14
    },
    {
      check: "audio_health",
      code: "edge_speech_truncation",
      label: "切点人声截断",
      message: "v2 出点疑似切到人声",
      severity: "warn",
      timestamp: 28
    }
  ]
};

beforeAll(() => {
  vi.stubGlobal("location", { origin: "http://localhost" });
});

describe("VideoStudio preview version discovery (version-aware + no final -> preview downgrade)", () => {
  it("acknowledges lower-tier edited/preview versions when loading final so banner never downgrades", () => {
    const source = asset("source", "video-recaps/a/sources/in.mp4");
    const preview = asset("edited", "video-recaps/a/work/out/preview.mp4", { editedKind: "preview" });
    const final = asset("final", "video-recaps/a/work/out/final.mp4");

    // Started with only source acknowledged
    const ack = new Map<VideoPreviewAsset["role"], string>([["source", previewAssetVersionKey(source)]]);
    // Both preview.mp4 and final.mp4 arrive together -> discovers final (highest tier)
    expect(discoverNewerPreview([source, preview, final], "source", ack)).toEqual(final);

    // User clicks "载入新版本" -> loads final and acknowledges lower tiers too
    acknowledgePreviewVersion(ack, [source, preview, final], final);
    expect(ack.get("edited")).toBe(previewAssetVersionKey(preview));
    expect(discoverNewerPreview([source, preview, final], "final", ack)).toBeUndefined();
  });

  it("never offers edited/preview when user is already playing final even if edited is regenerated", () => {
    const source = asset("source", "video-recaps/a/sources/in.mp4");
    const previewV2 = asset("edited", "video-recaps/a/work/out/preview.mp4", { editedKind: "preview", version: "v2" });
    const final = asset("final", "video-recaps/a/work/out/final.mp4");
    const ack = new Map<VideoPreviewAsset["role"], string>([
      ["source", previewAssetVersionKey(source)],
      ["final", previewAssetVersionKey(final)]
    ]);
    expect(discoverNewerPreview([source, previewV2, final], "final", ack)).toBeUndefined();
  });

  it("discovers regenerated final.mp4 (v2) when user is viewing source or edited", () => {
    const source = asset("source", "video-recaps/a/sources/in.mp4");
    const preview = asset("edited", "video-recaps/a/work/out/preview.mp4", { editedKind: "preview" });
    const finalV1 = asset("final", "video-recaps/a/work/out/final.mp4", { version: "v1" });
    const finalV2 = asset("final", "video-recaps/a/work/out/final.mp4", { version: "v2" });
    const ack = new Map<VideoPreviewAsset["role"], string>([
      ["source", previewAssetVersionKey(source)],
      ["edited", previewAssetVersionKey(preview)],
      ["final", previewAssetVersionKey(finalV1)]
    ]);
    expect(discoverNewerPreview([source, preview, finalV1], "source", ack)).toBeUndefined();
    expect(discoverNewerPreview([source, preview, finalV2], "source", ack)).toEqual(finalV2);
    expect(discoverNewerPreview([source, preview, finalV2], "edited", ack)).toEqual(finalV2);
  });

  it("still discovers final when user is viewing preview", () => {
    const preview = asset("edited", "video-recaps/a/work/out/preview.mp4", { editedKind: "preview" });
    const final = asset("final", "video-recaps/a/work/out/final.mp4");
    const ack = new Map<VideoPreviewAsset["role"], string>([
      ["edited", previewAssetVersionKey(preview)]
    ]);
    expect(discoverNewerPreview([preview, final], "edited", ack)).toEqual(final);
  });
});

describe("VideoStudio mismatch notice survival, review hint clamping & mediaRole routing", () => {
  it("preserves mismatch notice when preserveNotice is true during programmatic metadata seek", () => {
    const videoEl = { currentTime: 0, duration: 60, readyState: 1 };
    const result = applyLoadedSeek(videoEl, { role: "source", time: 15, preserveNotice: true });
    expect(result).toEqual({ status: "applied", clearNotice: false, range: undefined });
    expect(videoEl.currentTime).toBe(15);
  });

  it("clears notice on a normal aligned seek and reports out-of-range times unless clampToDuration is set", () => {
    const videoEl = { currentTime: 0, duration: 30, readyState: 1 };
    expect(applyLoadedSeek(videoEl, { role: "final", time: 10 })).toEqual({
      status: "applied",
      clearNotice: true,
      range: undefined
    });
    expect(videoEl.currentTime).toBe(10);

    const oob = applyLoadedSeek(videoEl, { role: "final", time: 45 });
    expect(oob.status).toBe("out-of-range");
    expect(zhI18n.text(oob.notice!)).toContain("超出当前视频范围");

    // Tail review hint (e.g. subtitle_past_video_end at duration or edge === "out") clamps cleanly inside duration.
    const clamped = applyLoadedSeek(videoEl, {
      role: "final",
      time: 30,
      range: { start: 30, end: 31.5 },
      clampToDuration: true
    });
    expect(clamped).toEqual({
      status: "applied",
      clearNotice: true,
      range: { start: 29.75, end: 30 }
    });
    expect(videoEl.currentTime).toBe(29.75);

    const deferred = applyLoadedSeek({ currentTime: 0, duration: 30, readyState: 0 }, { role: "final", time: 5 });
    expect(deferred.status).toBe("deferred");
  });

  it("respects qualityCheck.mediaRole and never seeks raw source with output-clock review hints", () => {
    const source = asset("source", "video-recaps/a/sources/in.mp4");
    const preview = asset("edited", "video-recaps/a/work/out/preview.mp4", { editedKind: "preview" });
    const final = asset("final", "video-recaps/a/work/out/final.mp4");
    const tailHint = {
      check: "subtitle_and_timing",
      code: "subtitle_past_video_end",
      label: "字幕超出片尾",
      message: "字幕超出片尾",
      severity: "warn" as const,
      timestamp: 30,
      endTimestamp: 31.2
    };

    const forFinal = resolveReviewHintSeek(
      { previews: [source, preview, final], qualityCheck: { ...sampleQualityCheck, mediaRole: "final" } },
      "edited",
      tailHint
    );
    expect(forFinal).toEqual({
      request: { role: "final", time: 30, range: { start: 30, end: 31.2 }, clampToDuration: true }
    });

    const forEdited = resolveReviewHintSeek(
      { previews: [source, preview, final], qualityCheck: { ...sampleQualityCheck, mediaRole: "edited" } },
      "final",
      tailHint
    );
    expect(forEdited).toEqual({
      request: { role: "edited", time: 30, range: { start: 30, end: 31.2 }, clampToDuration: true }
    });

    const missingOutput = resolveReviewHintSeek(
      { previews: [preview, final], qualityCheck: { ...sampleQualityCheck, media: "outputs/old.mp4" } },
      "edited",
      tailHint
    );
    expect(missingOutput).toHaveProperty("notice");

    const root = "video-recaps/a";
    const output = asset("final", `${root}/outputs/final.mp4`);
    const projectFor = (media: string) => summarizeVideoProject(root, [
      { ...output, kind: "media" },
      { path: `${root}/work/check.json`, bytes: 15, version: "qc", kind: "text" }
    ], {
      workspaceRoot: "/project",
      qualityChecks: [{ path: `${root}/work/check.json`, value: { media, checks: { visual: { status: "warn" } } } }]
    });
    expect(resolveReviewHintSeek(projectFor("work/out/final.mp4"), "final", tailHint)).toHaveProperty("notice");
    expect(resolveReviewHintSeek(projectFor(`/unrelated/${output.path}`), "final", tailHint)).toHaveProperty("notice");
    for (const media of ["outputs/final.mp4", `/project/${output.path}`, "final.mp4"]) {
      expect(resolveReviewHintSeek(projectFor(media), "final", tailHint)).toHaveProperty("request.role", "final");
    }

    const collision = summarizeVideoProject(root, [
      { ...output, path: `${root}/out/final.mp4`, kind: "media" },
      { ...output, path: `${root}/work/out/final.mp4`, kind: "media" },
      { path: `${root}/work/check.json`, bytes: 15, version: "qc", kind: "text" }
    ], { qualityChecks: [{ path: `${root}/work/check.json`, value: { media: "out/final.mp4", checks: { visual: { status: "warn" } } } }] });
    expect(collision.qualityCheck?.media).toBe(`${root}/work/out/final.mp4`);
    // The checked film is the one shown, not its namesake, so its times can be jumped to.
    expect(collision.previews.map((item) => item.path)).toEqual([`${root}/work/out/final.mp4`]);
    expect(resolveReviewHintSeek(collision, "final", tailHint)).toHaveProperty("request.role", "final");

    const adjacent = summarizeVideoProject(root, [
      { ...output, kind: "media" },
      { ...output, path: `${root}/work/final.mp4`, kind: "media" },
      { path: `${root}/outputs/check.json`, bytes: 15, version: "qc", kind: "text" }
    ], { qualityChecks: [{ path: `${root}/outputs/check.json`, value: { media: "final.mp4", checks: { visual: { status: "warn" } } } }] });
    expect(adjacent.qualityCheck?.media).toBe(output.path);
    expect(resolveReviewHintSeek(adjacent, "final", tailHint)).toHaveProperty("request.role", "final");

    const anchored = summarizeVideoProject(root, [
      { ...output, path: `${root}/out/final.mp4`, kind: "media" },
      { path: `${root}/work/check.json`, bytes: 15, version: "qc", kind: "text" }
    ], { qualityChecks: [{ path: `${root}/work/check.json`, value: { media: "./out/final.mp4", checks: { visual: { status: "warn" } } } }] });
    expect(resolveReviewHintSeek(anchored, "final", tailHint)).toHaveProperty("notice");

    const sourceOnly = resolveReviewHintSeek(
      { previews: [source], qualityCheck: { ...sampleQualityCheck, mediaRole: "final" } },
      "source",
      tailHint
    );
    expect(sourceOnly).toEqual({ notice: message("video.notice.noOutput") });
  });
});

describe("VideoStudio timeline.json v3 clips switchPreview mapping", () => {
  it("maps output<->source across pauses, non-narration cuts, and multi-clip spans using narrative.clips", () => {
    const sourceA = asset("source", "video-recaps/a/sources/a.mp4");
    const final = asset("final", "video-recaps/a/work/out/final.mp4");
    const narrative = projectVideoNarrative({
      timeline: {
        schema_version: 3,
        sources: { s1: "sources/a.mp4", s2: "sources/b.mp4" },
        video: [
          { id: "v1", source: "s1", in: 10, out: 20 },
          { id: "v2", source: "s1", in: 50, out: 60 },
          { id: "v3", source: "s2", in: 5, out: 15 }
        ],
        audio: {
          narration: [
            { id: "n1", at: 0, duration: 3, text: "开场" },
            { id: "n2", at: 8, duration: 5, text: "跨两段镜头" }
          ]
        }
      },
      resolveSourcePath: (raw) => `video-recaps/a/${raw}`
    });
    const proj = { root: "video-recaps/a", previews: [sourceA, final], narrative };
    const files = [{ ...sourceA, kind: "media" as const }];

    // Pause between narrations (t=5s in output -> 15s in sourceA via clip v1)
    expect(mapPreviewSwitchTime({
      project: proj, files, narrative, fromRole: "final", toRole: "source", currentTime: 5
    })).toEqual({ time: 15, mapped: true });

    // Inside multi-clip narration on second clip (t=11s in output -> 51s in sourceA via clip v2)
    expect(mapPreviewSwitchTime({
      project: proj, files, narrative, fromRole: "final", toRole: "source", currentTime: 11
    })).toEqual({ time: 51, mapped: true });

    // Source -> output via clip v2 (55s in sourceA -> 15s in output)
    expect(mapPreviewSwitchTime({
      project: proj, files, narrative, fromRole: "source", toRole: "final", currentTime: 55
    })).toEqual({ time: 15, mapped: true });

    // Foreign source clip v3 (sources/b.mp4 != sources/a.mp4) must NOT map to sourceA
    expect(mapPreviewSwitchTime({
      project: proj, files, narrative, fromRole: "final", toRole: "source", currentTime: 22, fallbackTime: 4
    })).toEqual({ time: 4, mapped: false });
  });
});

describe("VideoStudio ResizeObserver narrow measurement", () => {
  it("tracks container width transitions via ResizeObserver and disconnects on cleanup", () => {
    let observedCallback: (() => void) | undefined;
    const disconnect = vi.fn();
    const observe = vi.fn();
    class MockResizeObserver {
      constructor(callback: () => void) {
        observedCallback = callback;
      }
      observe = observe;
      disconnect = disconnect;
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    try {
      const box = { clientWidth: 1024 };
      const values: boolean[] = [];
      const cleanup = observeStudioNarrow(box, (narrow) => { values.push(narrow); });
      expect(values).toEqual([false]);
      expect(observe).toHaveBeenCalledTimes(1);

      box.clientWidth = 640;
      observedCallback?.();
      expect(values).toEqual([false, true]);

      box.clientWidth = 900;
      observedCallback?.();
      expect(values).toEqual([false, true, false]);

      cleanup();
      expect(disconnect).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      vi.stubGlobal("location", { origin: "http://localhost" });
    }
  });
});

describe("VideoStudio v0.8.0 surface, qualityCheck, labels & optional controls", () => {
  const v08Project: VideoProject = {
    id: "recap-v08",
    root: "video-recaps/recap-v08",
    title: "雪夜来信",
    state: "ready",
    stage: "complete",
    stageLabel: "成片已就绪",
    editedKind: "preview",
    previews: [
      asset("source", "video-recaps/recap-v08/sources/raw.mp4"),
      asset("edited", "video-recaps/recap-v08/work/out/preview.mp4", { editedKind: "preview" }),
      asset("final", "video-recaps/recap-v08/work/out/final.mp4")
    ],
    artifacts: [
      { path: "video-recaps/recap-v08/work/EDIT_PLAN.md", version: "v1", label: "剪辑与旁白方案", kind: "script" },
      { path: "video-recaps/recap-v08/work/out/recap.srt", version: "v1", label: "SRT 字幕（recap.srt）", kind: "subtitle" }
    ],
    qualityCheck: sampleQualityCheck
  };

  it("renders stageLabel, 粗剪预览 tab label, qualityCheck pill, optional refresh and create project option", () => {
    const html = renderToStaticMarkup(<VideoStudio
      sessionId="s1"
      projects={[v08Project]}
      files={[]}
      running={false}
      projectId={v08Project.id}
      tab="preview"
      hidden={false}
      paneId="pane"
      onProject={vi.fn()}
      onTab={vi.fn()}
      onWorkbench={vi.fn()}
      onCollapse={vi.fn()}
      chatOpen={false}
      onChatOpen={vi.fn()}
      onContinueInChat={vi.fn()}
      editor={editor}
      canvasByProject={{}}
      onCanvasChange={vi.fn()}
      onRefresh={vi.fn()}
      onCreateProject={vi.fn()}
    />);
    expect(html).toContain("成片已就绪");
    expect(html).toContain(">粗剪预览</button>");
    expect(html).toContain(">成片</button>");
    expect(html).toContain("看一下 · 2");
    expect(html).toContain("体检通过，2 处要看一下");
    expect(html).toContain('aria-label="刷新视频项目"');
    expect(html).toMatch(/role="combobox"[^>]*aria-label="视频项目"[^>]*aria-haspopup="listbox"[^>]*aria-expanded="false"[^>]*data-value="recap-v08"/u);
    expect(html).toContain('class="oh-select-label">雪夜来信</span>');
    expect(html).toContain('aria-expanded="false"');
  });

  it("renders failing checks ABOVE reviewHints simultaneously instead of hiding hard failures", () => {
    const failedQc: VideoQualityCheckSummary = {
      ...sampleQualityCheck,
      ok: false,
      status: "fail",
      summary: "体检未通过（1 项失败）",
      checks: [
        { key: "container_valid", label: "容器格式", status: "pass", detail: "mp4" },
        { key: "av_sync", label: "音画同步", status: "fail", detail: "音视频时长差 1.2s" },
        { key: "visual_health", label: "画面黑屏与定格", status: "warn", detail: "1 处黑屏" }
      ]
    };
    const html = renderToStaticMarkup(<VideoQualityCheckPanel
      qualityCheck={failedQc}
      initialOpen
      onSeekHint={vi.fn()}
      onDiscussHint={vi.fn()}
    />);
    expect(html).toContain('aria-expanded="true"');
    const checkPos = html.indexOf("音画同步");
    const hintPos = html.indexOf("黑屏片段");
    expect(checkPos).toBeGreaterThan(-1);
    expect(hintPos).toBeGreaterThan(checkPos);
    expect(html).toContain("音视频时长差 1.2s");
    expect(html).toContain("12.5s–14s 检测到黑屏（1.5s）");
    expect(html).toContain("跳到 00:12–00:14");
    expect(html).toContain("跳到 00:28");
    expect(html).toContain(">讨论</button>");
  });

  it("enters creation empty state when projectId is empty string while keeping existing projects selectable", () => {
    const html = renderToStaticMarkup(<VideoStudio
      sessionId="s1"
      projects={[v08Project]}
      files={[]}
      running={false}
      projectId=""
      tab="preview"
      hidden={false}
      paneId="pane"
      onProject={vi.fn()}
      onTab={vi.fn()}
      onWorkbench={vi.fn()}
      onCollapse={vi.fn()}
      chatOpen={false}
      onChatOpen={vi.fn()}
      onContinueInChat={vi.fn()}
      editor={editor}
      canvasByProject={{}}
      onCanvasChange={vi.fn()}
      onCreateProject={vi.fn()}
    />);
    expect(html).toContain("把这段故事，讲给更多人听");
    expect(html).toContain("新建视频项目");
    expect(html).toMatch(/role="combobox"[^>]*aria-label="视频项目"[^>]*aria-haspopup="listbox"[^>]*aria-expanded="false"[^>]*data-value=""/u);
    expect(html).not.toMatch(/role="combobox"[^>]*aria-label="视频项目"[^>]*disabled=""/u);
  });

  it("offers 导出视频 for finished previews but not for the original footage", () => {
    const render = (role: "source" | "final") => renderToStaticMarkup(<VideoStudio
      sessionId="s1"
      projects={[{ ...v08Project, previews: v08Project.previews.map((asset) => ({ ...asset, role })).slice(0, 1) }]}
      files={[]}
      running={false}
      projectId={v08Project.id}
      tab="preview"
      hidden={false}
      paneId="pane"
      onProject={vi.fn()}
      onTab={vi.fn()}
      onWorkbench={vi.fn()}
      onCollapse={vi.fn()}
      chatOpen={false}
      onChatOpen={vi.fn()}
      onContinueInChat={vi.fn()}
      editor={editor}
      canvasByProject={{}}
      onCanvasChange={vi.fn()}
    />);
    expect(render("final")).toContain("导出视频");
    expect(render("source")).toContain("讨论当前画面");
    expect(render("source")).not.toContain("导出视频");
  });

  it("shows the notices it is given above its work, and the truncated warning banner", () => {
    const html = renderToStaticMarkup(<VideoStudio
      sessionId="s1"
      projects={[v08Project]}
      files={[]}
      running={false}
      projectId={v08Project.id}
      tab="preview"
      hidden={false}
      paneId="pane"
      onProject={vi.fn()}
      onTab={vi.fn()}
      onWorkbench={vi.fn()}
      onCollapse={vi.fn()}
      chatOpen={false}
      onChatOpen={vi.fn()}
      onContinueInChat={vi.fn()}
      editor={editor}
      canvasByProject={{}}
      onCanvasChange={vi.fn()}
      onRefresh={vi.fn()}
      notices={<p>工作区同步失败</p>}
      truncated
      fileLimit={10_000}
    />);
    expect(html).toContain("</header><p>工作区同步失败</p>");
    expect(html).toContain("oh-story-truncated-banner");
    expect(html).toContain("工作区超过 10000 个文件");
    expect(html).toContain("工作区文件上限");
  });

  it("supports custom *.srt export button in docs tab", () => {
    const html = renderToStaticMarkup(<VideoStudio
      sessionId="s1"
      projects={[{ ...v08Project, subtitle: { path: "video-recaps/recap-v08/work/out/final.srt", version: "v1", from: "file" } }]}
      files={[]}
      running={false}
      projectId={v08Project.id}
      tab="docs"
      hidden={false}
      paneId="pane"
      onProject={vi.fn()}
      onTab={vi.fn()}
      onWorkbench={vi.fn()}
      onCollapse={vi.fn()}
      chatOpen={false}
      onChatOpen={vi.fn()}
      onContinueInChat={vi.fn()}
      editor={editor}
      canvasByProject={{}}
      onCanvasChange={vi.fn()}
    />);
    expect(html).toContain("导出成片字幕");
  });
});

describe("VideoDetails dialog guard, self-healing selection & qualityCheck breakdown", () => {
  it("guards showModal against already-open dialogs", () => {
    const showModal = vi.fn();
    expect(openDialogSafely({ open: false, showModal })).toBe(true);
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(openDialogSafely({ open: true, showModal })).toBe(false);
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(openDialogSafely(null)).toBe(false);
  });

  it("self-heals stale or empty artifact selection", () => {
    const artifacts: VideoProject["artifacts"] = [
      { path: "video-recaps/a/work/EDIT_PLAN.md", version: "1", label: "剪辑与旁白方案", kind: "script" },
      { path: "video-recaps/a/work/check.json", version: "1", label: "成片体检", kind: "quality" }
    ];
    expect(resolveVideoDetailsArtifact(artifacts, undefined)?.path).toBe("video-recaps/a/work/EDIT_PLAN.md");
    expect(resolveVideoDetailsArtifact(artifacts, "video-recaps/other/stale.md")?.path).toBe("video-recaps/a/work/EDIT_PLAN.md");
    expect(resolveVideoDetailsArtifact(artifacts, "video-recaps/a/work/check.json")?.path).toBe("video-recaps/a/work/check.json");
    expect(resolveVideoDetailsArtifact([], "video-recaps/a/work/check.json")).toBeUndefined();
  });

  it("renders full qualityCheck breakdown and fileReadError retry inside VideoDetails", () => {
    const html = renderToStaticMarkup(<VideoDetails
      sessionId="s1"
      project={{
        id: "recap",
        root: "video-recaps/recap",
        title: "雪夜来信",
        state: "ready",
        stage: "complete",
        stageLabel: "成片已就绪",
        previews: [],
        artifacts: [{ path: "video-recaps/recap/work/check.json", version: "1", label: "成片体检", kind: "quality" }],
        qualityCheck: sampleQualityCheck
      }}
      fileReadError="无法读取 check.json"
      onRetryRead={vi.fn()}
      onSeekHint={vi.fn()}
      onDiscussHint={vi.fn()}
      onClose={vi.fn()}
    />);
    expect(html).toContain("成片已就绪");
    expect(html).toContain("容器格式");
    expect(html).toContain("音频响度与边缘");
    expect(html).toContain("画面黑屏与定格");
    expect(html).toContain("跳到 00:12–00:14");
    expect(html).toContain(">讨论</button>");
    expect(html).toContain("无法读取 check.json");
    expect(html).toContain("重新读取");
  });

  it("isolates VideoDetails from unrelated main-editor fileReadError and never hides loaded content", () => {
    // Already-loaded content must never be hidden by an unrelated fileReadError
    expect(resolveVideoDetailsError({
      fetchError: undefined,
      content: '{"ok":true}',
      artifactPath: "video-recaps/recap/work/check.json",
      fileReadError: "主编辑器读取 BRIEF.md 失败",
      fileReadErrorPath: "video-recaps/recap/work/BRIEF.md"
    })).toBeUndefined();

    // Unrelated main-editor fileReadError for a different path must not leak even before content finishes loading
    expect(resolveVideoDetailsError({
      fetchError: undefined,
      content: undefined,
      artifactPath: "video-recaps/recap/work/check.json",
      fileReadError: "主编辑器读取 BRIEF.md 失败",
      fileReadErrorPath: "video-recaps/recap/work/BRIEF.md"
    })).toBeUndefined();

    // Matching path while loading still surfaces the error
    expect(resolveVideoDetailsError({
      fetchError: undefined,
      content: undefined,
      artifactPath: "video-recaps/recap/work/check.json",
      fileReadError: "无法读取 check.json",
      fileReadErrorPath: "video-recaps/recap/work/check.json"
    })).toBe("无法读取 check.json");

    // Own fetchError always wins
    expect(resolveVideoDetailsError({
      fetchError: "HTTP 500",
      content: '{"ok":true}',
      artifactPath: "video-recaps/recap/work/check.json",
      fileReadError: "无关错误",
      fileReadErrorPath: "video-recaps/recap/work/BRIEF.md"
    })).toBe("HTTP 500");

    const html = renderToStaticMarkup(<VideoDetails
      sessionId="s1"
      project={{
        id: "recap",
        root: "video-recaps/recap",
        title: "雪夜来信",
        state: "ready",
        stage: "complete",
        stageLabel: "成片已就绪",
        previews: [],
        artifacts: [{ path: "video-recaps/recap/work/check.json", version: "1", label: "成片体检", kind: "quality" }]
      }}
      fileReadError="主编辑器读取 BRIEF.md 失败"
      fileReadErrorPath="video-recaps/recap/work/BRIEF.md"
      onRetryRead={vi.fn()}
      onClose={vi.fn()}
    />);
    expect(html).toContain("正在读取制作记录…");
    expect(html).toContain('class="oh-loading-state"');
    expect(html).not.toContain("主编辑器读取 BRIEF.md 失败");
  });

  it("renders styled QC hint rows with severity badges in VideoDetails and computes interactive QC marker rail positions", () => {
    const detailsHtml = renderToStaticMarkup(<VideoDetails
      sessionId="s1"
      project={{
        id: "recap",
        root: "video-recaps/recap",
        title: "雪夜来信",
        state: "ready",
        stage: "complete",
        stageLabel: "成片已就绪",
        previews: [],
        artifacts: [],
        qualityCheck: sampleQualityCheck
      }}
      onSeekHint={vi.fn()}
      onDiscussHint={vi.fn()}
      onClose={vi.fn()}
    />);
    expect(detailsHtml).toContain('class="oh-video-qc-hint-copy"');
    expect(detailsHtml).toContain('class="oh-video-qc-hint-badge" data-severity="warn"');

    expect(qcMarkerPositions(zhI18n, sampleQualityCheck.reviewHints, 0)).toEqual([]);
    const markers = qcMarkerPositions(zhI18n, [
      ...sampleQualityCheck.reviewHints,
      { check: "av_sync", code: "no_ts", label: "全局音画", message: "无时间戳", severity: "fail" },
      { check: "subtitle", code: "tail", label: "片尾超长", message: "超出片尾", severity: "fail", timestamp: 45, endTimestamp: 50 }
    ], 40);
    expect(markers).toHaveLength(3);
    expect(markers[0]).toMatchObject({ leftPercent: 31.25, widthPercent: 3.75 });
    expect(markers[1]).toMatchObject({ leftPercent: 70 });
    expect(markers[1]?.widthPercent).toBeUndefined();
    expect(markers[2]).toMatchObject({ leftPercent: 100 });

    const railHtml = renderToStaticMarkup(<VideoQcMarkerRail
      reviewHints={[
        ...sampleQualityCheck.reviewHints,
        { check: "av_sync", code: "desync", label: "音画偏移", message: "20s 偏移", severity: "fail", timestamp: 20 }
      ]}
      duration={40}
      onSeekHint={vi.fn()}
    />);
    expect(railHtml).toContain('class="oh-video-qc-rail" role="group" aria-label="体检问题标记"');
    expect(railHtml).toContain('class="oh-video-qc-tick" data-severity="warn" data-span="true"');
    expect(railHtml).toContain('class="oh-video-qc-tick" data-severity="fail"');
  });

  it("detects narrationVersion and timelineVersion changes and orders unified right-hand toolbar actions", () => {
    expect(hasNarrativeVersionChanged(undefined, { narrationVersion: "v2" })).toBe(false);
    expect(hasNarrativeVersionChanged(
      { narrationPath: "work/narration.json", narrationVersion: "v1", timelinePath: "work/timeline.json", timelineVersion: "t1" },
      { narrationPath: "work/narration.json", narrationVersion: "v1", timelinePath: "work/timeline.json", timelineVersion: "t1" }
    )).toBe(false);
    expect(hasNarrativeVersionChanged(
      { narrationPath: "work/narration.json", narrationVersion: "v1", timelinePath: "work/timeline.json", timelineVersion: "t1" },
      { narrationPath: "work/narration.json", narrationVersion: "v2", timelinePath: "work/timeline.json", timelineVersion: "t1" }
    )).toBe(true);
    expect(hasNarrativeVersionChanged(
      { narrationPath: "work/narration.json", narrationVersion: "v1", timelinePath: "work/timeline.json", timelineVersion: "t1" },
      { narrationPath: "work/narration.json", narrationVersion: "v1", timelinePath: "work/timeline.json", timelineVersion: "t2" }
    )).toBe(true);

    const toolbarProject: VideoProject = {
      id: "recap-toolbar",
      root: "video-recaps/recap-toolbar",
      title: "雪夜来信",
      state: "ready",
      stage: "complete",
      stageLabel: "成片已就绪",
      previews: [asset("final", "video-recaps/recap-toolbar/work/out/final.mp4")],
      artifacts: [],
      qualityCheck: sampleQualityCheck
    };
    const html = renderToStaticMarkup(<VideoStudio
      sessionId="s1"
      projects={[toolbarProject]}
      files={[]}
      running={false}
      projectId={toolbarProject.id}
      tab="preview"
      hidden={false}
      paneId="pane"
      onProject={vi.fn()}
      onTab={vi.fn()}
      onWorkbench={vi.fn()}
      onCollapse={vi.fn()}
      chatOpen={false}
      onChatOpen={vi.fn()}
      onContinueInChat={vi.fn()}
      editor={editor}
      canvasByProject={{}}
      onCanvasChange={vi.fn()}
      onRefresh={vi.fn()}
    />);
    const actionsStart = html.indexOf('class="oh-toolbar-actions oh-video-workspace-actions"');
    expect(actionsStart).toBeGreaterThan(-1);
    const actionsSlice = html.slice(actionsStart);
    const detailsPos = actionsSlice.indexOf("制作详情");
    const chatPos = actionsSlice.indexOf('class="oh-toolbar-fold oh-video-chat-toggle"');
    const refreshPos = actionsSlice.indexOf('aria-label="刷新视频项目"');
    const collapsePos = actionsSlice.indexOf('aria-label="收起创作工作台"');
    expect(detailsPos).toBeGreaterThan(-1);
    expect(chatPos).toBeGreaterThan(detailsPos);
    expect(refreshPos).toBeGreaterThan(chatPos);
    expect(collapsePos).toBeGreaterThan(refreshPos);
    expect(actionsSlice).toMatch(/class="oh-toolbar-fold oh-video-chat-toggle"[^>]*aria-label="对话"[^>]*aria-expanded="false"[^>]*><svg[^>]*stroke-width="1(?:\.3)?"[^>]*>.*<\/svg><span>对话<\/span>/u);
    // The name stays when a narrow toolbar hides the text.
    expect(actionsSlice).toMatch(/class="oh-toolbar-fold oh-video-details-trigger"[^>]*aria-label="制作详情"[^>]*><svg[^>]*>.*?<\/svg><span>制作详情<\/span>/u);
  });
});

describe("VideoStudio simplified tabs and interactive VideoTimelineRail", () => {
  const timelineNarrative = projectVideoNarrative({
    timeline: {
      schema_version: 3,
      sources: { s1: "sources/raw.mp4" },
      video: [
        { id: "v1", source: "s1", in: 10, out: 30, keep_windows: [[16, 20]] }
      ],
      audio: {
        narration: [
          { id: "n1", at: 0, duration: 5, text: "开场直接抛出核心悬念，把观众拉进雨夜现场。" },
          { id: "n2", at: 10, duration: 1.5, text: "极短转场" },
          { id: "n3", at: 12, duration: 8, text: "结尾收束人物命运并留出余味。" }
        ]
      }
    },
    resolveSourcePath: (raw) => `video-recaps/timeline/${raw}`
  });

  const timelineProject: VideoProject = {
    id: "timeline",
    root: "video-recaps/timeline",
    title: "时间线测试",
    state: "ready",
    stage: "complete",
    stageLabel: "成片已就绪",
    previews: [
      asset("source", "video-recaps/timeline/sources/raw.mp4"),
      asset("edited", "video-recaps/timeline/work/out/preview.mp4", { editedKind: "preview" }),
      asset("final", "video-recaps/timeline/work/out/final.mp4")
    ],
    artifacts: [
      { path: "video-recaps/timeline/work/timeline.json", version: "v1", label: "成片时间线", kind: "plan" }
    ],
    timelinePath: "video-recaps/timeline/work/timeline.json",
    timelineVersion: "v1",
    narrative: timelineNarrative,
    qualityCheck: sampleQualityCheck
  };

  it("simplifies top tabs to 预览 | 文稿 and gracefully renders persisted tab='canvas' as preview", () => {
    expect(resolveVideoTab("preview")).toBe("preview");
    expect(resolveVideoTab("canvas")).toBe("preview");
    expect(resolveVideoTab("docs")).toBe("docs");

    const html = renderToStaticMarkup(<VideoStudio
      sessionId="s1"
      projects={[timelineProject]}
      files={[]}
      running={false}
      projectId={timelineProject.id}
      tab="canvas"
      hidden={false}
      paneId="pane"
      onProject={vi.fn()}
      onTab={vi.fn()}
      onWorkbench={vi.fn()}
      onCollapse={vi.fn()}
      chatOpen={false}
      onChatOpen={vi.fn()}
      onContinueInChat={vi.fn()}
      editor={editor}
    />);
    expect(html).toContain(">预览</button>");
    expect(html).toContain(">文稿</button>");
    expect(html).not.toContain("创作画布");
    expect(html).not.toContain("视频创作无限画布");
    expect(html).toMatch(/id="[^"]*-preview-tab"[^>]*aria-selected="true"/u);
    expect(html).not.toMatch(/id="[^"]*-preview-panel"[^>]*hidden=""/u);
    expect(html).toContain('class="oh-video-timeline-rail"');
  });

  it("computes proportional narration/original blocks, falls back to max segment end when duration=0, marks tight blocks, and tracks playhead", () => {
    const modelBeforeMetadata = videoTimelineRailModel(zhI18n, {
      segments: timelineNarrative.segments,
      role: "final",
      duration: 0,
      currentTime: 7,
      selectedId: undefined
    });
    expect(modelBeforeMetadata.totalDuration).toBe(20);
    expect(modelBeforeMetadata.narrationCount).toBe(3);
    expect(modelBeforeMetadata.originalCount).toBe(1);
    expect(modelBeforeMetadata.playheadPercent).toBe(35);
    expect(modelBeforeMetadata.blocks).toHaveLength(4);

    const [b1, bOrig, bTight, b3] = modelBeforeMetadata.blocks;
    expect(b1).toMatchObject({ kind: "narration", leftPercent: 0, widthPercent: 25, tight: false, active: false });
    expect(b1?.tooltip).toContain("解说 01 · 00:00–00:05 · 开场直接抛出核心悬念");
    expect(bOrig).toMatchObject({ kind: "original", leftPercent: 30, widthPercent: 20, tight: false, active: true });
    expect(bOrig?.tooltip).toBe("保留原声 · 00:06–00:10");
    // 1.5s / 20s = 7.5% < 9% -> marked tight so clipped text is hidden gracefully while full tooltip remains.
    expect(bTight).toMatchObject({ kind: "narration", leftPercent: 50, widthPercent: 7.5, tight: true, active: false });
    expect(modelBeforeMetadata.blocks.map((block) => block.label)).toEqual(["01", "原声", "02", "03"]);
    expect(bTight?.tooltip).toBe("解说 02 · 00:10–00:11 · 极短转场");
    expect(b3).toMatchObject({ kind: "narration", leftPercent: 60, widthPercent: 40, tight: false, active: false });

    const html = renderToStaticMarkup(<VideoTimelineRail
      segments={timelineNarrative.segments}
      role="final"
      duration={20}
      currentTime={7}
      selectedId="n3"
      onSelectSegment={vi.fn()}
    />);
    expect(html).toContain('role="group" aria-label="解说与原声时间线"');
    expect(html).toContain("解说 3");
    expect(html).toContain("原声 1");
    expect(html).toContain("00:07 / 00:20");
    expect(html).toContain('class="oh-video-timeline-block tight" data-kind="narration" data-segment-id="n2"');
    expect(html).toContain('data-tight="true"');
    expect(html).toContain('data-segment-id="n3" data-active="true"');
    expect(html).toContain('class="oh-video-timeline-playhead" aria-hidden="true" style="left:35%"');
  });

  it("maps source spans when source preview is loaded and omits the rail when no mapped spans exist", () => {
    const sourceModel = videoTimelineRailModel(zhI18n, {
      segments: timelineNarrative.segments,
      role: "source",
      duration: 40,
      currentTime: 18,
      resolveSourceSpan: (segment) => segment.sourceRanges[0]
    });
    expect(sourceModel.totalDuration).toBe(40);
    expect(sourceModel.blocks).toHaveLength(4);
    expect(sourceModel.blocks[0]).toMatchObject({ leftPercent: 25, widthPercent: 12.5 });
    expect(sourceModel.blocks[1]).toMatchObject({ kind: "original", leftPercent: 40, widthPercent: 10, active: true });

    const unmappedHtml = renderToStaticMarkup(<VideoTimelineRail
      segments={timelineNarrative.segments}
      role="source"
      duration={40}
      currentTime={0}
      resolveSourceSpan={() => undefined}
      onSelectSegment={vi.fn()}
    />);
    expect(unmappedHtml).toBe("");
  });

  it("omits zero-count timeline legend items and renders playhead outside the clipped track", () => {
    const narrationOnly = timelineNarrative.segments.filter((segment) => segment.kind === "narration");
    const narrationHtml = renderToStaticMarkup(<VideoTimelineRail
      segments={narrationOnly}
      role="final"
      duration={20}
      currentTime={0}
      onSelectSegment={vi.fn()}
    />);
    expect(narrationHtml).toContain("<span>解说 3</span>");
    expect(narrationHtml).not.toContain('class="oh-video-timeline-swatch" data-kind="original"');
    expect(narrationHtml).not.toContain("<span>原声");
    expect(narrationHtml).toContain('class="oh-video-timeline-track-wrap"');
    expect(narrationHtml).toMatch(/<\/div><span class="oh-video-timeline-playhead" aria-hidden="true" style="left:0%"><\/span><\/div>/u);

    const originalOnly = timelineNarrative.segments.filter((segment) => segment.kind === "original");
    const originalHtml = renderToStaticMarkup(<VideoTimelineRail
      segments={originalOnly}
      role="final"
      duration={20}
      currentTime={8}
      onSelectSegment={vi.fn()}
    />);
    expect(originalHtml).toContain("<span>原声 1</span>");
    expect(originalHtml).not.toContain('class="oh-video-timeline-swatch" data-kind="narration"');
    expect(originalHtml).not.toContain("<span>解说");
  });

  it("renders inline SVG chrome icons instead of raw Unicode glyphs while preserving accessibility labels", () => {
    const html = renderToStaticMarkup(<VideoStudio
      sessionId="s1"
      projects={[timelineProject]}
      files={[]}
      running={false}
      projectId={timelineProject.id}
      tab="preview"
      hidden={false}
      paneId="pane"
      onProject={vi.fn()}
      onTab={vi.fn()}
      onWorkbench={vi.fn()}
      onCollapse={vi.fn()}
      chatOpen={false}
      onChatOpen={vi.fn()}
      onContinueInChat={vi.fn()}
      editor={editor}
      onRefresh={vi.fn()}
    />);
    // Raw Unicode chrome icons must be replaced by inline SVGs
    for (const glyph of ["↻", "×", "⛶", "✕", "▴", "▾", "▷"]) {
      expect(html).not.toContain(glyph);
    }
    expect(html).toMatch(/class="oh-workbench-icon-btn"[^>]*aria-label="刷新视频项目"[^>]*><svg[^>]*stroke="currentColor"[^>]*stroke-width="1(?:\.3)?"[^>]*aria-hidden="true"/u);
    expect(html).toMatch(/class="oh-workbench-icon-btn oh-workbench-collapse"[^>]*aria-label="收起创作工作台"[^>]*><svg[^>]*stroke="currentColor"[^>]*stroke-width="1(?:\.3)?"[^>]*aria-hidden="true"/u);
    expect(html).toMatch(/class="oh-video-fullscreen-toggle"[^>]*aria-label="全屏预览"[^>]*aria-pressed="false"[^>]*><svg[^>]*stroke="currentColor"[^>]*stroke-width="1(?:\.3)?"[^>]*aria-hidden="true"/u);
    expect(html).toMatch(/aria-label="收起解说稿"[^>]*><svg[^>]*stroke="currentColor"[^>]*stroke-width="1(?:\.3)?"[^>]*aria-hidden="true"/u);
  });

  it("renders calm human-first VideoDetails with sticky header sibling, project summary, and collapsed advanced sections when previews exist", () => {
    const html = renderToStaticMarkup(<VideoDetails
      sessionId="s1"
      project={timelineProject}
      onClose={vi.fn()}
    />);
    // Sticky header is a direct sibling before scrollable body
    const headerPos = html.indexOf('<header class="oh-video-details-header">');
    const bodyPos = html.indexOf('<div class="oh-video-details-body">');
    expect(headerPos).toBeGreaterThan(-1);
    expect(bodyPos).toBeGreaterThan(headerPos);
    // Project summary shows stage, previews, and narration segment counts
    expect(html).toContain('aria-label="项目概览"');
    expect(html).toContain("原片");
    expect(html).toContain("粗剪预览");
    expect(html).toContain("成片");
    expect(html).toContain("3 段解说 · 1 段原声");
    // Voice/ASR settings and advanced sections are collapsed by default with calm diagnostics
    expect(html).toContain("语音与转写设置");
    expect(html).toContain("环境诊断（高级）");
    expect(html).toContain("高级制作记录（JSON）");
    expect(html).toContain('data-calm="true"');
    expect(html).not.toMatch(/oh-video-details-diagnostics"[^>]*open/u);
    expect(html).not.toMatch(/oh-video-details-records"[^>]*open/u);

    // Without a project it stays folded too: the services above are what a creator needs first.
    const emptyHtml = renderToStaticMarkup(<VideoDetails
      sessionId="s1"
      project={undefined}
      onClose={vi.fn()}
    />);
    expect(emptyHtml).not.toMatch(/oh-video-details-diagnostics"[^>]*open/u);
    expect(emptyHtml).toContain('aria-label="视频运行环境"');
    expect(emptyHtml).not.toContain('data-calm="true"');
  });
});
