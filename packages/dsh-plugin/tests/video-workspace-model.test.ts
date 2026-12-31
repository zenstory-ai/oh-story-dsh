import { describe, expect, it, vi } from "vitest";
import { projectVideoNarrative } from "../src/video-narrative.js";
import {
  editVideoNarration,
  videoCanvasModel,
  videoCreativeDocuments,
  videoDiscussPrompt,
  videoDocumentTitle,
  videoDraftText,
  videoDraftLookup,
  matchingDraftText,
  videoPreviewLabel,
  videoProductionRecords,
  videoRange,
  videoSegmentAt,
  videoSourceRange,
  timelineSubtitles,
  type VideoProject
} from "../src/client/video-workspace-model.js";
import { zhI18n } from "./support/i18n.js";

const project: VideoProject = {
  id: "a",
  root: "video-recaps/a",
  title: "故事",
  state: "working",
  stage: "narration",
  stageLabel: "解说",
  previews: [],
  artifacts: []
};

describe("video workspace facts and edits", () => {
  it("edits exactly the original narration item, preserving timing, unknown fields and original order", () => {
    const source = JSON.stringify([{ start: 1, end: 2, narration: "旧句", emotion: { tone: "quiet" }, pause_after_ms: 100 }, { start: 5, end: 8, narration: "第二句" }]);
    expect(JSON.parse(editVideoNarration(source, 0, "新的句子", source) ?? "null")).toEqual([{ start: 1, end: 2, narration: "新的句子", emotion: { tone: "quiet" }, pause_after_ms: 100 }, { start: 5, end: 8, narration: "第二句" }]);
    expect(editVideoNarration(source, 2, "越界", source)).toBeUndefined();
    expect(editVideoNarration('{"segments":[]}', 0, "不能转换未知协议", source)).toBeUndefined();
    expect(editVideoNarration('[{"text":"未知旧字段"}]', 0, "不能覆盖", source)).toBeUndefined();
    // Whatever the file's own formatting, undoing the edit gives back the bytes on disk.
    const compact = '[{"start":1,\r\n"narration":"原句"}]';
    const changed = editVideoNarration(compact, 0, "改句", compact);
    expect(JSON.parse(changed ?? "null")).toEqual([{ start: 1, narration: "改句" }]);
    expect(editVideoNarration(changed ?? "", 0, "原句", compact)).toBe(compact);
  });

  it("shows revised wording without attaching an unrelated timing edit to the loaded video", () => {
    const segment = projectVideoNarrative({ editMode: "full", narration: [{ start: 1, end: 2, narration: "原配音" }] }).segments[0];
    expect(segment).toBeDefined();
    if (segment === undefined) return;
    expect(videoDraftText(segment, '[{"start":1,"end":2,"narration":"新文案"}]')).toBe("新文案");
    expect(videoDraftText(segment, '[{"start":4,"end":6,"narration":"另一个位置"}]')).toBe("原配音");
    expect(videoDraftText(segment, "{unfinished")).toBe("原配音");
  });

  it("rejects a replacement that drops a saved narration ID without blocking legacy rows", () => {
    const timeline = { schema_version: 3, audio: { narration: [{ id: "voice-A", at: 1, duration: 2, text: "甲" }] } };
    const segment = projectVideoNarrative({ timeline }).segments[0]!;
    const saved = JSON.stringify(timeline);
    const replaced = JSON.stringify({ audio: { narration: [{ at: 1, duration: 2, text: "乙" }] } });
    expect(matchingDraftText(segment, replaced, saved)).toBeUndefined();
    expect(videoDraftLookup(replaced, saved)(segment)).toBe("甲");
    expect(matchingDraftText(segment, saved.replace("甲", "乙"), saved)).toBe("乙");
    const legacy = { schema_version: 3, audio: { narration: [{ at: 1, duration: 2, text: "甲" }] } };
    expect(matchingDraftText(projectVideoNarrative({ timeline: legacy }).segments[0]!, replaced, JSON.stringify(legacy))).toBe("乙");
  });

  it("does not mark unchanged padded captions as reworded when another row changes", () => {
    const timeline = { schema_version: 3, subtitles: [{ start: 1, end: 2, text: " 原文 " }, { start: 2, end: 3, text: "末句" }] };
    const [first, last] = projectVideoNarrative({ timeline }).segments;
    const saved = JSON.stringify(timeline);
    expect(videoDraftLookup(saved, saved)(first!)).toBe(first!.text);
    const lookup = videoDraftLookup(saved.replace("末句", "改写"), saved);
    expect(lookup(first!)).toBe(first!.text);
    expect(lookup(last!)).toBe("改写");
    expect(matchingDraftText(first!, saved, saved)).toBe(" 原文 ");
  });

  it("parses the draft once for an entire subtitle-only timeline", () => {
    const timeline = { schema_version: 3, subtitles: Array.from({ length: 1000 }, (_, i) => ({ start: i, end: i + 1, text: String(i) })) };
    const { segments } = projectVideoNarrative({ timeline });
    const content = JSON.stringify(timeline);
    const parse = vi.spyOn(JSON, "parse");
    try {
      const lookup = videoDraftLookup(content);
      const words = segments.map(lookup);
      expect(words[999]).toBe("999");
      expect(parse.mock.calls.filter(([value]) => value === content)).toHaveLength(1);
    } finally { parse.mockRestore(); }
  });

  it("overlays live timeline.json v3 audio.narration wording only when timing and id still match", () => {
    const narrative = projectVideoNarrative({
      timeline: {
        schema_version: 3,
        sources: { s1: "sources/a.mp4" },
        video: [{ id: "v1", source: "s1", in: 0, out: 12 }],
        audio: {
          narration: [
            { id: "n1", at: 1, duration: 2.5, text: "初版解说" },
            { id: "n2", at: 5, text: "未配音草稿" }
          ]
        }
      },
      resolveSourcePath: (raw) => `video-recaps/a/${raw}`
    });
    const timed = narrative.segments[0]!;
    const draft = narrative.segments[1]!;

    const editedSameTiming = JSON.stringify({
      schema_version: 3,
      audio: {
        narration: [
          { id: "n1", at: 1, duration: 2.5, text: "改稿后的解说" },
          { id: "n2", at: 5, spoken_text: "草稿新文案" }
        ]
      }
    });
    expect(videoDraftText(timed, editedSameTiming)).toBe("改稿后的解说");
    expect(videoDraftText(draft, editedSameTiming)).toBe("草稿新文案");
    expect(videoDraftText(timed, editedSameTiming.replace("改稿后的解说", ""))).toBe("");
    expect(videoDraftText(timed, editedSameTiming.replace('"改稿后的解说"', '"","spoken_text":"另有口播"'))).toBe("另有口播");

    const editedShiftedTiming = JSON.stringify({
      schema_version: 3,
      audio: {
        narration: [
          { id: "n1", at: 1.5, duration: 2.5, text: "时间改了" },
          { id: "n2", at: 5, text: "草稿新文案" }
        ]
      }
    });
    expect(videoDraftText(timed, editedShiftedTiming)).toBe("初版解说");

    const editedDifferentDuration = JSON.stringify({
      schema_version: 3,
      audio: { narration: [{ id: "n1", at: 1, duration: 4, text: "时长变了" }] }
    });
    expect(videoDraftText(timed, editedDifferentDuration)).toBe("初版解说");

    const editedDifferentId = JSON.stringify({
      schema_version: 3,
      audio: { narration: [{ id: "n99", at: 1, duration: 2.5, text: "换了段" }] }
    });
    expect(videoDraftText(timed, editedDifferentId)).toBe("初版解说");
    expect(videoDraftText(timed, "{broken")).toBe("初版解说");
  });

  it("does not invent creative cards, originals or a playable final for a source-only project", () => {
    expect(videoCanvasModel(zhI18n, project, undefined)).toEqual({ nodes: [], edges: [] });
    const source = { role: "source" as const, label: "原片", path: "video-recaps/a/sources/a.mp4", version: "v1", bytes: 1, mimeType: "video/mp4" };
    const model = videoCanvasModel(zhI18n, { ...project, previews: [source] }, undefined);
    expect(model.nodes.map((node) => node.id)).toEqual(["source"]);
    expect(model.edges).toHaveLength(0);
  });

  it("includes EDIT_PLAN.md, STORYBOARD.md, SCRIPT.md and timeline.json v3 segments on the canvas", () => {
    const source = { role: "source" as const, label: "原片", path: "video-recaps/a/sources/a.mp4", version: "v1", bytes: 1, mimeType: "video/mp4" };
    const preview = { role: "edited" as const, editedKind: "preview" as const, label: "粗剪预览", path: "video-recaps/a/work/out/preview.mp4", version: "v1", bytes: 2, mimeType: "video/mp4" };
    const narrative = projectVideoNarrative({
      timeline: {
        schema_version: 3,
        sources: { s1: "sources/a.mp4" },
        video: [{ id: "v1", source: "s1", in: 10, out: 15, keep_windows: [[12, 14]] }],
        audio: { narration: [{ id: "n1", at: 0, duration: 2, text: "开场解说" }] }
      },
      resolveSourcePath: (raw) => `video-recaps/a/${raw}`
    });
    const v08Project: VideoProject = {
      ...project,
      timelinePath: "video-recaps/a/work/timeline.json",
      previews: [source, preview],
      narrative,
      artifacts: [
        { path: "video-recaps/a/work/EDIT_PLAN.md", version: "v1", label: "剪辑与旁白方案", kind: "script" },
        { path: "video-recaps/a/work/STORYBOARD.md", version: "v1", label: "分镜脚本", kind: "plan" },
        { path: "video-recaps/a/work/SCRIPT.md", version: "v1", label: "解说脚本", kind: "script" },
        { path: "video-recaps/a/work/REFERENCE_NOTES.md", version: "v1", label: "参考笔记", kind: "plan" },
        { path: "video-recaps/a/work/timeline.json", version: "v1", label: "成片时间线", kind: "plan" },
        { path: "video-recaps/a/work/check.json", version: "v1", label: "成片体检", kind: "quality" }
      ]
    };
    const model = videoCanvasModel(zhI18n, v08Project, narrative, [{ ...source, kind: "media" }]);
    const ids = model.nodes.map((node) => node.id);
    expect(ids).toContain("document:video-recaps/a/work/EDIT_PLAN.md");
    expect(ids).toContain("document:video-recaps/a/work/STORYBOARD.md");
    expect(ids).toContain("document:video-recaps/a/work/SCRIPT.md");
    expect(ids).toContain("document:video-recaps/a/work/REFERENCE_NOTES.md");
    expect(ids).toContain("segment:n1");
    expect(ids).toContain("segment:original-1");
    expect(model.nodes.find((node) => node.id === "segment:n1")?.path).toBe("video-recaps/a/work/timeline.json");
    expect(model.nodes.find((node) => node.id === "preview")?.eyebrow).toBe("粗剪预览");
    expect(model.edges).toHaveLength(2);
    expect(model.edges[0]?.label).toBe("原片 00:10–00:12");
  });

  it("projects exact narration indexes and only validated source relationships", () => {
    const narrative = projectVideoNarrative({ editMode: "cut", narration: [{ start: 0, end: 2, narration: "一句话" }] });
    const model = videoCanvasModel(zhI18n, { ...project, narrationPath: "video-recaps/a/work/narration.json" }, narrative);
    expect(model.nodes[0]?.segment?.index).toBe(0);
    expect(model.nodes[0]?.excerpt).toBe("一句话");
    expect(model.edges).toHaveLength(0);
  });

  it("does not associate foreign or ambiguous source media with the current original", () => {
    const source = { role: "source" as const, label: "原片", path: "video-recaps/a/sources/a.mp4", version: "v1", bytes: 1, mimeType: "video/mp4" };
    const narrative = projectVideoNarrative({ editMode: "cut", narration: [{ start: 0, end: 2, narration: "一句话" }], validatedClips: { clips: [{ output_start: 0, output_end: 2, source_start: 3, source_end: 5 }] } });
    const current = { ...project, previews: [source], narrative };
    const segment = narrative.segments[0];
    if (segment === undefined) throw new Error("missing fixture segment");
    const file = { ...source, kind: "media" as const };
    expect(videoSourceRange(current, segment, [file])).toMatchObject({ start: 3, end: 5 });
    expect(videoSourceRange(current, segment, [file, { ...file, path: "video-recaps/a/sources/b.mp4" }])).toBeUndefined();
    const foreign = { ...segment, sourceRanges: [{ start: 3, end: 5, sourcePath: "sources/b.mp4" }] };
    expect(videoSourceRange(current, foreign, [file])).toBeUndefined();
    expect(videoCanvasModel(zhI18n, current, { ...narrative, segments: [foreign] }, [file]).edges).toHaveLength(0);
  });

  it("does not use a clip map without knowing the narration clock", () => {
    const projected = projectVideoNarrative({ narration: [{ start: 0, end: 2, narration: "时间基准待核对" }], validatedClips: { clips: [{ output_start: 0, output_end: 2, source_start: 10, source_end: 12 }] } });
    expect(projected.authoredClock).toBe("unknown");
    expect(projected.segments[0]?.sourceRanges).toEqual([]);
  });

  it("keeps production diagnostics out of creative documents and surfaces v0.8.0 records cleanly", () => {
    const mixed: VideoProject = {
      ...project,
      artifacts: [
        { path: "video-recaps/a/work/final_qc.json", version: "v1", label: "质检", kind: "quality" },
        { path: "video-recaps/a/work/narration.json", version: "v1", label: "解说词", kind: "script" },
        { path: "video-recaps/a/work/timeline.json", version: "v1", label: "成片时间线", kind: "plan" },
        { path: "video-recaps/a/work/check.json", version: "v1", label: "成片体检", kind: "quality" },
        { path: "video-recaps/a/work/REFERENCE_NOTES.md", version: "v1", label: "参考笔记", kind: "plan" },
        { path: "video-recaps/a/work/reference_metrics.json", version: "v1", label: "参考指标", kind: "quality" },
        { path: "video-recaps/a/work/out/episode.srt", version: "v1", label: "SRT 字幕（episode.srt）", kind: "subtitle" }
      ]
    };
    expect(videoCreativeDocuments(mixed).map((file) => file.kind)).toEqual(["script"]);
    const records = videoProductionRecords(mixed);
    expect(records.map((file) => file.path.split("/").at(-1))).toEqual([
      "timeline.json",
      "check.json",
      "REFERENCE_NOTES.md",
      "reference_metrics.json",
      "episode.srt",
      "final_qc.json"
    ]);
    expect(videoDocumentTitle(zhI18n, records[0]!)).toBe("成片时间线");
    expect(videoDocumentTitle(zhI18n, records[1]!)).toBe("成片体检");
    expect(videoDocumentTitle(zhI18n, records[2]!)).toBe("参考笔记");
    expect(videoDocumentTitle(zhI18n, records[3]!)).toBe("参考指标");
    expect(videoRange({ start: 65, end: 127 })).toBe("01:05–02:07");
  });

  it("lists the script of the film and the notes the Agent named itself, README last", () => {
    const at = (path: string, label: string) => ({ path: `video-recaps/a/${path}`, version: "v1", label, kind: "plan" as const });
    const current: VideoProject = {
      ...project,
      timelinePath: "video-recaps/a/work/timeline_v2.json",
      narrative: projectVideoNarrative({ timeline: { schema_version: 3, video: [], audio: { narration: [{ at: 0, duration: 1, text: "一句" }] } } }),
      artifacts: [at("README.md", "项目说明"), at("work/timeline.json", "成片时间线"), at("work/timeline_v2.json", "成片时间线 v2"), at("解说稿.md", "解说稿"), at("work/EDIT_PLAN.md", "剪辑与旁白方案"), at("work/check_v2.json", "成片体检 v2")]
    };
    const titles = (files: readonly VideoProject["artifacts"][number][]) => files.map((file) => videoDocumentTitle(zhI18n, file, current));
    expect(titles(videoCreativeDocuments(current))).toEqual(["剪辑与旁白方案", "成片解说稿", "解说稿", "项目说明"]);
    expect(titles(videoProductionRecords(current))).toEqual(["成片时间线", "成片体检 v2"]);
  });

  it("writes the subtitles of a timeline the way render.py does", () => {
    const timeline = { subtitles: [{ start: 1.1, end: 5.8279, text: "里面，留着一个人的声音。" }, { start: 6, end: 6, text: "空" }, { start: 3661.5, end: 3662, text: "完" }] };
    expect(timelineSubtitles(JSON.stringify(timeline))).toBe("1\n00:00:01,100 --> 00:00:05,828\n里面，留着一个人的声音\n\n2\n01:01:01,500 --> 01:01:02,000\n完\n");
    expect(timelineSubtitles(JSON.stringify({ ...timeline, subtitle_style: { strip_trailing_punct: false } }))).toContain("声音。\n");
    expect(timelineSubtitles("{}")).toBeUndefined();
    expect(timelineSubtitles("{")).toBeUndefined();
  });

  it("distinguishes v0.8.0 preview.mp4 from legacy edited_source.mp4", () => {
    expect(videoPreviewLabel(zhI18n, { role: "edited", editedKind: "preview", path: "video-recaps/a/work/out/preview.mp4" })).toBe("粗剪预览");
    expect(videoPreviewLabel(zhI18n, { role: "edited", editedKind: "edited", path: "video-recaps/a/work/edited_source.mp4" })).toBe("剪后片");
    expect(videoPreviewLabel(zhI18n, { role: "edited", path: "video-recaps/a/work/edited_source.mp4" })).toBe("剪后画面");
    expect(videoPreviewLabel(zhI18n, { role: "final", path: "video-recaps/a/work/out/final.mp4" })).toBe("成片");
    expect(videoPreviewLabel(zhI18n, { role: "source", path: "video-recaps/a/sources/a.mp4" })).toBe("原片");
  });

  it("writes the discussion message in the creator's words, once per sentence mark", () => {
    const [segment] = projectVideoNarrative({ editMode: "full", narration: [{ start: 2, end: 5, narration: "他终于开口。" }] }).segments;
    const base = { title: "故事", preview: "成片", time: 3.2 };
    expect(videoDiscussPrompt(zhI18n, base)).toBe("我想调整《故事》成片 00:03 的画面。\n请先讨论画面、解说与声音的修改思路。");
    expect(videoDiscussPrompt(zhI18n, { ...base, segment, text: segment?.text }))
      .toBe("我想调整《故事》成片 00:03 的画面。\n这一段解说：他终于开口。\n请先讨论画面、解说与声音的修改思路。");
    expect(videoDiscussPrompt(zhI18n, { ...base, segment, picked: true, text: segment?.text }))
      .toBe("我想调整《故事》的解说段落（成片 00:02–00:05，原片 00:02–00:05）。\n这一段解说：他终于开口。\n请先讨论画面、解说与声音的修改思路。");
  });

  it("follows the segment on screen and lets go once playback has left it", () => {
    const { segments } = projectVideoNarrative({ editMode: "full", narration: [{ start: 0, end: 1.4, narration: "一" }, { start: 2.4, end: 4, narration: "二" }] });
    const [first, second] = segments;
    const at = (time: number, selected?: string) => videoSegmentAt(segments, (segment) => [segment.output], time, selected);
    expect(at(0.5)).toBe(first?.id);
    expect(at(1.5, first?.id)).toBe(first?.id);
    expect(at(1.8, first?.id)).toBeUndefined();
    expect(at(2.5, first?.id)).toBe(second?.id);
    // Footage used by both segments keeps the one the creator picked.
    const shared = () => [{ start: 0, end: 9 }];
    expect(videoSegmentAt(segments, shared, 3, second?.id)).toBe(second?.id);
    expect(videoSegmentAt(segments, shared, 3, undefined)).toBe(first?.id);
  });
});
