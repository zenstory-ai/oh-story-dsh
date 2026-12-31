import { describe, expect, it } from "vitest";
import { holdsTimelineSubtitles, unvoicedNarration, projectVideoNarrative } from "../src/video-narrative.js";

describe("video narrative projection", () => {
  it("lists a line a character speaks on the effects track, and leaves plain effects out", () => {
    const projection = projectVideoNarrative({ timeline: { schema_version: 3, video: [], audio: {
      narration: [{ id: "n1", at: 0, duration: 2, text: "一句解说" }],
      sfx: [{ id: "hit", source: "hit", at: 1 }, { id: "x_radio", source: "x_radio", at: 43.55, text: "丫头，别哭" }]
    } } });
    expect(projection.segments.map((segment) => [segment.kind, segment.text, segment.output.start])).toEqual([
      ["narration", "一句解说", 0], ["original", "丫头，别哭", 43.55]
    ]);
    expect(projection.facts).toMatchObject({ narrationCount: 1, originalCount: 1 });
  });

  it("knows which lines were rewritten after they were spoken", () => {
    const rows = [
      { id: "n1", at: 0, duration: 2, text: "没有改过。" },
      { id: "n2", at: 2, duration: 2, text: "改过的一句" },
      { id: "n3", at: 5, duration: 2, text: "字幕拆成两条的一句" }
    ];
    const subtitles = [{ start: 0, end: 2, text: "没有改过" }, { start: 2, end: 4, text: "原来的一句" }, { start: 5, end: 6, text: "字幕拆成" }];
    expect(unvoicedNarration({ audio: { narration: rows }, subtitles })).toEqual([1]);
    expect(unvoicedNarration({ audio: { narration: rows } })).toEqual([]);
    expect(unvoicedNarration(undefined)).toEqual([]);
  });

  it("recognises the .srt that holds the lines of a timeline, whatever else it holds", () => {
    const timeline = { subtitles: [{ start: 1.1, end: 5.8279, text: "一台旧收音机，留着一个人的声音。" }, { start: 46.2, end: 47.5, text: "小姑娘愣住了。" }] };
    const srt = "\uFEFF1\r\n00:00:01,100 --> 00:00:03,000\r\n一台旧收音机，\r\n\r\n2\r\n00:00:03,000 --> 00:00:05,827\r\n留着一个人的声音\r\n\r\n3\r\n00:00:43,550 --> 00:00:45,123\r\n【收音机】丫头，别哭。\r\n\r\n4\r\n00:00:46,200 --> 00:00:47,500\r\n小姑娘愣住了\r\n";
    expect(holdsTimelineSubtitles(srt, timeline)).toBe(true);
    expect(holdsTimelineSubtitles(srt.replace("愣住", "笑"), timeline)).toBe(false);
    // The same words at another time come from another render.
    expect(holdsTimelineSubtitles(srt.replace("00:00:46,200", "00:00:47,000"), timeline)).toBe(false);
    // A line that is shorter now, whether the file has the rest in one entry or in two.
    expect(holdsTimelineSubtitles(srt.replace("愣住了", "愣住了，没有出声"), timeline)).toBe(false);
    expect(holdsTimelineSubtitles(srt.replace("留着一个人的声音", "留着一个人的声音和一句话"), timeline)).toBe(false);
  });

  it("does not take a voice tag for an edit, and reads the cues of one line together", () => {
    const rows = [
      { at: 0, duration: 2, spoken_text: "[轻声]他走了。" },
      { at: 2, duration: 2, text: "**她**[停顿]没有回头" },
      { at: 4.5, duration: 4, text: "他推开门，看见一封信" },
      { at: 9, duration: 4, text: "他推开门，看见一把钥匙" }
    ];
    const cue = (start: number, end: number, text: string, style = "narration") => ({ start, end, text, style });
    expect(unvoicedNarration({ audio: { narration: rows }, subtitles: [
      cue(0, 2, "他走了。"), cue(2, 4, "她没有回头"), cue(4.5, 6, "他推开门"), cue(6, 8.5, "看见一封信"),
      cue(9, 10.5, "他推开门"), cue(10.5, 13, "看见一封信"), cue(4.6, 5, "谁？", "dialogue")
    ] })).toEqual([3]);
  });

  it("projects full-mode narration onto the identical source clock", () => {
    const projection = projectVideoNarrative({
      editMode: "full",
      narration: [{ start: 2, end: 7, narration: "这一段使用原片时间。" }]
    });
    expect(projection.segments).toEqual([expect.objectContaining({
      index: 0,
      kind: "narration",
      output: { start: 2, end: 7 },
      sourceRanges: [{ start: 2, end: 7 }],
      sourceMapping: "identity"
    })]);
    expect(projection.authoredClock).toBe("source");
  });

  it("maps one output segment across multiple validated clips without claiming continuity", () => {
    const projection = projectVideoNarrative({
      editMode: "cut",
      narration: [{ start: 4, end: 8, narration: "跨过一个剪辑点。" }],
      validatedClips: { clips: [
        { source_id: "episode-a", source_start: 100, source_end: 106, output_start: 0, output_end: 6 },
        { source_id: "episode-b", source_start: 20, source_end: 26, output_start: 6, output_end: 12 }
      ] }
    });
    expect(projection.segments[0]?.sourceRanges).toEqual([
      { start: 104, end: 106, sourceId: "episode-a", sourcePath: undefined },
      { start: 20, end: 22, sourceId: "episode-b", sourcePath: undefined }
    ]);
    expect(projection.segments[0]?.sourceMapping).toBe("validated-clips");
    expect(projection.authoredClock).toBe("output");
  });

  it("withholds source ranges when validated clips are ambiguous or do not cover the whole output segment", () => {
    const overlap = projectVideoNarrative({
      editMode: "cut",
      narration: [{ start: 1, end: 4, narration: "不能假定位。" }],
      validatedClips: { clips: [
        { source_start: 10, source_end: 13, output_start: 0, output_end: 3 },
        { source_start: 20, source_end: 23, output_start: 2, output_end: 5 }
      ] }
    });
    expect(overlap.segments[0]).toMatchObject({ sourceRanges: [], sourceMapping: "unavailable" });
    expect(overlap.warnings).toContain("invalid-clip-map");

    const gap = projectVideoNarrative({
      editMode: "cut",
      narration: [{ start: 1, end: 5, narration: "中间没有映射。" }],
      validatedClips: { clips: [
        { source_start: 10, source_end: 12, output_start: 0, output_end: 2 },
        { source_start: 20, source_end: 22, output_start: 4, output_end: 6 }
      ] }
    });
    expect(gap.segments[0]).toMatchObject({ sourceRanges: [], sourceMapping: "unavailable" });
  });

  it("only projects explicitly authored original-audio beats", () => {
    const projection = projectVideoNarrative({
      editMode: "cut",
      visualAudioBoard: { items: [
        { beat_id: "b1", source_id: "ep-3", source_start: 1292, source_end: 1305.24, output_start: 9.206, output_end: 22.446, audio_owner: "original_dialogue", original_audio_anchor: "完整保留这句对白", narration_job: "none" },
        { beat_id: "b2", output_start: 23, output_end: 25, audio_owner: "silence", narration_job: "none" },
        { beat_id: "b3", output_start: 25, output_end: 28, audio_owner: "narration" }
      ] }
    });
    expect(projection.segments).toEqual([expect.objectContaining({
      id: "original-1",
      kind: "original",
      text: "完整保留这句对白",
      sourceRanges: [{ start: 1292, end: 1305.24, sourceId: "ep-3", sourcePath: undefined }],
      sourceMapping: "explicit-board",
      audioOwner: "original_dialogue"
    })]);
    expect(projection.facts.originalCount).toBe(1);
  });

  it("uses explicit cut output time for original audio and does not fall back to source time", () => {
    const missingOutput = projectVideoNarrative({
      editMode: "cut",
      visualAudioBoard: { items: [{ source_start: 50, source_end: 55, audio_owner: "ambience" }] }
    });
    expect(missingOutput.segments).toEqual([]);
    expect(missingOutput.warnings).toContain("invalid-original-audio-beat");

    const full = projectVideoNarrative({
      editMode: "full",
      visualAudioBoard: { items: [{ source_start: 50, source_end: 55, audio_owner: "ambience" }] }
    });
    expect(full.segments[0]).toMatchObject({ output: { start: 50, end: 55 }, sourceMapping: "explicit-board" });
  });

  it("projects only explicit creative decisions and bounded valid narration", () => {
    const projection = projectVideoNarrative({
      editMode: "full",
      storyPlan: {
        director_intent: { viewer_promise: "看懂关系变化", dramatic_question: "她为什么回来？", pov: "跟随主角" },
        chosen_hypothesis: "h2",
        hypotheses: [{ id: "h1", spine: "未采用" }, { id: "h2", spine: "从误会走向确认" }]
      },
      narration: [
        { start: 0, end: 4, narration: "有效段落。" },
        { start: 4, end: 4, narration: "零长度" },
        { start: 5, end: 7, narration: "" }
      ]
    });
    expect(projection.creative).toMatchObject({
      viewerPromise: "看懂关系变化",
      dramaticQuestion: "她为什么回来？",
      pov: "跟随主角",
      spine: "从误会走向确认"
    });
    expect(projection.facts).toEqual({ narrationCount: 1, originalCount: 0, mappedNarrationCount: 1, outputExtent: { start: 0, end: 4 } });
    expect(projection.warnings).toEqual(["invalid-narration"]);
  });

  it("marks an unproven authored clock and source mapping unavailable", () => {
    const projection = projectVideoNarrative({
      narration: [{ start: 3, end: 6, narration: "时间存在，但时钟来源未知。" }]
    });
    expect(projection.authoredClock).toBe("unknown");
    expect(projection.segments[0]).toMatchObject({
      output: { start: 3, end: 6 },
      sourceRanges: [],
      sourceMapping: "unavailable"
    });
  });

  it("projects Video Recap 0.8.0 timeline.json v3 clips, narration, keep_windows, and source paths", () => {
    const projection = projectVideoNarrative({
      resolveSourcePath: (raw) => raw === "../sources/ep1.mp4" ? "video-recaps/demo/sources/ep1.mp4" : raw,
      timeline: {
        schema_version: 3,
        meta: { title: "雨夜复盘" },
        sources: { s1: "../sources/ep1.mp4", s2: "sources/ep2.mp4" },
        video: [
          { id: "v1", source: "s1", in: 10, out: 16, audio: "keep", keep_windows: [[12, 14]] },
          { id: "v2", source: "s2", in: 30, out: 35, audio: "mute" }
        ],
        audio: {
          narration: [
            { id: "n1", at: 0.5, duration: 1.5, text: "开场立钩子" },
            { id: "n2", at: 5, text: "跨镜头解说" }
          ]
        },
        subtitles: [
          { start: 0.5, end: 2.0, text: "开场立钩子", style: "narration" },
          { start: 5.0, end: 8.0, text: "跨镜头解说", style: "narration" }
        ]
      }
    });
    expect(projection.authoredClock).toBe("output");
    expect(projection.clips).toEqual([
      {
        id: "v1",
        sourceId: "s1",
        sourcePath: "video-recaps/demo/sources/ep1.mp4",
        source: { start: 10, end: 16, sourceId: "s1", sourcePath: "video-recaps/demo/sources/ep1.mp4" },
        output: { start: 0, end: 6 }
      },
      {
        id: "v2",
        sourceId: "s2",
        sourcePath: "sources/ep2.mp4",
        source: { start: 30, end: 35, sourceId: "s2", sourcePath: "sources/ep2.mp4" },
        output: { start: 6, end: 11 }
      }
    ]);
    expect(projection.segments).toEqual([
      expect.objectContaining({
        id: "n1",
        kind: "narration",
        text: "开场立钩子",
        output: { start: 0.5, end: 2 },
        sourceRanges: [{ start: 10.5, end: 12, sourceId: "s1", sourcePath: "video-recaps/demo/sources/ep1.mp4" }],
        sourceMapping: "timeline-v3"
      }),
      expect.objectContaining({
        id: "original-1",
        kind: "original",
        output: { start: 2, end: 4 },
        sourceRanges: [{ start: 12, end: 14, sourceId: "s1", sourcePath: "video-recaps/demo/sources/ep1.mp4" }],
        sourceMapping: "timeline-v3",
        beatId: "v1",
        audioOwner: "original_dialogue"
      }),
      expect.objectContaining({
        id: "n2",
        kind: "narration",
        text: "跨镜头解说",
        output: { start: 5, end: 8 },
        sourceRanges: [
          { start: 15, end: 16, sourceId: "s1", sourcePath: "video-recaps/demo/sources/ep1.mp4" },
          { start: 30, end: 32, sourceId: "s2", sourcePath: "sources/ep2.mp4" }
        ],
        sourceMapping: "timeline-v3"
      })
    ]);
    expect(projection.facts).toEqual({
      narrationCount: 2,
      originalCount: 1,
      mappedNarrationCount: 2,
      outputExtent: { start: 0, end: 11 }
    });
  });

  it("supports >200-cut timeline.json v3 recaps and preserves pre-TTS draft narration entries without duration", () => {
    const video = Array.from({ length: 260 }, (_, idx) => ({
      id: `v${String(idx + 1)}`,
      source: "s1",
      in: idx * 2,
      out: idx * 2 + 1.5
    }));
    const projection = projectVideoNarrative({
      timeline: {
        schema_version: 3,
        sources: { s1: "sources/ep1.mp4" },
        video,
        audio: {
          narration: [
            { id: "n1", at: 0.5, text: "第一段尚未配音的草稿旁白" },
            { id: "n2", at: 4.0, duration: null, end: null, text: "第二段草稿旁白" }
          ]
        }
      }
    });
    expect(projection.warnings).toEqual([]);
    expect(projection.clips).toHaveLength(260);
    expect(projection.clips?.[259]).toMatchObject({
      id: "v260",
      output: { start: 388.5, end: 390 }
    });
    expect(projection.facts.narrationCount).toBe(2);
    expect(projection.segments).toEqual([
      expect.objectContaining({
        id: "n1",
        text: "第一段尚未配音的草稿旁白",
        output: { start: 0.5, end: 3.2 },
        sourceMapping: "timeline-v3"
      }),
      expect.objectContaining({
        id: "n2",
        text: "第二段草稿旁白",
        output: { start: 4.0, end: 5.6 },
        sourceMapping: "timeline-v3"
      })
    ]);
  });
});
