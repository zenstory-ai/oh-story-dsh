import { describe, expect, it } from "vitest";
import { skipVideoDirectory, summarizeVideoProject, videoProjectRoot, visibleVideoPath, type VideoWorkspaceFile } from "../src/video-project.js";
import { zhI18n } from "./support/i18n.js";

function file(path: string, kind: "text" | "media" = "text", mimeType?: string): VideoWorkspaceFile {
  return { path, kind, mimeType, bytes: 42, version: `v:${path}` };
}

describe("video recap project projection", () => {
  it("keeps the Studio manifest-driven and hides high-volume working files", () => {
    expect(visibleVideoPath("video-recaps/demo/work/recap_run_manifest.json")).toBe(true);
    expect(visibleVideoPath("video-recaps/demo/work/frames/frame-00001.jpg")).toBe(false);
    expect(visibleVideoPath("video-recaps/demo/work/tts_segments/segment-001.wav")).toBe(false);
    expect(visibleVideoPath("video-recaps/demo/sources/input.mp4")).toBe(true);
    expect(skipVideoDirectory("video-recaps/demo/work/frames")).toBe(true);
  });

  it("summarizes authoritative artifacts without creating a second lifecycle truth", () => {
    const root = "video-recaps/demo";
    const files = [
      file(`${root}/project.json`),
      file(`${root}/sources/source.mp4`, "media", "video/mp4"),
      file(`${root}/work/recap_run_manifest.json`),
      file(`${root}/work/clip_plan.json`),
      file(`${root}/work/edited_source.mp4`, "media", "video/mp4"),
      file(`${root}/work/assembly_manifest.json`),
      file(`${root}/outputs/recap_demo.mp4`, "media", "video/mp4")
    ];
    const summary = summarizeVideoProject(root, files, {
      project: { title: "Demo Recap" },
      runManifest: { source_video: `${root}/sources/source.mp4`, settings: { edit_mode: "cut" } },
      assembly: { final_output: "/workspace/video-recaps/demo/outputs/recap_demo.mp4" }
    });
    expect(summary.title).toBe("Demo Recap");
    expect(summary.state).toBe("ready");
    expect(summary.stageLabel).toEqual({ en: "Final cut ready", zh: "成片已就绪" });
    expect(summary.previews.map((item) => item.role)).toEqual(["source", "edited", "final"]);
  });

  it("keeps the name the creator gave the project folder while the Agent's documents bring their own titles", () => {
    const named = "video-recaps/[audit]老收音机解说";
    expect(summarizeVideoProject(named, [file(`${named}/work/timeline.json`)], { storyboard: "# 分镜\n", timelines: [{ path: `${named}/work/timeline.json`, value: { version: 1, meta: { title: "老收音机" } } }] }).title).toBe("[audit]老收音机解说");
    expect(summarizeVideoProject(named, [file(`${named}/project.json`)], { project: { title: "正式片名" } }).title).toBe("正式片名");
    expect(summarizeVideoProject("video-recaps/old-radio", [file("video-recaps/old-radio/work/SCRIPT.md")], { script: "# 老收音机\n" }).title).toBe("老收音机");
  });

  it("surfaces optional reference and 0.7.1 packaging/promo artifacts without inventing a production stage", () => {
    const root = "video-recaps/reference";
    const names = ["production_reference.json", "reference_measurements.json", "reference_breakdown.json", "promo_copy.json", "sfx_plan.json", "original_subtitles.json", "narration_lint.json"];
    const files = names.map((name) => file(`${root}/work/${name}`));
    for (const entry of files) expect(visibleVideoPath(entry.path)).toBe(true);
    const summary = summarizeVideoProject(root, files);
    expect(summary).toMatchObject({ state: "not-started", stage: "source", nextArtifact: undefined });
    expect(summary.artifacts.map((artifact) => zhI18n.text(artifact.label)).sort()).toEqual(["制作参考", "参考拆解", "参考测量", "原声字幕", "宣发文案", "解说词校验", "音效方案"].sort());
    expect(visibleVideoPath(`${root}/work/golden_eval.json`)).toBe(false);
    expect(visibleVideoPath(`${root}/work/mimo_qc.json`)).toBe(false);
  });

  it("reports the two upstream cut-mode pauses", () => {
    const root = "video-recaps/cut";
    const base = [file(`${root}/sources/source.mp4`, "media", "video/mp4"), file(`${root}/work/recap_run_manifest.json`)];
    const passOne = summarizeVideoProject(root, base, { runManifest: { settings: { edit_mode: "cut" } } });
    expect(passOne).toMatchObject({ state: "waiting", nextArtifact: "clip_plan.json" });
    const passTwo = summarizeVideoProject(root, [...base, file(`${root}/work/clip_plan.json`), file(`${root}/work/edited_source.mp4`, "media", "video/mp4")], { runManifest: { settings: { edit_mode: "cut" } } });
    expect(passTwo).toMatchObject({ state: "waiting", nextArtifact: "narration.json" });
  });

  it("skips the narration pause for runs that keep the source audio", () => {
    const root = "video-recaps/mix";
    const base = [file(`${root}/sources/source.mp4`, "media", "video/mp4"), file(`${root}/work/recap_run_manifest.json`)];
    const cut = { settings: { edit_mode: "cut" }, audio: { mode: "source-mix" } };
    expect(summarizeVideoProject(root, base, { runManifest: cut })).toMatchObject({ state: "waiting", nextArtifact: "clip_plan.json" });
    const edited = [...base, file(`${root}/work/clip_plan.json`), file(`${root}/work/edited_source.mp4`, "media", "video/mp4")];
    expect(summarizeVideoProject(root, edited, { runManifest: cut })).toMatchObject({ state: "working", stage: "assemble", nextArtifact: undefined });
    const full = { settings: { edit_mode: "full" }, audio: { mode: "source-mix" } };
    expect(summarizeVideoProject(root, base, { runManifest: full })).toMatchObject({ state: "working", stage: "assemble", nextArtifact: undefined });
  });

  it("validates one-level project roots", () => {
    expect(videoProjectRoot("video-recaps/我的项目/work/timeline.json")).toBe("video-recaps/我的项目");
    expect(videoProjectRoot("video-recaps/.hidden/work/timeline.json")).toBeUndefined();
    expect(videoProjectRoot("正文/demo.md")).toBeUndefined();
  });

  it("binds a narrative projection to the unique narration file without dropping lifecycle facts", () => {
    const root = "video-recaps/narrative";
    const summary = summarizeVideoProject(root, [
      file(`${root}/sources/source.mp4`, "media", "video/mp4"),
      file(`${root}/work/recap_run_manifest.json`),
      file(`${root}/work/narration.json`)
    ], {
      runManifest: { settings: { edit_mode: "full" } },
      narration: [{ start: 1, end: 3, narration: "只投影创作事实。", emotion: "平静" }]
    });
    expect(summary).toMatchObject({
      narrationPath: `${root}/work/narration.json`,
      narrationVersion: `v:${root}/work/narration.json`,
      narrative: {
        authoredClock: "source",
        facts: { narrationCount: 1, mappedNarrationCount: 1 },
        segments: [{ index: 0, text: "只投影创作事实。", sourceMapping: "identity" }]
      }
    });
    expect(summary.state).toBe("working");
    expect(summary.stage).toBe("voiceover");
  });

  it("supports video-recap 0.8.0 Markdown workspace, timeline v3, check.json, and out/ previews", () => {
    const root = "video-recaps/v08";
    const files = [
      file(`${root}/sources/source.mp4`, "media", "video/mp4"),
      file(`${root}/work/BRIEF.md`),
      file(`${root}/work/MEDIA_NOTES.md`),
      file(`${root}/work/EDIT_PLAN.md`),
      file(`${root}/work/PROMO.md`),
      file(`${root}/work/timeline.json`),
      file(`${root}/work/check.json`),
      file(`${root}/work/out/preview.mp4`, "media", "video/mp4"),
      file(`${root}/work/out/final.mp4`, "media", "video/mp4")
    ];
    for (const entry of files) expect(visibleVideoPath(entry.path), entry.path).toBe(true);
    const summary = summarizeVideoProject(root, files);
    expect(summary.state).toBe("ready");
    expect(summary.stageLabel).toEqual({ en: "Final cut ready", zh: "成片已就绪" });
    expect(summary.editedKind).toBe("preview");
    expect(summary.previews.map((item) => [item.role, zhI18n.text(item.label), item.editedKind])).toEqual([
      ["source", "原片", undefined],
      ["edited", "粗剪预览", "preview"],
      ["final", "最终成片", undefined]
    ]);
    expect(summary.artifacts.map((artifact) => zhI18n.text(artifact.label))).toEqual(expect.arrayContaining([
      "需求与画幅", "素材笔记", "剪辑与旁白方案", "宣发文案", "成片时间线", "成片体检"
    ]));
  });

  it("parses check.json v1 review hints with timeline timestamps, falls back title to timeline.meta.title, and surfaces v0.8.0 reference/srt/out files", () => {
    const root = "video-recaps/v08-rich";
    const files = [
      file(`${root}/sources/ep1.mp4`, "media", "video/mp4"),
      file(`${root}/work/REFERENCE_NOTES.md`),
      file(`${root}/work/reference_metrics.json`),
      file(`${root}/work/timeline.json`),
      file(`${root}/work/check.json`),
      file(`${root}/work/out/custom_cut.srt`),
      file(`${root}/work/out/custom_cut.mp4`, "media", "video/mp4")
    ];
    for (const entry of files) expect(visibleVideoPath(entry.path), entry.path).toBe(true);
    const summary = summarizeVideoProject(root, files, {
      storyboard: "没有一级标题的分镜说明\n",
      timelines: [{ path: `${root}/work/timeline.json`, value: {
        schema_version: 3,
        meta: { title: "第一集精剪复盘" },
        sources: { s1: "../sources/ep1.mp4" },
        video: [{ id: "v1", source: "s1", in: 5, out: 15 }],
        audio: { narration: [{ id: "n1", at: 1, duration: 3, text: "开篇解说" }] }
      } }],
      qualityChecks: [{ path: `${root}/work/check.json`, value: {
        schema_version: 1,
        media: `${root}/work/out/custom_cut.mp4`,
        ok: true,
        checks: {
          container_valid: { status: "pass", detail: "mp4" },
          visual_health: { status: "warn", detail: "black_spans=1, freeze_spans=0" },
          audio_health: { status: "warn", detail: "-14.0 LUFS" }
        },
        review_hints: [
          { check: "visual_health", code: "black_span", start: 2.5, end: 3.2, duration: 0.7 },
          { check: "audio_health", code: "edge_speech_truncation", clip_id: "v1", edge: "out", rms_dbfs: -18.5 }
        ]
      } }]
    });
    expect(summary.title).toBe("第一集精剪复盘");
    expect(summary.state).toBe("ready");
    expect(summary.previews.find((item) => item.role === "final")?.path).toBe(`${root}/work/out/custom_cut.mp4`);
    expect(summary.timelinePath).toBe(`${root}/work/timeline.json`);
    expect(summary.narrative?.authoredClock).toBe("output");
    expect(summary.artifacts.map((item) => item.path)).toEqual(expect.arrayContaining([
      `${root}/work/REFERENCE_NOTES.md`,
      `${root}/work/reference_metrics.json`,
      `${root}/work/out/custom_cut.srt`
    ]));
    expect(summary.qualityCheck).toMatchObject({
      ok: true,
      status: "warn",
      media: `${root}/work/out/custom_cut.mp4`,
      mediaRole: "final",
      path: `${root}/work/check.json`
    });
    expect(summary.qualityCheck?.reviewHints).toEqual([
      expect.objectContaining({ code: "black_span", label: { en: "Black screen", zh: "黑屏片段" }, severity: "warn", timestamp: 2.5, endTimestamp: 3.2 }),
      expect.objectContaining({ code: "edge_speech_truncation", label: { en: "Speech cut off at an edit", zh: "切点人声截断" }, severity: "warn", timestamp: 10 })
    ]);
  });

  it("names the parent folder when two subtitle files share a basename", () => {
    const root = "video-recaps/two-srt";
    const files = [
      file(`${root}/sources/ep1.mp4`, "media", "video/mp4"),
      file(`${root}/sources/阿青与灯塔.srt`),
      file(`${root}/work/out/阿青与灯塔.srt`),
      file(`${root}/work/out/burned.ass`)
    ];
    const labels = summarizeVideoProject(root, files).artifacts.filter((item) => item.kind === "subtitle").map((item) => zhI18n.text(item.label));
    expect(labels).toHaveLength(3);
    expect(labels).toEqual(expect.arrayContaining(["SRT 字幕（sources/阿青与灯塔.srt）", "SRT 字幕（out/阿青与灯塔.srt）", "ASS 字幕（burned.ass）"]));
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("adds folders until same-named subtitles under same-named parents differ", () => {
    const root = "video-recaps/deep-srt";
    const files = [
      file(`${root}/a/out/x.srt`),
      file(`${root}/b/out/x.srt`),
      file(`${root}/c/x.srt`)
    ];
    const labels = summarizeVideoProject(root, files).artifacts.filter((item) => item.kind === "subtitle").map((item) => zhI18n.text(item.label));
    expect(labels).toEqual(expect.arrayContaining(["SRT 字幕（a/out/x.srt）", "SRT 字幕（b/out/x.srt）", "SRT 字幕（c/x.srt）"]));
    expect(new Set(labels).size).toBe(3);
  });

  it("excludes timeline.overlays alpha assets from source/final previews, maps check.json.media to edited role, and falls back title to BRIEF.md / EDIT_PLAN.md", () => {
    const root = "video-recaps/overlay-case";
    const files = [
      file(`${root}/sources/bgm.wav`, "media", "audio/wav"),
      file(`${root}/sources/ep1.mp4`, "media", "video/mp4"),
      file(`${root}/work/out/title_card.mov`, "media", "video/quicktime"),
      file(`${root}/work/out/preview.mp4`, "media", "video/mp4"),
      file(`${root}/work/timeline.json`),
      file(`${root}/work/check.json`),
      file(`${root}/work/BRIEF.md`)
    ];
    const summary = summarizeVideoProject(root, files, {
      brief: "# 雨夜追凶解说需求\n\n竖屏 9:16",
      timelines: [{ path: `${root}/work/timeline.json`, value: {
        schema_version: 3,
        sources: {
          ov1: "out/title_card.mov",
          bgm: "../sources/bgm.wav",
          main: "../sources/ep1.mp4"
        },
        video: [{ id: "v1", source: "main", in: 0, out: 12 }],
        overlays: [{ id: "o1", source: "ov1", at: 0, duration: 2 }]
      } }],
      qualityChecks: [{ path: `${root}/work/check.json`, value: {
        schema_version: 1,
        media: "work/out/preview.mp4",
        ok: true,
        checks: { container_valid: { status: "pass", detail: "mp4" } },
        review_hints: []
      } }]
    });
    expect(summary.title).toBe("雨夜追凶解说需求");
    // Must pick timeline.video[0].source (`ep1.mp4`), NOT overlay `title_card.mov` or `bgm.wav`.
    expect(summary.previews.find((item) => item.role === "source")?.path).toBe(`${root}/sources/ep1.mp4`);
    // Overlay `title_card.mov` must NOT be misclassified as `final`.
    expect(summary.previews.find((item) => item.role === "final")).toBeUndefined();
    expect(summary.previews.find((item) => item.role === "edited")?.path).toBe(`${root}/work/out/preview.mp4`);
    expect(summary.qualityCheck?.media).toBe(`${root}/work/out/preview.mp4`);
    expect(summary.qualityCheck?.mediaRole).toBe("edited");

    // Falls back to EDIT_PLAN.md heading when BRIEF.md has no heading.
    const editPlanTitle = summarizeVideoProject(root, files, {
      brief: "纯文本无标题",
      editPlan: "# 剪辑方案：雪夜突围\n"
    });
    expect(editPlanTitle.title).toBe("剪辑方案：雪夜突围");
  });

  // What a real session left behind: a second pass, numbered by the Agent, and a copy of the first.
  const revised = (over: { readonly prev?: number; readonly check2?: object | null } = {}) => {
    const root = "video-recaps/老收音机解说";
    const at = (path: string, bytes: number, modified: number, mimeType?: string): VideoWorkspaceFile =>
      ({ path: `${root}/${path}`, bytes, modified, version: `v:${path}`, kind: mimeType === undefined ? "text" : "media", mimeType });
    const files = [
      at("解说稿.md", 10, 1), at("README.md", 10, 1),
      at("sources/老收音机.mp4", 900, 1, "video/mp4"),
      at("work/timeline.json", 10, 100), at("work/out/老收音机_解说预览.mp4", 400, 110, "video/mp4"), at("work/out/老收音机_解说预览.srt", 5, 110), at("work/check.json", 10, 120),
      at("work/timeline_v2.json", 10, 200), at("work/out/老收音机_解说预览_v2.mp4", 390, 210, "video/mp4"), at("work/out/老收音机_解说预览_v2.srt", 5, 210),
      at("work/media/audio/original_asr.srt", 5, 5),
      ...(over.check2 === null ? [] : [at("work/check_v2.json", 10, 220)]),
      ...(over.prev === undefined ? [] : [at("work/out/prev_v2.mp4", 390, over.prev, "video/mp4")])
    ];
    const check = (film: string, timeline: string, size: number) => ({
      media: `${root}/work/out/${film}`, timeline: `${root}/work/${timeline}`, ok: true,
      checks: { container_valid: { status: "pass", detail: "mov", evidence: { size_bytes: size } } }, review_hints: []
    });
    const spoken = (text: string) => ({ schema_version: 3, sources: {}, video: [], audio: { narration: [{ id: "n1", at: 0, duration: 2, text }] }, subtitles: [{ start: 0, end: 2, text }] });
    return { root, files, metadata: {
      timelines: [{ path: `${root}/work/timeline.json`, value: spoken("旧的一句") }, { path: `${root}/work/timeline_v2.json`, value: spoken("新的一句") }],
      qualityChecks: [
        { path: `${root}/work/check.json`, value: check("老收音机_解说预览.mp4", "timeline.json", 400) },
        ...(over.check2 === null ? [] : [{ path: `${root}/work/check_v2.json`, value: over.check2 ?? check("老收音机_解说预览_v2.mp4", "timeline_v2.json", 390) }])
      ]
    } };
  };
  const finalOf = (summary: ReturnType<typeof summarizeVideoProject>) => summary.previews.find((item) => item.role === "final")?.path.split("/").at(-1);

  it("shows the revised film with the report, script and subtitles that belong to it", () => {
    const { root, files, metadata } = revised();
    for (const entry of files) expect(visibleVideoPath(entry.path), entry.path).toBe(true);
    const summary = summarizeVideoProject(root, files, metadata);
    expect(finalOf(summary)).toBe("老收音机_解说预览_v2.mp4");
    expect(summary).toMatchObject({
      stageLabel: { zh: "成片已就绪" },
      timelinePath: `${root}/work/timeline_v2.json`,
      subtitle: { path: `${root}/work/out/老收音机_解说预览_v2.srt`, from: "file" },
      qualityCheck: { path: `${root}/work/check_v2.json`, mediaRole: "final", stale: false }
    });
    expect(summary.narrative?.segments.map((segment) => segment.text)).toEqual(["新的一句"]);
    expect(summary.artifacts.map((item) => zhI18n.text(item.label))).toEqual(expect.arrayContaining(["成片时间线", "成片时间线 v2", "成片体检 v2", "解说稿", "项目说明"]));
  });

  it("shows a film that was made after the last check, and says it is not checked yet", () => {
    const { root, files, metadata } = revised({ check2: null });
    const summary = summarizeVideoProject(root, files, metadata);
    expect(finalOf(summary)).toBe("老收音机_解说预览_v2.mp4");
    expect(summary.timelinePath).toBe(`${root}/work/timeline_v2.json`);
    expect(summary).toMatchObject({ state: "waiting", stageLabel: { zh: "成片待体检" }, qualityCheck: { path: `${root}/work/check.json`, stale: true } });
  });

  it("never lets a backup or a copy win, however new it is", () => {
    const backup = revised({ prev: 999 });
    expect(finalOf(summarizeVideoProject(backup.root, backup.files, backup.metadata))).toBe("老收音机_解说预览_v2.mp4");
    const copied = { ...backup.files.at(-1)!, path: `${backup.root}/work/out/zz_copy.mp4` };
    const summary = summarizeVideoProject(backup.root, [...backup.files.slice(0, -1), copied], backup.metadata);
    expect(finalOf(summary)).toBe("老收音机_解说预览_v2.mp4");
    // A line saved in a film that is not checked yet makes its timeline the newest file.
    const at = (path: string, modified: number, mimeType?: string): VideoWorkspaceFile =>
      ({ path: `video-recaps/radio/work/${path}`, bytes: 10, modified, version: path, kind: mimeType === undefined ? "text" : "media", mimeType });
    const saved = [at("timeline_backup.json", 100), at("out/final.mp4", 200, "video/mp4"), at("timeline.json", 300)];
    expect(summarizeVideoProject("video-recaps/radio", saved).timelinePath).toBe("video-recaps/radio/work/timeline.json");
    expect(summarizeVideoProject("video-recaps/radio", saved.slice(0, 2)).timelinePath).toBe("video-recaps/radio/work/timeline_backup.json");
    // The only film there is stays the film, whatever it is called.
    const only = file("video-recaps/radio/work/out/old_radio.mp4", "media", "video/mp4");
    expect(finalOf(summarizeVideoProject("video-recaps/radio", [only]))).toBe("old_radio.mp4");
  });

  it("goes by the reports and the numbers in the names when no file has a time", () => {
    const { root, files, metadata } = revised({ prev: 999 });
    const timeless = files.map((entry) => ({ ...entry, modified: undefined }));
    expect(finalOf(summarizeVideoProject(root, timeless, metadata))).toBe("老收音机_解说预览_v2.mp4");
    expect(finalOf(summarizeVideoProject(root, timeless))).toBe("老收音机_解说预览_v2.mp4");
  });

  it("calls a report old when the film was rendered again under the same name", () => {
    const root = "video-recaps/again";
    const film = { ...file(`${root}/work/out/final.mp4`, "media", "video/mp4"), bytes: 500, modified: 300 };
    const checkFile = { ...file(`${root}/work/check.json`), modified: 200 };
    const report = (evidence: object) => ({ qualityChecks: [{ path: checkFile.path, value: { media: "out/final.mp4", ok: true, checks: { container_valid: { status: "pass", evidence } } } }] });
    expect(summarizeVideoProject(root, [film, checkFile], report({ size_bytes: 499 })).qualityCheck?.stale).toBe(true);
    expect(summarizeVideoProject(root, [film, checkFile], report({})).qualityCheck?.stale).toBe(true);
    // Copied to another machine, the film gets a new time but keeps its size.
    expect(summarizeVideoProject(root, [film, checkFile], report({ size_bytes: 500 })).qualityCheck?.stale).toBe(false);
  });

  it("exports the film's subtitles, never the transcript of the original footage", () => {
    const { root, files, metadata } = revised();
    const withoutSrt = files.filter((entry) => !entry.path.endsWith("_v2.srt"));
    expect(summarizeVideoProject(root, withoutSrt, metadata).subtitle).toMatchObject({ path: `${root}/work/timeline_v2.json`, from: "timeline" });
    expect(summarizeVideoProject(root, withoutSrt, { qualityChecks: metadata.qualityChecks }).subtitle).toBeUndefined();
  });

  const named = (summary: ReturnType<typeof summarizeVideoProject>) => ({ film: finalOf(summary), timeline: summary.timelinePath?.split("/").at(-1), subtitle: summary.subtitle?.path.split("/").at(-1) });
  const at = (path: string, modified: number, bytes = 10): VideoWorkspaceFile => {
    const type = path.endsWith(".mp4") ? "video/mp4" : path.endsWith(".mov") ? "video/quicktime" : undefined;
    return { path: `video-recaps/片子/${path}`, bytes, modified, version: `v:${path}`, kind: type === undefined ? "text" : "media", mimeType: type };
  };
  const report = (path: string, media: string, size: number, timeline?: string) => ({ path: `video-recaps/片子/${path}`, value: {
    media: `video-recaps/片子/${media}`, ...(timeline === undefined ? {} : { timeline: `video-recaps/片子/${timeline}` }), ok: true, checks: { container_valid: { status: "pass", evidence: { size_bytes: size } } }
  } });
  const lines = (path: string, text: string, cue = text, more: object = {}) => ({ path: `video-recaps/片子/${path}`, value: {
    schema_version: 3, sources: {}, video: [], audio: { narration: [{ id: "n1", at: 0, duration: 2, text }] }, subtitles: [{ start: 0, end: 2, text: cue }], ...more
  } });

  it("never takes the media inside editor drafts, or a copy of an overlay, for the film", () => {
    const draft = (name: string) => `work/out/jianying/${name}/Resources/local/video/title.mov`;
    expect(visibleVideoPath(`video-recaps/片子/${draft("recap")}`)).toBe(false);
    const files = [at("work/timeline.json", 90), at("work/media/title.mov", 80, 7), at("work/out/final.mp4", 100, 500), at("work/check.json", 110), at(draft("recap"), 200, 7), at(draft("recap_2"), 300, 7), at("work/out/title.mov", 400, 8)];
    const summary = summarizeVideoProject("video-recaps/片子", files, {
      timelines: [lines("work/timeline.json", "一句", "一句", { sources: { card: "media/title.mov" }, overlays: [{ source: "card", at: 0 }] })],
      qualityChecks: [report("work/check.json", "work/out/final.mp4", 500, "work/timeline.json")]
    });
    expect(finalOf(summary)).toBe("final.mp4");
    expect(summary).toMatchObject({ stageLabel: { zh: "成片已就绪" }, qualityCheck: { stale: false } });
  });

  it("keeps a film with its timeline when a line is edited after the render and no report names it", () => {
    const first = [at("work/timeline.json", 90), at("work/out/final.mp4", 100, 500), at("work/check.json", 110)];
    const metadata = {
      timelines: [lines("work/timeline.json", "旧句"), lines("work/timeline_v2.json", "新句，我改过", "新句")],
      qualityChecks: [report("work/check.json", "work/out/final.mp4", 500, "work/timeline.json")]
    };
    // By the number they share, with no report at all.
    const numbered = summarizeVideoProject("video-recaps/片子", [...first, at("work/timeline_v2.json", 300), at("work/out/final_v2.mp4", 210, 600)], { timelines: metadata.timelines });
    expect(named(numbered)).toMatchObject({ film: "final_v2.mp4", timeline: "timeline_v2.json", subtitle: "timeline_v2.json" });
    expect(numbered.unvoiced).toEqual([0]);
    // By what is left, when the first timeline belongs to the first film.
    const renamed = summarizeVideoProject("video-recaps/片子", [...first, at("work/timeline_v2.json", 300), at("work/out/定稿.mp4", 210, 600)], metadata);
    expect(named(renamed)).toMatchObject({ film: "定稿.mp4", timeline: "timeline_v2.json" });
    // One timeline can make two films.
    expect(summarizeVideoProject("video-recaps/片子", [...first, at("work/out/竖屏.mp4", 210, 600)], metadata).timelinePath).toBe("video-recaps/片子/work/timeline.json");
    // `v12` is not `v2`.
    expect(named(summarizeVideoProject("video-recaps/片子", [at("work/timeline.json", 205), at("work/timeline_v2.json", 100), at("work/out/final_v12.mp4", 210)], { timelines: metadata.timelines })).timeline).toBe("timeline.json");
  });

  it("does not export an .srt from an earlier render of the film", () => {
    const subtitle = (srt: number, timeline: number, film: number, value = lines("work/timeline.json", "新词")) => named(summarizeVideoProject("video-recaps/片子",
      [at("work/out/final.srt", srt), at("work/timeline.json", timeline), at("work/out/final.mp4", film, 500)], { timelines: [value] })).subtitle;
    expect(subtitle(110, 90, 200)).toBe("final.srt");
    expect(subtitle(100, 150, 200)).toBe("timeline.json");
    // Words edited since are not voiced; the cues are still those of the film.
    expect(subtitle(100, 300, 200, lines("work/timeline.json", "又改了", "新词"))).toBe("timeline.json");
    // Voiced and synced again but not rendered yet: the cues are ahead of the film.
    expect(subtitle(190, 300, 200)).toBe("final.srt");
    // Rendered again without its .srt after a line was taken out or cut short: the file still says it.
    const said = (first: string) => `1\n00:00:00,000 --> 00:00:02,000\n${first}\n\n2\n00:00:03,000 --> 00:00:04,000\n老周也红了眼。\n`;
    const leftover = (content: string, timeline: number, value = lines("work/timeline.json", "新词")) => named(summarizeVideoProject("video-recaps/片子",
      [at("work/out/final.srt", 100), at("work/timeline.json", timeline), at("work/out/final.mp4", 200, 500)],
      { timelines: [value], subtitles: [{ path: "video-recaps/片子/work/out/final.srt", value: content }] })).subtitle;
    expect(leftover(said("新词"), 150)).toBe("timeline.json");
    expect(leftover(said("新词，后面还有半句"), 150)).toBe("timeline.json");
    // The same after one more edit; only a file that says what the film says stays.
    const edited = lines("work/timeline.json", "又改了", "新词");
    expect(leftover(said("新词，后面还有半句"), 300, edited)).toBe("timeline.json");
    expect(leftover(said("新词"), 300, edited)).toBe("final.srt");
  });

  it("counts a check of the delivered copy for the film it is a copy of", () => {
    const files = [at("work/timeline.json", 90), at("work/out/final.mp4", 100, 500), at("outputs/老收音机.mp4", 120, 500), at("work/check.json", 130)];
    const summary = summarizeVideoProject("video-recaps/片子", files, {
      timelines: [lines("work/timeline.json", "一句")], qualityChecks: [report("work/check.json", "outputs/老收音机.mp4", 500, "work/timeline.json")]
    });
    expect(finalOf(summary)).toBe("final.mp4");
    expect(summary).toMatchObject({ stageLabel: { zh: "成片已就绪" }, qualityCheck: { stale: false, mediaRole: "final" } });
  });

  it("names the lines rewritten after the film, until it is made again", () => {
    const { root, files, metadata } = revised();
    const [first, second] = metadata.timelines;
    const edited = { ...metadata, timelines: [first!, { ...second!, value: { ...second!.value, audio: { narration: [{ id: "n1", at: 0, duration: 2, text: "我改的一句" }] } } }] };
    const saved = (modified: number) => files.map((entry) => entry.path.endsWith("/timeline_v2.json") ? { ...entry, modified } : entry);
    expect(summarizeVideoProject(root, saved(300), edited).unvoiced).toEqual([0]);
    expect(summarizeVideoProject(root, saved(200), edited).unvoiced).toBeUndefined();
    expect(summarizeVideoProject(root, saved(300), metadata).unvoiced).toBeUndefined();
  });

  it("says in plain Chinese what a check found, and keeps the measurements aside", () => {
    const root = "video-recaps/plain";
    const summary = summarizeVideoProject(root, [file(`${root}/work/out/final.mp4`, "media", "video/mp4"), file(`${root}/work/check.json`)], {
      qualityChecks: [{ path: `${root}/work/check.json`, value: { media: "out/final.mp4", ok: true, checks: {
        container_valid: { status: "pass", detail: "mov,mp4,m4a, video+audio, 42B", evidence: { size_bytes: 42 } },
        decode_integrity: { status: "pass", detail: "head+tail decoded with -xerror" },
        geometry_and_cfr: { status: "pass", detail: "1280x720 yuv420p @ 25/1", evidence: { width: 1280, height: 720, fps: 25 } },
        audio_health: { status: "warn", detail: "-14.1 LUFS, -3.0 dBTP (1 dead-air span(s) >= 3s)" }
      }, review_hints: [
        { check: "audio_health", code: "dead_air", spans_s: [3.02], detail: "1 dead-air span(s) >= 3s" },
        { check: "visual_health", code: "luma_jump", at_s: 12.5, detail: "luma jump 40 -> 180" },
        { check: "audio_health", code: "audio_qa_ready", detail: "已导出 16kHz 单声道听审音频" }
      ] } }]
    });
    expect(summary.qualityCheck?.checks.map((item) => zhI18n.text(item.detail))).toEqual([
      "文件完整，可以播放", "片头和片尾都能正常播放", "画面 1280×720，每秒 25 帧", "有几处声音需要听一下"
    ]);
    expect(summary.qualityCheck?.checks[1]?.technical).toBe("head+tail decoded with -xerror");
    expect(summary.qualityCheck?.reviewHints).toEqual([
      expect.objectContaining({ code: "dead_air", message: { en: "1 place has no sound, for about 3 s. The report does not say at which second", zh: "有 1 处没有声音，长约 3 秒，报告没有写是第几秒" }, technical: "1 dead-air span(s) >= 3s" }),
      expect.objectContaining({ code: "luma_jump", message: { en: "12.5 s: Sudden change in brightness", zh: "12.5 秒 前后画面亮度突变" }, timestamp: 12.5 })
    ]);
  });

  it("does not choose an ambiguous narration file for editing", () => {
    const root = "video-recaps/ambiguous";
    const summary = summarizeVideoProject(root, [
      file(`${root}/work/narration.json`),
      file(`${root}/archive/narration.json`)
    ], { narration: [] });
    expect(summary.narrationPath).toBeUndefined();
    expect(summary.narrationVersion).toBeUndefined();
    expect(summary.narrative).toBeDefined();
  });
});
