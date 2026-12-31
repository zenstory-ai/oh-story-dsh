import { basename, extname, posix } from "node:path";
import { VIDEO_DIRECTORY } from "./creative-paths.js";
import type { HostText } from "./host-text.js";
import { compareVideoNames, isEditorDraftMedia, isVideoBackup, isVideoNote, sharesVideoPass, videoRecordName, videoRecordSuffix } from "./video-files.js";
import { holdsTimelineSubtitles, projectVideoNarrative, unvoicedNarration, type VideoNarrativeProjection, type VideoTimelineClip } from "./video-narrative.js";

export { VIDEO_DIRECTORY };
export type {
  VideoCreativeSummary,
  VideoNarrativeKind,
  VideoNarrativeProjection,
  VideoNarrativeSegment,
  VideoTimelineClip,
  VideoTimeRange
} from "./video-narrative.js";

export interface VideoWorkspaceFile {
  readonly path: string;
  readonly bytes: number;
  readonly version: string;
  readonly kind: "text" | "media";
  readonly mimeType?: string | undefined;
  /** Last change in ms, when this host can see the file; DSH's filesystem reports none. */
  readonly modified?: number | undefined;
}

/** The workbench's own words in both languages, or a report's or a file name's as they are. */
export type VideoText = string | HostText;

export interface VideoPreviewAsset {
  readonly role: "source" | "edited" | "final";
  readonly label: VideoText;
  readonly path: string;
  readonly bytes: number;
  readonly version: string;
  readonly mimeType: string;
  /** Distinguishes Video Recap 0.8.0 `preview.mp4` ("preview") from legacy `edited_source.mp4` ("edited"). */
  readonly editedKind?: "preview" | "edited" | undefined;
}

export interface VideoArtifactSummary {
  readonly label: VideoText;
  readonly path: string;
  readonly version: string;
  readonly kind: "plan" | "script" | "subtitle" | "quality" | "manifest";
}

export type VideoCheckItemStatus = "pass" | "warn" | "fail" | "skip";

export interface VideoQualityCheckItem {
  readonly key: string;
  readonly label: VideoText;
  readonly status: VideoCheckItemStatus;
  /** The conclusion in the creator's words. */
  readonly detail: VideoText;
  /** What `check.py` wrote, for 技术详情. */
  readonly technical?: string | undefined;
}

export interface VideoQualityReviewHint {
  readonly check: string;
  readonly code: string;
  readonly label: VideoText;
  readonly message: VideoText;
  readonly severity: "warn" | "fail";
  readonly timestamp?: number | undefined;
  readonly endTimestamp?: number | undefined;
  /** What `check.py` wrote, when the message is not already that. */
  readonly technical?: string | undefined;
}

export interface VideoQualityCheckSummary {
  readonly ok: boolean;
  readonly status: "pass" | "warn" | "fail";
  readonly summary: VideoText;
  readonly checks: readonly VideoQualityCheckItem[];
  readonly reviewHints: readonly VideoQualityReviewHint[];
  readonly media?: string | undefined;
  readonly mediaRole?: "final" | "edited" | undefined;
  /**
   * Whether the report describes an earlier film than the one shown. Absent when neither the
   * report nor the files say, so the Studio falls back to what it saw change.
   */
  readonly stale?: boolean | undefined;
  readonly path?: string | undefined;
  readonly version?: string | undefined;
}

/** The subtitles of the film shown: its own file, or the lines its timeline burned in. */
export interface VideoSubtitleSource {
  readonly path: string;
  readonly version: string;
  readonly from: "file" | "timeline";
}

export interface VideoProjectSummary {
  readonly id: string;
  readonly root: string;
  readonly title: string;
  readonly state: "not-started" | "working" | "waiting" | "ready";
  readonly stage: string;
  readonly stageLabel: VideoText;
  readonly nextArtifact?: string | undefined;
  readonly editedKind?: "preview" | "edited" | undefined;
  readonly previews: readonly VideoPreviewAsset[];
  readonly artifacts: readonly VideoArtifactSummary[];
  readonly narrative?: VideoNarrativeProjection | undefined;
  readonly qualityCheck?: VideoQualityCheckSummary | undefined;
  readonly narrationPath?: string | undefined;
  readonly narrationVersion?: string | undefined;
  readonly timelinePath?: string | undefined;
  readonly timelineVersion?: string | undefined;
  readonly subtitle?: VideoSubtitleSource | undefined;
  /** Narration rows of the timeline edited after the film shown was made, so its voice still says the old words. */
  readonly unvoiced?: readonly number[] | undefined;
}

/** A parsed `timeline*.json` or `check*.json`. */
export interface VideoRecord {
  readonly path: string;
  readonly value: unknown;
}

const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".mkv", ".webm"]);
const SUBTITLE_EXTENSIONS = new Set([".srt", ".ass"]);
const SKIPPED_DIRECTORIES = new Set(["frames", "tts_segments", "asr_chunks", "chunks", "cache", "tmp", ".subtitle_measure"]);
const VISIBLE_TEXT_FILES = new Set([
  "project.json",
  // Video Recap 0.8.0 creative Markdown workspace + timeline v3 + check.json v1 + video-reference
  "BRIEF.md",
  "MEDIA_NOTES.md",
  "EDIT_PLAN.md",
  "PROMO.md",
  "STORYBOARD.md",
  "SCRIPT.md",
  "REFERENCE_NOTES.md",
  "reference_metrics.json",
  "check.json",
  "probe.json",
  "transcript.json",
  "measure.json",
  "plan.json",
  // Legacy pre-0.8.0 artifacts (kept read-compatible for existing projects)
  "recap_run_manifest.json",
  "recap_phase.json",
  "agent_narration_brief.md",
  "recap_story_plan.json",
  "production_reference.json",
  "reference_measurements.json",
  "reference_breakdown.json",
  "visual_audio_board.json",
  "clip_plan.json",
  "clip_plan_validated.json",
  "narration.json",
  "narration_lint.json",
  "packaging_plan.json",
  "promo_copy.json",
  "sfx_plan.json",
  "original_subtitles.json",
  "tts_meta.json",
  "timeline.json",
  "assembly_manifest.json",
  "assembly_qc.json",
  "final_qc.json",
  "final_qc.md",
  "shot_review.json",
  "delivery_qc.json",
  "cut_delivery_qc.json",
  "recap_project.json",
  "resource_lock.json",
  "subtitles.srt",
  "subtitles.ass"
]);

const ARTIFACT_META: Readonly<Record<string, { readonly label: HostText; readonly kind: VideoArtifactSummary["kind"] }>> = {
  "BRIEF.md": { label: { en: "Brief and aspect ratio", zh: "需求与画幅" }, kind: "plan" },
  "MEDIA_NOTES.md": { label: { en: "Footage notes", zh: "素材笔记" }, kind: "plan" },
  "EDIT_PLAN.md": { label: { en: "Edit and narration plan", zh: "剪辑与旁白方案" }, kind: "script" },
  "PROMO.md": { label: { en: "Promo copy", zh: "宣发文案" }, kind: "plan" },
  "STORYBOARD.md": { label: { en: "Storyboard", zh: "分镜脚本" }, kind: "plan" },
  "SCRIPT.md": { label: { en: "Narration outline", zh: "解说脚本" }, kind: "script" },
  "REFERENCE_NOTES.md": { label: { en: "Reference notes", zh: "参考笔记" }, kind: "plan" },
  "reference_metrics.json": { label: { en: "Reference metrics", zh: "参考指标" }, kind: "quality" },
  "check.json": { label: { en: "Final cut check", zh: "成片体检" }, kind: "quality" },
  "probe.json": { label: { en: "Media probe", zh: "媒体探测" }, kind: "manifest" },
  "transcript.json": { label: { en: "Original audio transcript", zh: "原声转写" }, kind: "subtitle" },
  "measure.json": { label: { en: "Voice-over timing", zh: "配音实测" }, kind: "quality" },
  "plan.json": { label: { en: "Shot matching report", zh: "配镜报告" }, kind: "quality" },
  "recap_run_manifest.json": { label: { en: "Run manifest", zh: "运行清单" }, kind: "manifest" },
  "recap_phase.json": { label: { en: "Stage log", zh: "阶段账本" }, kind: "manifest" },
  "agent_narration_brief.md": { label: { en: "Narration brief", zh: "解说 Brief" }, kind: "plan" },
  "recap_story_plan.json": { label: { en: "Story plan", zh: "故事方案" }, kind: "plan" },
  "production_reference.json": { label: { en: "Production reference", zh: "制作参考" }, kind: "plan" },
  "reference_measurements.json": { label: { en: "Reference measurements", zh: "参考测量" }, kind: "quality" },
  "reference_breakdown.json": { label: { en: "Reference breakdown", zh: "参考拆解" }, kind: "plan" },
  "visual_audio_board.json": { label: { en: "Picture and sound plan", zh: "音画方案" }, kind: "plan" },
  "clip_plan.json": { label: { en: "Clip plan", zh: "剪辑计划" }, kind: "plan" },
  "clip_plan_validated.json": { label: { en: "Checked clip plan", zh: "已校验剪辑计划" }, kind: "plan" },
  "narration.json": { label: { en: "Narration", zh: "解说词" }, kind: "script" },
  "narration_lint.json": { label: { en: "Narration check", zh: "解说词校验" }, kind: "quality" },
  "packaging_plan.json": { label: { en: "Packaging plan", zh: "包装方案" }, kind: "plan" },
  "promo_copy.json": { label: { en: "Promo copy", zh: "宣发文案" }, kind: "plan" },
  "sfx_plan.json": { label: { en: "Sound effects plan", zh: "音效方案" }, kind: "plan" },
  "original_subtitles.json": { label: { en: "Original audio subtitles", zh: "原声字幕" }, kind: "subtitle" },
  "timeline.json": { label: { en: "Final cut timeline", zh: "成片时间线" }, kind: "plan" },
  "assembly_manifest.json": { label: { en: "Assembly manifest", zh: "合成清单" }, kind: "manifest" },
  "assembly_qc.json": { label: { en: "Assembly check", zh: "合成质检" }, kind: "quality" },
  "final_qc.json": { label: { en: "Final check", zh: "最终质检" }, kind: "quality" },
  "final_qc.md": { label: { en: "Final check report", zh: "最终质检报告" }, kind: "quality" },
  "shot_review.json": { label: { en: "Shot review", zh: "镜头复核" }, kind: "quality" },
  "delivery_qc.json": { label: { en: "Delivery check", zh: "交付质检" }, kind: "quality" },
  "cut_delivery_qc.json": { label: { en: "Edited video check", zh: "剪后片质检" }, kind: "quality" },
  "recap_project.json": { label: { en: "Project binding", zh: "项目绑定" }, kind: "manifest" },
  "resource_lock.json": { label: { en: "Resource lock", zh: "资源锁定" }, kind: "manifest" },
  "subtitles.srt": { label: { en: "SRT subtitles", zh: "SRT 字幕" }, kind: "subtitle" },
  "subtitles.ass": { label: { en: "ASS subtitles", zh: "ASS 字幕" }, kind: "subtitle" }
};

const CHECK_LABELS: Readonly<Record<string, HostText>> = {
  container_valid: { en: "File format", zh: "容器格式" },
  decode_integrity: { en: "Playback integrity", zh: "解码完整性" },
  geometry_and_cfr: { en: "Frame size and frame rate", zh: "画幅与帧率" },
  av_sync: { en: "Picture and sound sync", zh: "音画同步" },
  audio_health: { en: "Loudness and audio edges", zh: "音频响度与边缘" },
  visual_health: { en: "Black screens and freezes", zh: "画面黑屏与定格" },
  subtitle_and_timing: { en: "Subtitle and narration timing", zh: "字幕与旁白时序" }
};

const REVIEW_HINT_LABELS: Readonly<Record<string, HostText>> = {
  black_span: { en: "Black screen", zh: "黑屏片段" },
  freeze_span: { en: "Frozen picture", zh: "画面定格" },
  dead_air: { en: "Long silence", zh: "长时间静音" },
  near_silent_audio: { en: "Overall volume too low", zh: "整体音量过低" },
  edge_speech_truncation: { en: "Speech cut off at an edit", zh: "切点人声截断" },
  narration_bed_audio_leak: { en: "Original audio left under the narration", zh: "旁白底噪残留" },
  flash_sliver: { en: "Very short flash clip", zh: "极短闪帧" },
  rendered_flash: { en: "Flash frame at an edit", zh: "成片切点闪帧" },
  rendered_cut_offset: { en: "Edit point has shifted", zh: "成片切点偏移" },
  residual_cut_bleed: { en: "Leftover frame at an edit", zh: "切点残帧串入" },
  dark_head_frames: { en: "Dark frames at the start", zh: "片头偏暗帧" },
  dark_tail_frames: { en: "Dark frames at the end", zh: "片尾偏暗帧" },
  unfocused_portrait_cover: { en: "No focus set for the vertical crop", zh: "竖屏裁切未设焦点" },
  same_source_framing_jump: { en: "Framing jumps within the same source", zh: "同源镜头景别跳变" },
  promo_quote_mismatch: { en: "Promo quote does not match", zh: "宣发金句未对齐" },
  promo_timestamp_out_of_range: { en: "Promo timestamp out of range", zh: "宣发时间戳越界" },
  subtitle_overlap: { en: "Subtitles overlap", zh: "字幕重叠" },
  subtitle_exceeds_two_lines: { en: "Subtitle longer than two lines", zh: "字幕超过两行" },
  narration_overlap: { en: "Narration overlaps", zh: "旁白重叠" },
  subtitle_past_video_end: { en: "Subtitle runs past the end", zh: "字幕超出片尾" },
  opening_immediate_repeat: { en: "The opening repeats right away", zh: "片头紧接着重播" },
  cold_open_body_hollow: { en: "The cold open is missing from the main part", zh: "正文缺少冷开场片段" },
  subtitle_long_gap: { en: "Long stretch without subtitles", zh: "长时间没有字幕" },
  subtitle_tail_truncated: { en: "The last subtitle may be cut off", zh: "末句字幕疑似截断" },
  flash_frame_short_clip: { en: "The shot is so short that it looks like a flash", zh: "镜头过短，像闪了一下" },
  flash_frame_axa: { en: "The picture flashes back for a moment", zh: "画面闪回了一下" },
  outro_abrupt_speech_cut: { en: "The ending cuts off mid-sentence", zh: "片尾话没说完" },
  subtitle_offset_or_bleed: { en: "Subtitles do not match the sound", zh: "字幕和声音没对上" },
  black_letterbox_bars: { en: "Black bars at the top and bottom", zh: "画面上下有黑边" },
  black_pillarbox_bars: { en: "Black bars on the left and right", zh: "画面左右有黑边" },
  cut_half_face: { en: "Half of a face is cut off", zh: "人脸被切掉一半" },
  talking_face_under_muted_or_narration: { en: "Someone is speaking on screen but cannot be heard", zh: "画面里的人在说话，却听不到原声" },
  portrait_cropped_out_face: { en: "The vertical crop cuts out the face", zh: "竖屏裁切把人脸裁掉了" },
  empty_face_frame: { en: "Nobody is in the picture", zh: "画面里没有人物" },
  cover_candidate_offcenter_or_cropped: { en: "The person on the cover is off center or cropped", zh: "封面人物偏离中心或被裁切" },
  cover_candidate_low_quality: { en: "The cover picture is not clear enough", zh: "封面画面不够清楚" },
  luma_jump: { en: "Sudden change in brightness", zh: "前后画面亮度突变" },
  shaky_or_whip_pan: { en: "Shaky or whipping camera", zh: "画面晃动或甩动" }
};

/** `audio_qa_ready` announces an exported file; upstream leaves it out of the status as well. */
const INFORMATIONAL_HINTS = new Set(["audio_qa_ready"]);

export function videoProjectRoot(path: string): string | undefined {
  const parts = path.split("/");
  const name = parts[1];
  if (parts[0] !== VIDEO_DIRECTORY || name === undefined || name === "" || name === "." || name === ".." || name.startsWith(".") || name.includes("\\") || name.length > 128) return undefined;
  return `${VIDEO_DIRECTORY}/${name}`;
}

export function skipVideoDirectory(path: string): boolean {
  const parts = path.split("/");
  return parts[0] === VIDEO_DIRECTORY && parts.length >= 3 && SKIPPED_DIRECTORIES.has(parts.at(-1) ?? "");
}

export function visibleVideoPath(path: string): boolean {
  const root = videoProjectRoot(path);
  if (root === undefined || path === root || isEditorDraftMedia(path)) return false;
  const name = basename(path);
  const extension = extname(name).toLocaleLowerCase();
  if (VISIBLE_TEXT_FILES.has(videoRecordName(name)) || isVideoNote(path.slice(root.length + 1)) || SUBTITLE_EXTENSIONS.has(extension)) return true;
  if (!VIDEO_EXTENSIONS.has(extension)) return false;
  return path.startsWith(`${root}/sources/`)
    || path.startsWith(`${root}/outputs/`)
    || path.startsWith(`${root}/work/out/`)
    || path.startsWith(`${root}/out/`)
    || name === "edited_source.mp4"
    || name === "preview.mp4"
    || name === "final.mp4"
    || /^recap_.+\.(?:mp4|mov|webm)$/iu.test(name);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function markdownHeading(content: string | undefined): string | undefined {
  if (content === undefined) return undefined;
  const line = content.split(/\r?\n/u).find((row) => /^#\s+/u.test(row));
  const cleaned = line?.replace(/^#\s+/u, "").trim();
  return cleaned === undefined || cleaned === "" ? undefined : cleaned;
}

function referencedMedia(files: readonly VideoWorkspaceFile[], value: unknown): VideoWorkspaceFile | undefined {
  const raw = text(value)?.replaceAll("\\", "/");
  if (raw === undefined) return undefined;
  const normalized = raw.replace(/^(?:\.\.\/)+/u, "").replace(/^\.\//u, "");
  const direct = files.find((file) =>
    file.path === raw
    || file.path === normalized
    || raw.endsWith(`/${file.path}`)
    || file.path.endsWith(`/${normalized}`)
  );
  if (direct !== undefined) return direct;
  const name = raw.split("/").at(-1);
  const matching = files.filter((file) => file.path.split("/").at(-1) === name);
  return matching.length === 1 ? matching[0] : undefined;
}

// A QC timestamp is specific to one output. Do not substitute another directory's namesake.
function checkedMedia(files: readonly VideoWorkspaceFile[], root: string, reportPath: string | undefined, raw: string, workspaceRoot: string | undefined) {
  const normalized = raw.replaceAll("\\", "/");
  const path = posix.normalize(normalized);
  if (posix.isAbsolute(path) || /^[a-z]:\//iu.test(path)) {
    if (workspaceRoot === undefined) return undefined;
    const base = workspaceRoot.replaceAll("\\", "/");
    return files.find((file) => path === posix.join(base, file.path));
  }
  if (reportPath !== undefined) {
    const target = posix.join(posix.dirname(reportPath), normalized);
    const adjacent = files.find((file) => file.path === target);
    if (adjacent !== undefined) return adjacent;
  }
  if (normalized.startsWith("./") || normalized.startsWith("../")) return undefined;
  if (!normalized.includes("/")) {
    const matches = files.filter((file) => file.path.endsWith(`/${path}`));
    return matches.length === 1 ? matches[0] : undefined;
  }
  return files.find((file) => file.path === path)
    ?? files.find((file) => file.path === `${root}/${path}`);
}

function previewAsset(
  file: VideoWorkspaceFile,
  role: VideoPreviewAsset["role"],
  label: HostText,
  editedKind?: "preview" | "edited"
): VideoPreviewAsset | undefined {
  return file.kind === "media" && file.mimeType?.startsWith("video/") === true
    ? {
        role,
        label,
        path: file.path,
        bytes: file.bytes,
        version: file.version,
        mimeType: file.mimeType,
        ...(editedKind === undefined ? {} : { editedKind })
      }
    : undefined;
}

function tenths(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function counted(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function normalizeCheckStatus(value: unknown): VideoCheckItemStatus {
  return value === "pass" || value === "warn" || value === "fail" || value === "skip" ? value : "skip";
}

const CHINESE = /\p{Script=Han}/u;

const NEEDS_A_LOOK: HostText = { en: "Needs a look", zh: "需要看一下" };

/** What one check found, in the creator's words; `check.py` writes measurements and ffmpeg terms. */
function checkConclusion(key: string, status: VideoCheckItemStatus, evidence: Record<string, unknown> | undefined, raw: string): VideoText {
  if (status === "skip") {
    return key === "audio_health" && /intentionally silent/iu.test(raw)
      ? { en: "This film is meant to have no sound", zh: "这条片子按计划没有声音" }
      : { en: "This was not checked", zh: "这一项没有检查" };
  }
  if (CHINESE.test(raw)) return raw;
  const failed = status === "fail";
  const count = (value: unknown): number => Array.isArray(value) ? value.length : 0;
  switch (key) {
    case "container_valid":
      return failed ? { en: "The video file is incomplete and may not open", zh: "视频文件不完整，可能打不开" }
        : { en: "The file is complete and can be played", zh: "文件完整，可以播放" };
    case "decode_integrity":
      return failed ? { en: "Some frames at the start or end cannot be read. Export the film again", zh: "片头或片尾有画面读不出来，需要重新导出" }
        : { en: "The start and the end play normally", zh: "片头和片尾都能正常播放" };
    case "geometry_and_cfr": {
      if (failed) return { en: "The frame size or smoothness differs from the plan", zh: "画面尺寸或流畅度和计划的不一样" };
      const [width, height, fps] = [finiteNumber(evidence?.width), finiteNumber(evidence?.height), finiteNumber(evidence?.fps)];
      if (width === undefined || height === undefined) return { en: "The frame size matches the plan", zh: "画面尺寸和计划一致" };
      const size = `${String(width)}×${String(height)}`;
      if (fps === undefined) return { en: `Frame size ${size}`, zh: `画面 ${size}` };
      const rate = String(Math.round(fps * 100) / 100);
      return { en: `Frame size ${size}, ${rate} frames per second`, zh: `画面 ${size}，每秒 ${rate} 帧` };
    }
    case "av_sync": {
      if (failed) return { en: "The length of the picture, the sound and the plan differ, so they may be out of sync", zh: "画面、声音和计划的长度对不上，可能声画不同步" };
      const duration = finiteNumber(evidence?.duration_s);
      return duration === undefined ? { en: "Picture and sound have the same length", zh: "画面和声音长度一致" }
        : { en: `Picture and sound have the same length (${tenths(duration)} s)`, zh: `画面和声音长度一致（${tenths(duration)} 秒）` };
    }
    case "audio_health":
      if (failed) {
        return /stream is missing/iu.test(raw) ? { en: "The film has no sound", zh: "成片里没有声音" }
          : /silent|unmeasurable/iu.test(raw) ? { en: "The whole film is silent", zh: "整片听不到声音" }
            : /clipping/iu.test(raw) ? { en: "The sound is too loud and distorts", zh: "声音太大，会破音" }
              : { en: "There is a problem with the sound", zh: "声音有问题" };
      }
      return status === "warn" ? { en: "The sound needs a listen in a few places", zh: "有几处声音需要听一下" }
        : { en: "The volume is right", zh: "声音大小合适" };
    case "visual_health": {
      const [black, freeze] = [count(evidence?.black_spans), count(evidence?.freeze_spans)];
      const found: HostText[] = [
        ...black > 0 ? [{ en: counted(black, "black screen", "black screens"), zh: `${String(black)} 处黑屏` }] : [],
        ...freeze > 0 ? [{ en: counted(freeze, "frozen picture", "frozen pictures"), zh: `${String(freeze)} 处画面不动` }] : []
      ];
      if (found.length > 0) return { en: `Found ${found.map(({ en }) => en).join(" and ")}`, zh: `发现 ${found.map(({ zh }) => zh).join("、")}` };
      return status === "pass" ? { en: "No black screens or frozen pictures", zh: "没有黑屏或卡住的画面" }
        : { en: "The picture needs a look in a few places", zh: "有几处画面需要看一下" };
    }
    case "subtitle_and_timing":
      return failed ? { en: "Subtitles or narration have conflicting times", zh: "字幕或解说的时间有冲突" }
        : status === "warn" ? { en: "The subtitles or narration need a look in a few places", zh: "有几处字幕或解说需要看一下" }
          : { en: "Subtitles and narration do not overlap", zh: "字幕和解说没有互相重叠" };
    default:
      return failed ? { en: "Failed", zh: "没有通过" } : status === "warn" ? NEEDS_A_LOOK : { en: "Passed", zh: "通过" };
  }
}

function reviewHintMessage(code: string, hint: Record<string, unknown>, timestamp?: number, endTimestamp?: number): VideoText {
  const explicit = text(hint.detail);
  if (explicit !== undefined && CHINESE.test(explicit)) return explicit;
  const span = timestamp === undefined || endTimestamp === undefined ? undefined
    : { en: `${tenths(timestamp)}–${tenths(endTimestamp)} s`, zh: `${tenths(timestamp)} 秒–${tenths(endTimestamp)} 秒`, length: tenths(finiteNumber(hint.duration) ?? (endTimestamp - timestamp)) };
  switch (code) {
    case "black_span":
      return span === undefined ? { en: "Black screen found", zh: "检测到黑屏片段" }
        : { en: `${span.en}: black screen (${span.length} s)`, zh: `${span.zh} 检测到黑屏（${span.length} 秒）` };
    case "freeze_span":
      return span === undefined ? { en: "Frozen picture found", zh: "检测到画面定格" }
        : { en: `${span.en}: frozen picture (${span.length} s)`, zh: `${span.zh} 检测到画面定格（${span.length} 秒）` };
    case "edge_speech_truncation": {
      const clipId = text(hint.clip_id);
      const out = hint.edge === "out";
      return {
        en: `${clipId ?? "This clip"} may cut into speech at its ${out ? "end" : "start"}`,
        zh: `${clipId ?? "镜头"}${out ? "出点" : "入点"}疑似切到人声`
      };
    }
    case "narration_bed_audio_leak": {
      const clipId = text(hint.clip_id);
      const tail = finiteNumber(hint.tail_s);
      return {
        en: `${clipId ?? "This clip"} still has original audio after the narration ends${tail === undefined ? "" : ` (${tenths(tail)} s)`}`,
        zh: `${clipId ?? "镜头"}在旁白结束后仍有原声残留${tail === undefined ? "" : `（${tenths(tail)} 秒）`}`
      };
    }
    case "flash_sliver": {
      const clipId = text(hint.id) ?? text(hint.clip_id);
      const duration = finiteNumber(hint.duration_s);
      return {
        en: `${clipId ?? "This clip"} is too short${duration === undefined ? "" : ` (${tenths(duration)} s)`}`,
        zh: `${clipId ?? "镜头"}时长过短${duration === undefined ? "" : `（${tenths(duration)} 秒）`}`
      };
    }
    case "dead_air": {
      // `spans_s` holds how long each silence lasts; the report does not say where it is.
      const spans = Array.isArray(hint.spans_s) ? hint.spans_s.flatMap((length) => finiteNumber(length) ?? []) : [];
      if (spans.length === 0) return { en: "Part of the film has no sound. The report does not say at which second", zh: "有一段时间没有声音，报告没有写是第几秒" };
      const longest = tenths(Math.max(...spans));
      return {
        en: spans.length === 1 ? `1 place has no sound, for about ${longest} s. The report does not say at which second`
          : `${String(spans.length)} places have no sound, the longest for about ${longest} s. The report does not say at which second`,
        zh: `有 ${String(spans.length)} 处没有声音，${spans.length === 1 ? "长约" : "最长约"} ${longest} 秒，报告没有写是第几秒`
      };
    }
    case "subtitle_long_gap":
      return span === undefined ? { en: "A long stretch has no subtitles", zh: "有一长段没有字幕" }
        : { en: `${span.en}: no subtitles`, zh: `${span.zh} 没有字幕` };
    default: {
      const label = REVIEW_HINT_LABELS[code] ?? { en: "One place needs a look", zh: "有一处需要看一下" };
      return timestamp === undefined ? label : { en: `${tenths(timestamp)} s: ${label.en}`, zh: `${tenths(timestamp)} 秒 ${label.zh}` };
    }
  }
}

function checkSummary(status: VideoQualityCheckSummary["status"], checks: readonly VideoQualityCheckItem[], hints: number): HostText {
  const withStatus = (wanted: VideoCheckItemStatus): number => checks.filter((item) => item.status === wanted).length;
  if (status === "fail") {
    const failed = Math.max(1, withStatus("fail"));
    return { en: `Check not passed (${counted(failed, "item", "items")} failed)`, zh: `体检未通过（${String(failed)} 项失败）` };
  }
  if (status === "warn") {
    const places = hints > 0 ? hints : withStatus("warn");
    return { en: `Check passed, ${counted(places, "place", "places")} to look at`, zh: `体检通过，${String(places)} 处要看一下` };
  }
  const passed = withStatus("pass");
  return { en: `${counted(passed, "check", "checks")} passed`, zh: `${String(passed)} 项体检通过` };
}

/** Parse Video Recap 0.8.0 `check.json` v1 into a structured summary for the studio UI. */
export function parseVideoQualityCheck(
  value: unknown,
  options: {
    readonly clips?: readonly VideoTimelineClip[] | undefined;
    readonly path?: string | undefined;
    readonly version?: string | undefined;
    readonly stale?: boolean | undefined;
    readonly resolveMedia?: ((raw: string) => { readonly path?: string | undefined; readonly role?: "final" | "edited" | undefined } | undefined) | undefined;
  } = {}
): VideoQualityCheckSummary | undefined {
  const doc = record(value);
  const rawChecks = record(doc?.checks);
  if (doc === undefined || rawChecks === undefined) return undefined;

  const clipMap = new Map<string, VideoTimelineClip>();
  for (const clip of options.clips ?? []) clipMap.set(clip.id, clip);

  const checks: VideoQualityCheckItem[] = [];
  for (const [key, entry] of Object.entries(rawChecks)) {
    const item = record(entry);
    if (item === undefined) continue;
    const checkStatus = normalizeCheckStatus(item.status);
    const raw = text(item.detail) ?? "";
    checks.push({
      key,
      label: CHECK_LABELS[key] ?? key,
      status: checkStatus,
      detail: checkConclusion(key, checkStatus, record(item.evidence), raw),
      ...(raw === "" ? {} : { technical: raw })
    });
  }
  if (checks.length === 0) return undefined;

  const checkStatusMap = new Map(checks.map((item) => [item.key, item.status]));
  const rawHints = Array.isArray(doc.review_hints) ? doc.review_hints : [];
  const reviewHints: VideoQualityReviewHint[] = [];
  for (const candidate of rawHints) {
    const hint = record(candidate);
    if (hint === undefined) continue;
    const check = text(hint.check) ?? "general";
    const code = text(hint.code) ?? "warning";
    if (INFORMATIONAL_HINTS.has(code)) continue;
    const clipId = text(hint.clip_id) ?? text(hint.id);
    const clip = clipId === undefined ? undefined : clipMap.get(clipId);
    let timestamp = finiteNumber(hint.start) ?? finiteNumber(hint.start_s) ?? finiteNumber(hint.at) ?? finiteNumber(hint.at_s) ?? finiteNumber(hint.video_end) ?? finiteNumber(hint.end);
    let endTimestamp = finiteNumber(hint.end) ?? finiteNumber(hint.end_s);
    if (timestamp === undefined && clip !== undefined) {
      timestamp = hint.edge === "out" ? clip.output.end : clip.output.start;
      endTimestamp ??= clip.output.end;
    }
    const severity: "warn" | "fail" = checkStatusMap.get(check) === "fail" ? "fail" : "warn";
    const message = reviewHintMessage(code, hint, timestamp, endTimestamp);
    const technical = text(hint.detail) ?? (REVIEW_HINT_LABELS[code] === undefined ? code : undefined);
    reviewHints.push({
      check,
      code,
      label: REVIEW_HINT_LABELS[code] ?? CHECK_LABELS[check] ?? NEEDS_A_LOOK,
      message,
      ...(technical === undefined || technical === message ? {} : { technical }),
      severity,
      timestamp,
      endTimestamp: endTimestamp !== undefined && timestamp !== undefined && endTimestamp > timestamp ? endTimestamp : undefined
    });
  }

  const failedCount = checks.filter((item) => item.status === "fail").length;
  const ok = doc.ok === false ? false : failedCount === 0;
  const hasWarn = reviewHints.length > 0 || checks.some((item) => item.status === "warn");
  const status: VideoQualityCheckSummary["status"] = !ok ? "fail" : hasWarn ? "warn" : "pass";
  const rawMedia = text(doc.media);
  const resolvedMedia = rawMedia === undefined ? undefined : options.resolveMedia?.(rawMedia);
  const media = resolvedMedia?.path ?? rawMedia;
  const mediaRole = resolvedMedia?.role;

  return {
    ok,
    status,
    summary: checkSummary(status, checks, reviewHints.length),
    checks,
    reviewHints,
    ...(media === undefined ? {} : { media }),
    ...(mediaRole === undefined ? {} : { mediaRole }),
    ...(options.stale === undefined ? {} : { stale: options.stale }),
    path: options.path,
    version: options.version
  };
}

function byName(left: { readonly path: string }, right: { readonly path: string }): number {
  return compareVideoNames(left.path, right.path);
}

function fileName(path: string): string {
  return path.split("/").at(-1) ?? "";
}

function fileStem(path: string): string {
  return fileName(path).replace(/\.[^.]+$/u, "");
}

/** Latest last. Without every time (DSH's filesystem may be remote) the names decide: `_v10` after `_v2`. */
function byAge(files: readonly VideoWorkspaceFile[]): readonly VideoWorkspaceFile[] {
  const timed = files.every((file) => file.modified !== undefined);
  return [...files].sort((left, right) => (timed ? (left.modified ?? 0) - (right.modified ?? 0) : 0) || byName(left, right));
}

interface CheckedFilm {
  readonly file: VideoWorkspaceFile;
  readonly record: VideoRecord;
  readonly media: VideoWorkspaceFile | undefined;
  /** False when the file changed after it was checked or is gone, true when it did not, absent when neither can be told. */
  readonly current: boolean | undefined;
}

/** Whether `file` was written after `other`; false when the host cannot tell. */
function isLater(file: VideoWorkspaceFile, other: VideoWorkspaceFile): boolean {
  return file.modified !== undefined && other.modified !== undefined && file.modified > other.modified;
}

/** A copy has exactly the size of its film: the one the manifest names or the oldest stands for all of them. */
function originalFilm(films: readonly VideoWorkspaceFile[], declared: VideoWorkspaceFile | undefined, file: VideoWorkspaceFile): VideoWorkspaceFile {
  if (!films.includes(file) || films.some((film) => film.modified === undefined)) return file;
  const same = films.filter((film) => film.bytes === file.bytes);
  return same.find((film) => film === declared) ?? byAge(same)[0] ?? file;
}

/** Which film a `check*.json` looked at, and whether that film is still the one on disk. */
function checkedFilm(
  files: readonly VideoWorkspaceFile[],
  root: string,
  entry: VideoRecord,
  workspaceRoot: string | undefined,
  original: (file: VideoWorkspaceFile) => VideoWorkspaceFile
): CheckedFilm | undefined {
  const file = files.find((candidate) => candidate.path === entry.path);
  const doc = record(entry.value);
  const checks = record(doc?.checks);
  if (file === undefined || checks === undefined) return undefined;
  const raw = text(doc?.media);
  const checkedBytes = finiteNumber(record(record(checks.container_valid)?.evidence)?.size_bytes);
  // A film renamed after its check is still the one with exactly that many bytes.
  const sameSize = checkedBytes === undefined ? [] : [...new Set(files.filter((candidate) => candidate.mimeType?.startsWith("video/") === true && candidate.bytes === checkedBytes).map(original))];
  const named = raw === undefined ? undefined : checkedMedia(files, root, entry.path, raw, workspaceRoot);
  const media = named === undefined ? (sameSize.length === 1 ? sameSize[0] : undefined) : original(named);
  const current = media === undefined ? (checkedBytes === undefined ? undefined : false)
    : checkedBytes !== undefined ? checkedBytes === media.bytes
      : media.modified !== undefined && file.modified !== undefined ? media.modified <= file.modified
        : undefined;
  return { file, record: entry, media, current };
}

/** Rule 1 of docs/ARCHITECTURE.md "Which files make up the film": the film made or checked last. */
function chooseFilm(
  films: readonly VideoWorkspaceFile[],
  declared: VideoWorkspaceFile | undefined,
  declaredAt: number | undefined,
  reports: readonly CheckedFilm[]
): VideoWorkspaceFile | undefined {
  if (films.every((file) => file.modified !== undefined)) {
    const touched = (file: VideoWorkspaceFile): number => Math.max(
      file.modified ?? 0,
      ...reports.filter((report) => report.media === file && report.current === true).flatMap((report) => report.file.modified ?? []),
      ...(file === declared && declaredAt !== undefined ? [declaredAt] : [])
    );
    const rank = (file: VideoWorkspaceFile): number => file === declared ? 2 : fileName(file.path) === "final.mp4" ? 1 : 0;
    return [...films].sort((left, right) => touched(left) - touched(right) || rank(left) - rank(right) || byName(left, right)).at(-1);
  }
  const checked = [...reports].sort((left, right) => byName(left.file, right.file)).reverse()
    .find((report) => report.current !== false && report.media !== undefined && films.includes(report.media))?.media;
  return declared ?? checked ?? films.find((file) => fileName(file.path) === "final.mp4") ?? [...films].sort(byName).at(-1);
}

/**
 * Rule 3: the timeline the film was rendered from. The film's report names it, else the shared
 * number does, else it is the last one before the film that no report ties to another film.
 */
function chooseTimeline(
  timelines: readonly VideoWorkspaceFile[],
  film: VideoWorkspaceFile | undefined,
  report: CheckedFilm | undefined,
  reports: readonly CheckedFilm[],
  root: string,
  workspaceRoot: string | undefined
): VideoWorkspaceFile | undefined {
  const namedBy = (item: CheckedFilm | undefined): VideoWorkspaceFile | undefined => {
    const raw = text(record(item?.record.value)?.timeline);
    return raw === undefined ? undefined : checkedMedia(timelines, root, item?.file.path, raw, workspaceRoot);
  };
  const named = namedBy(report);
  if (named !== undefined) return named;
  const others = new Set(reports.flatMap((item) => item.media === undefined || item.media === film ? [] : namedBy(item) ?? []));
  // An edit saved after the render makes a timeline newer than its own film, so time decides last.
  const narrowed = [
    (file: VideoWorkspaceFile) => film !== undefined && sharesVideoPass(fileName(film.path), fileName(file.path)),
    (file: VideoWorkspaceFile) => !others.has(file)
  ].reduce((left, fits) => left.some(fits) ? left.filter(fits) : left, timelines);
  const ordered = byAge(narrowed);
  if (narrowed.every((file) => file.modified !== undefined)) {
    return (film?.modified === undefined ? undefined : ordered.filter((file) => !isLater(file, film)).at(-1)) ?? ordered.at(-1);
  }
  // Without times two folders with a timeline each stay ambiguous; numbered ones in one folder do not.
  return new Set(narrowed.map((file) => posix.dirname(file.path))).size > 1 ? undefined : ordered.at(-1);
}

/**
 * Rule 4: the subtitles of `film`. A transcript under `media/` or next to the source belongs to the
 * original footage, so only a file with the film's own name counts, then the lines the timeline
 * burned in, then the legacy single `subtitles.srt`.
 */
function chooseSubtitle(
  files: readonly VideoWorkspaceFile[],
  root: string,
  film: VideoWorkspaceFile | undefined,
  timeline: VideoWorkspaceFile | undefined,
  timelineDocument: Record<string, unknown> | undefined,
  unvoiced: boolean,
  subtitles: readonly VideoRecord[]
): VideoSubtitleSource | undefined {
  const own = files.filter((file) => {
    const folders = file.path.slice(root.length + 1).split("/").slice(0, -1);
    return extname(file.path).toLocaleLowerCase() === ".srt" && !folders.includes("media") && !folders.includes("sources");
  });
  const directory = film === undefined ? undefined : posix.dirname(film.path);
  const named = film === undefined ? [] : own.filter((file) => fileStem(file.path) === fileStem(film.path));
  const legacy = own.filter((file) => fileName(file.path) === "subtitles.srt");
  const file = named.find((item) => posix.dirname(item.path) === directory) ?? (named.length === 1 ? named[0] : undefined);
  const cues = timelineDocument?.subtitles;
  const burned = timeline !== undefined && Array.isArray(cues) && cues.some((cue) => text(record(cue)?.text) !== undefined) ? timeline : undefined;
  // render.py writes the .srt before the film, and only when asked to: one from before the film's
  // timeline is from an earlier render. The timeline still holds the film's lines when nothing was
  // written to it since, or nothing but new words that are not voiced yet. Only those words make it
  // newer than the film's own .srt too, which still has all of its lines and can have more.
  const content = subtitles.find((entry) => entry.path === file?.path)?.value;
  const outdated = burned !== undefined && file !== undefined && film !== undefined && isLater(burned, file)
    && (unvoiced ? !(typeof content === "string" && holdsTimelineSubtitles(content, timelineDocument)) : !isLater(burned, film));
  if (file !== undefined && !outdated) return { path: file.path, version: file.version, from: "file" };
  if (burned !== undefined) return { path: burned.path, version: burned.version, from: "timeline" };
  const single = legacy.length === 1 ? legacy[0] : undefined;
  return single === undefined ? undefined : { path: single.path, version: single.version, from: "file" };
}

const ASSEMBLING: HostText = { en: "Assembling", zh: "正在合成" };
const AWAITING_NARRATION: HostText = { en: "Waiting for the narration", zh: "等待解说词" };

export function summarizeVideoProject(
  root: string,
  files: readonly VideoWorkspaceFile[],
  metadata: {
    readonly project?: unknown;
    readonly workspaceRoot?: string | undefined;
    readonly runManifest?: unknown;
    readonly assembly?: unknown;
    readonly narration?: unknown;
    readonly validatedClips?: unknown;
    readonly visualAudioBoard?: unknown;
    readonly storyPlan?: unknown;
    readonly timelines?: readonly VideoRecord[] | undefined;
    readonly qualityChecks?: readonly VideoRecord[] | undefined;
    /** The text of `.srt` files named like a film. */
    readonly subtitles?: readonly VideoRecord[] | undefined;
    readonly storyboard?: string | undefined;
    readonly script?: string | undefined;
    readonly brief?: string | undefined;
    readonly editPlan?: string | undefined;
  } = {}
): VideoProjectSummary {
  const id = root.slice(`${VIDEO_DIRECTORY}/`.length);
  const projectFiles = files.filter((file) => file.path.startsWith(`${root}/`) && !isEditorDraftMedia(file.path));
  const project = record(metadata.project);
  const manifest = record(metadata.runManifest);
  const settings = record(manifest?.settings);
  const assembly = record(metadata.assembly);

  const isVideoMedia = (file: VideoWorkspaceFile | undefined): file is VideoWorkspaceFile =>
    file !== undefined && file.kind === "media" && file.mimeType?.startsWith("video/") === true;

  // Packaging overlays (e.g. transparent .mov/.webm rendered by Remotion) are neither source nor film,
  // and neither is a copy of one, so their names count and not their paths.
  const overlayNames = new Set((metadata.timelines ?? []).flatMap((entry) => {
    const document = record(entry.value);
    const sources = record(document?.sources);
    return (Array.isArray(document?.overlays) ? document.overlays : []).flatMap((candidate) => {
      const overlay = record(candidate);
      return [overlay?.source, overlay?.file, overlay?.path].flatMap((field) => {
        const key = text(field);
        const path = key === undefined ? undefined : text(sources?.[key]) ?? key;
        return path === undefined ? [] : [fileName(path.replaceAll("\\", "/"))];
      });
    });
  }));
  const isOverlay = (file: VideoWorkspaceFile): boolean => overlayNames.has(fileName(file.path));

  const previewFile = projectFiles.find((file) => isVideoMedia(file) && file.path.split("/").at(-1) === "preview.mp4");
  const legacyEditedFile = projectFiles.find((file) => isVideoMedia(file) && file.path.split("/").at(-1) === "edited_source.mp4");
  const edited = previewFile ?? legacyEditedFile;
  const editedKind: "preview" | "edited" | undefined = previewFile !== undefined ? "preview" : legacyEditedFile !== undefined ? "edited" : undefined;

  const finalCandidates = projectFiles.filter((file) => {
    const name = file.path.split("/").at(-1) ?? "";
    if (!isVideoMedia(file) || isOverlay(file)) return false;
    if (name === "preview.mp4" || name === "edited_source.mp4") return false;
    return file.path.startsWith(`${root}/outputs/`)
      || file.path.startsWith(`${root}/work/out/`)
      || file.path.startsWith(`${root}/out/`)
      || name === "final.mp4"
      || /^recap_.+\.(?:mp4|mov|webm)$/iu.test(name);
  });
  const assemblyFinal = referencedMedia(projectFiles, assembly?.final_output);
  const declaredFilm = isVideoMedia(assemblyFinal) && !isOverlay(assemblyFinal) ? assemblyFinal : undefined;
  const candidates = declaredFilm === undefined || finalCandidates.includes(declaredFilm) ? finalCandidates : [...finalCandidates, declaredFilm];
  const wanted = candidates.filter((file) => file === declaredFilm || !isVideoBackup(file.path.slice(root.length + 1)));
  // A project whose only film is called `old_radio.mp4` has no backups, just an unlucky name.
  const films = wanted.length > 0 ? wanted : candidates;
  const original = (file: VideoWorkspaceFile): VideoWorkspaceFile => originalFilm(films, declaredFilm, file);
  const reports = (metadata.qualityChecks ?? []).flatMap((entry) => checkedFilm(projectFiles, root, entry, metadata.workspaceRoot, original) ?? []);
  const final = chooseFilm(
    films.filter((file) => original(file) === file),
    declaredFilm, projectFiles.find((file) => fileName(file.path) === "assembly_manifest.json")?.modified, reports
  );
  // Rule 2: the newest report on the film shown, else on the rough cut, else whatever was checked last.
  const newestReport = (matches: (report: CheckedFilm) => boolean): CheckedFilm | undefined => {
    const matching = reports.filter(matches);
    const newest = byAge(matching.map((report) => report.file)).at(-1);
    return matching.find((report) => report.file === newest);
  };
  const report = newestReport((item) => final !== undefined && item.media?.path === final.path && item.current !== false)
    ?? newestReport((item) => edited !== undefined && item.media?.path === edited.path && item.current !== false)
    ?? newestReport(() => true);
  const reportedFilm = report !== undefined && report.media !== undefined && (report.media.path === final?.path || report.media.path === edited?.path);
  const timelines = projectFiles.filter((file) => videoRecordName(fileName(file.path)) === "timeline.json");
  const keptTimelines = timelines.filter((file) => !isVideoBackup(file.path.slice(root.length + 1)));
  const timelineFile = chooseTimeline(
    keptTimelines.length > 0 ? keptTimelines : timelines,
    final ?? edited, reportedFilm && report.current !== false ? report : undefined, reports, root, metadata.workspaceRoot
  );
  const timeline = record(metadata.timelines?.find((entry) => entry.path === timelineFile?.path)?.value);
  const timelineMeta = record(timeline?.meta);
  const timelineSources = record(timeline?.sources);
  const timelineVideo = Array.isArray(timeline?.video) ? timeline.video : undefined;
  // Only resolve the timeline source from `timeline.video[0].source` (requiring video/* MIME),
  // never scanning arbitrary `timeline.sources` values (which may contain overlay .mov/.webm or audio).
  let timelineFirstSource: VideoWorkspaceFile | undefined;
  if (timelineSources !== undefined && timelineVideo !== undefined && timelineVideo.length > 0) {
    const firstClip = record(timelineVideo[0]);
    const firstKey = text(firstClip?.source);
    if (firstKey !== undefined) {
      const candidate = referencedMedia(projectFiles, timelineSources[firstKey]);
      if (isVideoMedia(candidate) && !isOverlay(candidate)) {
        timelineFirstSource = candidate;
      }
    }
  }
  const manifestSource = referencedMedia(projectFiles, manifest?.source_video);
  const source = (isVideoMedia(manifestSource) && !isOverlay(manifestSource) ? manifestSource : undefined)
    ?? timelineFirstSource
    ?? projectFiles.find((file) => isVideoMedia(file) && file.path.startsWith(`${root}/sources/`) && !isOverlay(file));

  const previews = [
    source === undefined ? undefined : previewAsset(source, "source", { en: "Source video", zh: "原片" }),
    edited === undefined ? undefined : previewAsset(edited, "edited", editedKind === "preview" ? { en: "Rough cut preview", zh: "粗剪预览" } : { en: "Edited video", zh: "剪后片" }, editedKind),
    final === undefined ? undefined : previewAsset(final, "final", { en: "Final cut", zh: "最终成片" })
  ].filter((value): value is VideoPreviewAsset => value !== undefined);

  const names = new Set(projectFiles.map((file) => videoRecordName(fileName(file.path))));
  const cutMode = settings?.edit_mode === "cut" || names.has("clip_plan.json") || edited !== undefined;
  // The run manifest records --audio-mode (0.7.0: narration or source-mix); source-mix never writes
  // narration, so a cut goes straight from edited_source.mp4 to assembly and full has no pause at all.
  const narrated = (text(record(manifest?.audio)?.mode) ?? "narration") === "narration";
  let state: VideoProjectSummary["state"] = "not-started";
  let stage = "source";
  let stageLabel: HostText = source === undefined ? { en: "Waiting for a video", zh: "等待导入视频" } : { en: "Ready to start", zh: "可以开始" };
  let nextArtifact: string | undefined;
  if (final !== undefined) {
    // Video Recap 1.x checks every film with check.py; projects from before it have no such report.
    const checked = report?.media?.path === final.path && report.current !== false ? record(report.record.value) : undefined;
    if (checked?.ok === false) { state = "waiting"; stage = "check"; stageLabel = { en: "Check not passed", zh: "体检未通过" }; }
    else if (checked === undefined && (metadata.qualityChecks ?? []).length + (metadata.timelines ?? []).length > 0 && assembly === undefined) {
      state = "waiting"; stage = "check"; stageLabel = { en: "Final cut not checked yet", zh: "成片待体检" };
    } else { state = "ready"; stage = "complete"; stageLabel = { en: "Final cut ready", zh: "成片已就绪" }; }
  } else if (names.has("tts_meta.json") || names.has("measure.json")) {
    state = "working"; stage = "assemble"; stageLabel = ASSEMBLING;
  } else if (names.has("timeline.json")) {
    state = "working"; stage = "assemble"; stageLabel = { en: "Timeline created", zh: "已建时间线" };
  } else if (names.has("narration.json") || names.has("EDIT_PLAN.md")) {
    state = "working"; stage = "voiceover"; stageLabel = { en: "Voice-over and assembly", zh: "配音与合成" };
  } else if (names.has("BRIEF.md") || names.has("MEDIA_NOTES.md")) {
    state = "working"; stage = "plan"; stageLabel = { en: "Plan and shot selection", zh: "方案与选镜" };
  } else if (cutMode && edited !== undefined) {
    if (narrated) { state = "waiting"; stage = "narration"; stageLabel = AWAITING_NARRATION; nextArtifact = "narration.json"; }
    else { state = "working"; stage = "assemble"; stageLabel = ASSEMBLING; }
  } else if (cutMode && names.has("clip_plan.json")) {
    state = "working"; stage = "cut"; stageLabel = { en: "Editing", zh: "正在剪辑" };
  } else if (manifest !== undefined && !cutMode && !narrated) {
    state = "working"; stage = "assemble"; stageLabel = ASSEMBLING;
  } else if (manifest !== undefined) {
    state = "waiting";
    stage = cutMode ? "clip-plan" : "narration";
    stageLabel = cutMode ? { en: "Waiting for the clip plan", zh: "等待剪辑计划" } : AWAITING_NARRATION;
    nextArtifact = cutMode ? "clip_plan.json" : "narration.json";
  }

  // Two subtitle files can share a name in different folders (a draft and the burned-in copy);
  // their labels then name as many parent folders as it takes to tell them apart, so the list
  // never shows two identical entries.
  const subtitlePathsByName = new Map<string, string[]>();
  for (const file of projectFiles) {
    const name = file.path.split("/").at(-1) ?? "";
    if (!SUBTITLE_EXTENSIONS.has(extname(name).toLocaleLowerCase())) continue;
    subtitlePathsByName.set(name, [...(subtitlePathsByName.get(name) ?? []), file.path]);
  }
  const subtitleName = (path: string, name: string): string => {
    const siblings = (subtitlePathsByName.get(name) ?? []).filter((other) => other !== path);
    if (siblings.length === 0) return name;
    const segments = path.split("/");
    for (let depth = 2; depth < segments.length; depth += 1) {
      const suffix = segments.slice(-depth).join("/");
      if (siblings.every((other) => other !== suffix && !other.endsWith(`/${suffix}`))) return suffix;
    }
    return path;
  };
  const artifacts = projectFiles.flatMap((file): VideoArtifactSummary[] => {
    const name = fileName(file.path);
    const meta = ARTIFACT_META[videoRecordName(name)];
    if (meta !== undefined) {
      const suffix = videoRecordSuffix(name);
      return [{ ...meta, label: { en: `${meta.label.en}${suffix}`, zh: `${meta.label.zh}${suffix}` }, path: file.path, version: file.version }];
    }
    const extension = extname(name).toLocaleLowerCase();
    if (extension === ".srt" || extension === ".ass") {
      const format = extension === ".srt" ? "SRT" : "ASS";
      const shown = subtitleName(file.path, name);
      return [{ label: { en: `${format} subtitles (${shown})`, zh: `${format} 字幕（${shown}）` }, kind: "subtitle", path: file.path, version: file.version }];
    }
    if (isVideoNote(file.path.slice(root.length + 1))) {
      return [{ label: /^readme$/iu.test(fileStem(name)) ? { en: "Project notes", zh: "项目说明" } : fileStem(name), kind: /稿|script/iu.test(name) ? "script" : "plan", path: file.path, version: file.version }];
    }
    return [];
  }).sort((left, right) => left.path.localeCompare(right.path, "zh-Hans-CN"));

  const narrationFiles = projectFiles.filter((file) => file.path.split("/").at(-1) === "narration.json");
  const narrationFile = narrationFiles.length === 1 ? narrationFiles[0] : undefined;

  const narrative = timeline === undefined
    && metadata.narration === undefined
    && metadata.validatedClips === undefined
    && metadata.visualAudioBoard === undefined
    && metadata.storyPlan === undefined
    ? undefined
    : projectVideoNarrative({
        timeline,
        resolveSourcePath: (raw) => referencedMedia(projectFiles, raw)?.path ?? raw,
        narration: metadata.narration,
        validatedClips: metadata.validatedClips,
        visualAudioBoard: metadata.visualAudioBoard,
        storyPlan: metadata.storyPlan,
        editMode: cutMode ? "cut" : settings?.edit_mode
      });

  const qualityCheck = parseVideoQualityCheck(report?.record.value, {
    clips: narrative?.clips,
    path: report?.file.path,
    version: report?.file.version,
    // A report that names a film which is there describes the shown one or an earlier one.
    stale: report === undefined ? undefined : report.media !== undefined && !reportedFilm ? true : report.current === undefined ? undefined : !report.current,
    resolveMedia: (raw) => {
      const matched = report?.media;
      if (matched !== undefined) {
        if (final !== undefined && matched.path === final.path) return { path: matched.path, role: "final" };
        if (edited !== undefined && matched.path === edited.path) return { path: matched.path, role: "edited" };
        return { path: matched.path };
      }
      const normalized = raw.replaceAll("\\", "/");
      const name = normalized.split("/").at(-1);
      if (name === "preview.mp4" || name === "edited_source.mp4") return { path: raw, role: "edited" };
      if (name === "final.mp4") return { path: raw, role: "final" };
      return { path: raw };
    }
  });

  const editedLater = final !== undefined && timelineFile !== undefined
    && (final.modified === undefined || timelineFile.modified === undefined || timelineFile.modified > final.modified);
  const unvoiced = editedLater ? unvoicedNarration(timeline) : [];

  // A folder named in Chinese carries the name the creator asked for. The titles the Agent writes into
  // its documents come and go while it works, and would rename the project under way.
  const title = text(project?.title)
    ?? (/\p{Script=Han}/u.test(id) ? id : undefined)
    ?? markdownHeading(metadata.storyboard)
    ?? markdownHeading(metadata.script)
    ?? text(timelineMeta?.title)
    ?? markdownHeading(metadata.brief)
    ?? markdownHeading(metadata.editPlan)
    ?? id;

  return {
    id,
    root,
    title,
    state,
    stage,
    stageLabel,
    nextArtifact,
    editedKind,
    previews,
    artifacts,
    narrative,
    qualityCheck,
    narrationPath: narrationFile?.path,
    narrationVersion: narrationFile?.version,
    timelinePath: timelineFile?.path,
    timelineVersion: timelineFile?.version,
    subtitle: chooseSubtitle(projectFiles, root, final, timelineFile, timeline, unvoiced.length > 0, metadata.subtitles ?? []),
    ...(unvoiced.length === 0 ? {} : { unvoiced })
  };
}
