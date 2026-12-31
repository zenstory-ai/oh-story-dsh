import type { VideoNarrativeProjection, VideoNarrativeSegment, VideoTimeRange } from "../video-narrative.js";
import { isVideoNote, videoRecordName } from "../video-files.js";
import type { VideoPreviewAsset, VideoProjectSummary, VideoArtifactSummary } from "../video-project.js";
import type { CreativeCanvasNode, CreativeCanvasEdge } from "./creative-canvas.js";
import type { GameWorkspaceFile } from "./game-workspace-types.js";

export type VideoWorkspaceTab = "preview" | "canvas" | "docs";
export type VideoProject = VideoProjectSummary;

const CREATIVE_DOCUMENT_ORDER = [
  "EDIT_PLAN.md",
  "BRIEF.md",
  "MEDIA_NOTES.md",
  "STORYBOARD.md",
  "SCRIPT.md",
  "PROMO.md",
  "narration.json",
  "recap_story_plan.json",
  "agent_narration_brief.md",
  "visual_audio_board.json",
  "subtitles.srt",
  "subtitles.ass"
] as const;

const PRODUCTION_RECORD_ORDER = [
  "timeline.json",
  "check.json",
  "REFERENCE_NOTES.md",
  "reference_metrics.json",
  "probe.json",
  "transcript.json",
  "measure.json"
] as const;

const CANVAS_DOCUMENT_ORDER = [
  "EDIT_PLAN.md",
  "BRIEF.md",
  "MEDIA_NOTES.md",
  "STORYBOARD.md",
  "SCRIPT.md",
  "PROMO.md",
  "REFERENCE_NOTES.md",
  "recap_story_plan.json",
  "agent_narration_brief.md",
  "visual_audio_board.json"
] as const;

const DOCUMENT_TITLES: Readonly<Record<string, string>> = {
  "BRIEF.md": "需求与画幅",
  "MEDIA_NOTES.md": "素材笔记",
  "EDIT_PLAN.md": "剪辑与旁白方案",
  "PROMO.md": "宣发文案",
  "STORYBOARD.md": "分镜脚本",
  "SCRIPT.md": "解说脚本",
  "REFERENCE_NOTES.md": "参考笔记",
  "reference_metrics.json": "参考指标",
  "timeline.json": "成片时间线",
  "check.json": "成片体检",
  "probe.json": "媒体探测",
  "transcript.json": "原声转写",
  "measure.json": "配音实测",
  "narration.json": "解说稿",
  "recap_story_plan.json": "故事与表达",
  "agent_narration_brief.md": "解说方向",
  "visual_audio_board.json": "画面与声音",
  "subtitles.srt": "字幕稿",
  "subtitles.ass": "字幕样式"
};

function artifactFileName(path: string): string {
  return path.split("/").at(-1) ?? "";
}

export function videoTime(value: number): string {
  const seconds = Math.max(0, Math.floor(value));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export function videoRange(range: { readonly start: number; readonly end: number }): string {
  return `${videoTime(range.start)}–${videoTime(range.end)}`;
}

/** Human-facing role label distinguishing v0.8.0 `preview.mp4` from legacy `edited_source.mp4`. */
export function videoPreviewLabel(asset: Pick<VideoPreviewAsset, "role" | "label" | "path" | "editedKind">): string {
  if (asset.role === "source") return "原片";
  if (asset.role === "final") return "成片";
  if (asset.editedKind === "preview" || asset.path.endsWith("/preview.mp4") || asset.label === "粗剪预览") {
    return "粗剪预览";
  }
  return asset.label === "剪后片" ? "剪后片" : "剪后画面";
}

/** Whether the timeline is this project's script: its narration can be edited line by line. */
export function isTimelineScript(project: VideoProject, path: string | undefined): boolean {
  return path !== undefined && path === project.timelinePath
    && (project.narrative?.segments.some((segment) => segment.kind === "narration" && (segment.index !== undefined || segment.subtitleIndex !== undefined)) ?? false)
    && (project.narrationPath === undefined || project.narrative?.clips !== undefined);
}

export function videoDocumentTitle(artifact: VideoArtifactSummary, project?: VideoProject): string {
  if (project !== undefined && isTimelineScript(project, artifact.path)) return "成片解说稿";
  return DOCUMENT_TITLES[artifactFileName(artifact.path)] ?? artifact.label;
}

export function videoCreativeDocuments(project: VideoProject): readonly VideoArtifactSummary[] {
  const order: readonly string[] = CREATIVE_DOCUMENT_ORDER;
  const records: readonly string[] = PRODUCTION_RECORD_ORDER;
  // The script of the film comes right after the plan, and notes the Agent named itself come last.
  const rank = (artifact: VideoArtifactSummary): number => {
    const name = artifactFileName(artifact.path);
    if (order.includes(name)) return order.indexOf(name);
    if (isTimelineScript(project, artifact.path)) return 0.5;
    const relative = artifact.path.slice(project.root.length + 1);
    if (!isVideoNote(relative) || records.includes(name) || name === "final_qc.md") return -1;
    return order.length + (/^readme\.md$/iu.test(name) ? 1 : 0);
  };
  return project.artifacts
    .filter((artifact) => rank(artifact) >= 0)
    .sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path, "zh-Hans-CN"));
}

/** Non-primary artifacts (e.g. v0.8.0 `timeline.json`, `check.json`, `REFERENCE_NOTES.md`, `reference_metrics.json`, custom `*.srt`). */
export function videoProductionRecords(project: VideoProject): readonly VideoArtifactSummary[] {
  const creativePaths = new Set(videoCreativeDocuments(project).map((artifact) => artifact.path));
  const priority: readonly string[] = PRODUCTION_RECORD_ORDER;
  const rank = (artifact: VideoArtifactSummary): number => {
    const name = artifactFileName(artifact.path);
    const index = priority.indexOf(videoRecordName(name));
    if (index >= 0) return index;
    const lower = name.toLocaleLowerCase();
    if (lower.endsWith(".srt") || lower.endsWith(".ass")) return priority.length;
    return priority.length + 1;
  };
  return project.artifacts
    .filter((artifact) => !creativePaths.has(artifact.path))
    .sort((left, right) => rank(left) - rank(right) || left.path.localeCompare(right.path, "zh-Hans-CN"));
}

/** The subtitles render.py burned in, as it would have written them with `--out-srt`. */
export function timelineSubtitles(content: string): string | undefined {
  const document = parseDraft(content);
  if (typeof document !== "object" || document === null || !("subtitles" in document) || !Array.isArray(document.subtitles)) return undefined;
  const style: unknown = "subtitle_style" in document ? document.subtitle_style : undefined;
  const keepPunctuation = typeof style === "object" && style !== null && "strip_trailing_punct" in style && style.strip_trailing_punct === false;
  const stamp = (seconds: number): string => {
    const total = Math.round(seconds * 1000);
    const part = (value: number, width = 2): string => String(value).padStart(width, "0");
    return `${part(Math.floor(total / 3_600_000))}:${part(Math.floor(total / 60_000) % 60)}:${part(Math.floor(total / 1000) % 60)},${part(total % 1000, 3)}`;
  };
  const cues = document.subtitles.flatMap((cue: unknown) => {
    if (typeof cue !== "object" || cue === null || !("start" in cue) || !("end" in cue) || !("text" in cue)) return [];
    const { start, end, text } = cue;
    if (typeof start !== "number" || typeof end !== "number" || typeof text !== "string" || end <= start || text.trim() === "") return [];
    const line = keepPunctuation ? text.trim() : text.trim().replace(/[。，、；：,.;:،؛]+$/u, "");
    return [`${stamp(start)} --> ${stamp(end)}\n${line}\n`];
  });
  return cues.length === 0 ? undefined : cues.map((cue, index) => `${String(index + 1)}\n${cue}`).join("\n");
}

/** 请 AI 重配: the lines whose words changed, for the creator to send. Never an order for more than those. */
export function videoRevoicePrompt(project: VideoProject, lines: readonly { readonly index: number; readonly text: string; readonly reading?: string | undefined }[]): string {
  const changed = lines.map((line) => `第 ${String(line.index + 1)} 段：${line.text}${line.reading === undefined ? "" : `（原来的读法：${line.reading}）`}`).join("\n");
  const scope = changed === "" ? `请先对照 ${project.timelinePath ?? "解说稿"} 告诉我哪几段的文字和配音不一样，再只重做那几段配音`
    : `\n${changed}\n请按 ${project.timelinePath ?? "解说稿"} 里的新文字只重做这几段配音`;
  const reading = lines.some((line) => line.reading !== undefined) ? "原来的读法请按新文字改好，没改的部分照旧读。" : "";
  return `我改了《${project.title}》解说稿的文字，配音还是旧的。${scope}，同步字幕，再重新出片和体检。${reading}画面和其他段落不要动，其他段落也不要重新配音；如果只能整篇重配，先告诉我一共几段、会重新收费，等我同意。新配音放不下时也先告诉我。`;
}

/** 请 AI 重新体检, for a film its report does not describe. */
export function videoRecheckPrompt(project: VideoProject): string {
  const film = project.previews.find((asset) => asset.role === "final") ?? project.previews.find((asset) => asset.role === "edited");
  return `请给《${project.title}》现在的成片重新体检${film === undefined ? "" : `：${film.path}`}。有问题先告诉我在第几秒、听起来或看起来怎样，再商量要不要改。`;
}

/** Changes one authored sentence and keeps timing, unknown metadata and array order intact. An undo returns `saved` as it is on disk. */
export function editVideoNarration(content: string, index: number, text: string, saved: string): string | undefined {
  try {
    const rows: unknown = JSON.parse(content);
    if (!Array.isArray(rows) || index < 0 || !Number.isInteger(index)) return undefined;
    const row: unknown = rows[index];
    if (typeof row !== "object" || row === null || Array.isArray(row) || !("narration" in row) || typeof row.narration !== "string") return undefined;
    const edited = `${JSON.stringify(rows.map((item: unknown, i: number) => i === index ? { ...row, narration: text } : item), null, 2)}\n`;
    return edited === reformatted(saved) ? saved : edited;
  } catch { return undefined; }
}

function reformatted(json: string): string | undefined {
  try {
    return `${JSON.stringify(JSON.parse(json), null, 2)}\n`;
  } catch { return undefined; }
}

/** Overlay wording only when the authored row still describes the same interval. Media stays intact. */
export function videoDraftText(segment: VideoNarrativeSegment, content: string | undefined): string | undefined {
  return matchingDraftText(segment, content) ?? segment.text;
}

/** Missing means the row no longer matches. Empty wording is still a valid draft. */
export function matchingDraftText(segment: VideoNarrativeSegment, content: string | undefined, saved?: string): string | undefined {
  return draftMatcher(content, saved)(segment);
}

/** Share one parsed draft between the player, timeline and discussion. */
export function videoDraftLookup(content: string | undefined, saved?: string): (segment: VideoNarrativeSegment) => string | undefined {
  if (content === saved) return (segment) => segment.text;
  const match = draftMatcher(content, saved, true);
  return (segment) => match(segment) ?? segment.text;
}

function parseDraft(content: string | undefined): unknown {
  if (content === undefined) return undefined;
  try { return JSON.parse(content) as unknown; }
  catch { return undefined; }
}

function narrationAt(doc: unknown, index: number | undefined): Record<string, unknown> | undefined {
  if (index === undefined || typeof doc !== "object" || doc === null || !("audio" in doc)) return undefined;
  const { audio } = doc;
  if (typeof audio !== "object" || audio === null || !("narration" in audio) || !Array.isArray(audio.narration)) return undefined;
  const item: unknown = audio.narration[index];
  return typeof item === "object" && item !== null && !Array.isArray(item) ? item as Record<string, unknown> : undefined;
}

function draftMatcher(content: string | undefined, saved: string | undefined, preview = false): (segment: VideoNarrativeSegment) => string | undefined {
  const parsed = parseDraft(content);
  if (parsed === undefined) return () => undefined;
  if (saved === content) return (segment) => matchingRow(segment, parsed);
  const original = parseDraft(saved);
  return (segment) => {
    const text = matchingRow(segment, parsed);
    if (text === undefined) return undefined;
    const savedId = narrationAt(original, segment.index)?.id;
    const id = narrationAt(parsed, segment.index)?.id;
    if (typeof savedId === "string" && savedId.trim() !== ""
      && (typeof id !== "string" || id.trim() !== savedId.trim())) return undefined;
    return preview && text === matchingRow(segment, original) ? segment.text : text;
  };
}

function matchingRow(segment: VideoNarrativeSegment, parsed: unknown): string | undefined {
  if (segment.kind !== "narration") return undefined;
  if (segment.subtitleIndex !== undefined) {
    if (typeof parsed !== "object" || parsed === null || !("subtitles" in parsed) || !Array.isArray(parsed.subtitles)) return undefined;
    const cue: unknown = parsed.subtitles[segment.subtitleIndex];
    return typeof cue === "object" && cue !== null && "start" in cue && "end" in cue && "text" in cue
      && (!("style" in cue) || typeof cue.style !== "string" || cue.style.trim() === "" || cue.style.trim() === "narration")
      && cue.start === segment.output.start && cue.end === segment.output.end && typeof cue.text === "string" ? cue.text : undefined;
  }
  if (segment.index === undefined) return undefined;
  if (Array.isArray(parsed)) {
    const row: unknown = parsed[segment.index];
    if (typeof row === "object" && row !== null && "start" in row && "end" in row && row.start === segment.output.start && row.end === segment.output.end && "narration" in row && typeof row.narration === "string") {
      return row.narration;
    }
    return undefined;
  }
  const item = narrationAt(parsed, segment.index);
  if (item === undefined) return undefined;
  const at = typeof item.at === "number" && Number.isFinite(item.at) ? item.at : undefined;
  const duration = typeof item.duration === "number" && Number.isFinite(item.duration) ? item.duration : undefined;
  const explicitEnd = typeof item.end === "number" && Number.isFinite(item.end) ? item.end : undefined;
  const slotS = typeof item.slot_s === "number" && Number.isFinite(item.slot_s) ? item.slot_s : undefined;
  const itemId = typeof item.id === "string" && item.id.trim() !== "" ? item.id.trim() : undefined;
  const idMatches = itemId === undefined || itemId === segment.id;
  const startMatches = at === segment.output.start;
  const derivedEnd = at !== undefined && duration !== undefined && duration > 0.001
    ? Math.round((at + duration) * 10_000) / 10_000
    : at !== undefined && explicitEnd !== undefined && explicitEnd - at > 0.001
      ? explicitEnd
      : at !== undefined && slotS !== undefined && slotS > 0.001
        ? Math.round((at + slotS) * 10_000) / 10_000
        : undefined;
  const endMatches = derivedEnd === undefined || Math.abs(derivedEnd - segment.output.end) <= 0.001;
  const text = typeof item.text === "string" ? item.text : undefined;
  const spoken = typeof item.spoken_text === "string" ? item.spoken_text : undefined;
  const updatedText = text?.trim() ? text : spoken?.trim() ? spoken : text ?? spoken;
  if (idMatches && startMatches && endMatches && updatedText !== undefined) {
    return updatedText;
  }
  return undefined;
}

/** The message a creator sends from 讨论: the work, the moment and the wording, never file paths or versions. */
export function videoDiscussPrompt(input: {
  readonly title: string;
  readonly preview: string | undefined;
  readonly time: number;
  readonly segment?: VideoNarrativeSegment | undefined;
  /** Whether the creator picked this segment rather than the frame on screen. */
  readonly picked?: boolean | undefined;
  readonly text?: string | undefined;
}): string {
  const { segment } = input;
  const target = segment === undefined || input.picked !== true
    ? input.preview === undefined ? "的画面" : `${input.preview} ${videoTime(input.time)} 的画面`
    : `的${segment.kind === "original" ? "原声" : "解说"}段落（成片 ${videoRange(segment.output)}${segment.sourceRanges.length === 0 ? "" : `，原片 ${segment.sourceRanges.map(videoRange).join("、")}`}）`;
  const wording = segment === undefined ? "" : `${segment.kind === "original" ? "这一段原声" : "这一段解说"}：${input.text ?? "保留原片声音"}\n`;
  return `我想调整《${input.title}》${target}。\n${wording}请先讨论画面、解说与声音的修改思路。`;
}

/** `timeupdate` fires up to 250 ms late, so a segment that was just played or checked keeps its highlight this long. */
const SEGMENT_LEAVE_TOLERANCE = 0.3;

/** The segment playing at `time`; `undefined` once playback has left every segment. */
export function videoSegmentAt(
  segments: readonly VideoNarrativeSegment[],
  spans: (segment: VideoNarrativeSegment) => readonly VideoTimeRange[],
  time: number,
  selectedId: string | undefined
): string | undefined {
  const covers = (segment: VideoNarrativeSegment, tolerance = 0): boolean =>
    spans(segment).some((span) => time >= span.start - tolerance && time < span.end + tolerance);
  const playing = segments.filter((segment) => covers(segment));
  const selected = segments.find((segment) => segment.id === selectedId);
  if (playing.length > 0) return selected !== undefined && playing.includes(selected) ? selectedId : playing[0]?.id;
  return selected !== undefined && covers(selected, SEGMENT_LEAVE_TOLERANCE) ? selectedId : undefined;
}

export function videoSourceRange(
  project: Pick<VideoProject, "root" | "previews" | "narrative">,
  segment: VideoNarrativeSegment,
  files: readonly GameWorkspaceFile[]
): VideoTimeRange | undefined {
  const source = project.previews.find((asset) => asset.role === "source");
  const span = segment.sourceRanges[0];
  if (project.narrative?.authoredClock === "unknown" || source === undefined || span === undefined || segment.sourceRanges.length !== 1) return undefined;
  if (segment.sourceMapping === "identity") return span;
  if (span.sourcePath !== undefined) return source.path === span.sourcePath || source.path === `${project.root}/${span.sourcePath}` ? span : undefined;
  const sources = files.filter((file) => file.kind === "media" && file.path.startsWith(`${project.root}/sources/`));
  return span.sourceId === undefined && sources.length === 1 && sources[0]?.path === source.path ? span : undefined;
}

export interface VideoCanvasNode extends CreativeCanvasNode { readonly segment?: VideoNarrativeSegment | undefined }

export function videoCanvasModel(project: VideoProject, narrative: VideoNarrativeProjection | undefined, files: readonly GameWorkspaceFile[] = []): { readonly nodes: VideoCanvasNode[]; readonly edges: CreativeCanvasEdge[] } {
  const nodes: VideoCanvasNode[] = [];
  const canvasOrder: readonly string[] = CANVAS_DOCUMENT_ORDER;
  const documents = project.artifacts
    .filter((file) => canvasOrder.includes(artifactFileName(file.path)))
    .sort((left, right) => canvasOrder.indexOf(artifactFileName(left.path)) - canvasOrder.indexOf(artifactFileName(right.path)));
  const creative = narrative?.creative;
  const excerptSummary = [creative?.dramaticQuestion, creative?.viewerPromise, creative?.spine, creative?.endingAftertaste].filter(Boolean).join("\n");
  for (const [index, file] of documents.entries()) {
    const name = artifactFileName(file.path);
    nodes.push({
      id: `document:${file.path}`,
      kind: "brief",
      title: videoDocumentTitle(file),
      eyebrow: name === "EDIT_PLAN.md" || name === "SCRIPT.md" ? "剪辑方案" : name === "REFERENCE_NOTES.md" ? "参考拆解" : "创作想法",
      path: file.path,
      excerpt: index === 0 && excerptSummary !== "" ? excerptSummary : undefined,
      initial: { x: 50, y: 60 + index * 230 },
      width: 292,
      height: 190
    });
  }
  const source = project.previews.find((asset) => asset.role === "source");
  if (source !== undefined) {
    nodes.push({ id: "source", kind: "source", title: project.title, eyebrow: "原片", path: source.path, initial: { x: 50, y: 60 + documents.length * 230 }, width: 292, height: 282 });
  }
  const segmentPath = project.narrationPath ?? project.timelinePath;
  for (const [index, segment] of (narrative?.segments ?? []).entries()) {
    nodes.push({
      id: `segment:${segment.id}`,
      kind: segment.kind === "original" ? "world" : "concept",
      title: segment.kind === "original" ? "留给原声" : `解说第 ${String((segment.index ?? index) + 1)} 段`,
      eyebrow: `${narrative?.authoredClock === "unknown" ? "文稿时间" : "输出"} ${videoRange(segment.output)}`,
      excerpt: segment.text ?? "在这里听见原片的声音。",
      path: segmentPath,
      segment,
      initial: { x: 442 + index % 3 * 350, y: 60 + Math.floor(index / 3) * 240 },
      width: 296,
      height: 200
    });
  }
  const preview = project.previews.find((asset) => asset.role === "final") ?? project.previews.find((asset) => asset.role === "edited");
  if (preview !== undefined) {
    nodes.push({
      id: "preview",
      kind: "preview",
      title: project.title,
      eyebrow: preview.role === "final" ? "可播放成片" : videoPreviewLabel(preview),
      path: preview.path,
      initial: { x: 792, y: 80 + Math.ceil((narrative?.segments.length ?? 0) / 3) * 240 },
      width: 316,
      height: 282
    });
  }
  // Only evidence-backed source relationships. Chronological order is shown by times, not a forced pipeline.
  const edges: CreativeCanvasEdge[] = source === undefined || narrative?.authoredClock === "unknown" ? [] : nodes.flatMap((node) => {
    const span = node.segment === undefined ? undefined : videoSourceRange(project, node.segment, files);
    return span === undefined ? [] : [{ from: "source", to: node.id, label: `原片 ${videoRange(span)}` }];
  });
  return { nodes, edges };
}
