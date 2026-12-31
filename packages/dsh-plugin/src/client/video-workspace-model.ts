import type { VideoNarrativeProjection, VideoNarrativeSegment, VideoTimeRange } from "../video-narrative.js";
import { isVideoNote, videoRecordName } from "../video-files.js";
import type { VideoPreviewAsset, VideoProjectSummary, VideoArtifactSummary } from "../video-project.js";
import type { CreativeCanvasNode, CreativeCanvasEdge } from "./creative-canvas.js";
import type { GameWorkspaceFile } from "./game-workspace-types.js";
import type { I18n, PlainKey } from "./i18n.js";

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

const DOCUMENT_TITLES: Readonly<Record<string, PlainKey>> = {
  "BRIEF.md": "shared.file.brief",
  "MEDIA_NOTES.md": "shared.file.mediaNotes",
  "EDIT_PLAN.md": "shared.file.editPlan",
  "PROMO.md": "shared.file.promo",
  "STORYBOARD.md": "shared.file.storyboard",
  "SCRIPT.md": "shared.file.script",
  "REFERENCE_NOTES.md": "shared.file.referenceNotes",
  "reference_metrics.json": "shared.file.referenceMetrics",
  "timeline.json": "shared.file.timeline",
  "check.json": "shared.file.check",
  "probe.json": "shared.file.probe",
  "transcript.json": "shared.file.transcript",
  "measure.json": "shared.file.measure",
  "narration.json": "shared.file.narration",
  "recap_story_plan.json": "video.document.storyPlan",
  "agent_narration_brief.md": "video.document.narrationBrief",
  "visual_audio_board.json": "video.document.audioVisual",
  "subtitles.srt": "video.document.subtitles",
  "subtitles.ass": "video.document.subtitleStyle"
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
export function videoPreviewLabel({ t }: I18n, asset: Pick<VideoPreviewAsset, "role" | "path" | "editedKind">): string {
  if (asset.role === "source") return t("video.preview.source");
  if (asset.role === "final") return t("video.preview.final");
  if (asset.editedKind === "preview" || asset.path.endsWith("/preview.mp4")) return t("shared.file.roughCut");
  return t(asset.editedKind === "edited" ? "video.preview.edited" : "shared.file.editedSource");
}

/** Whether the timeline is this project's script: its narration can be edited line by line. */
export function isTimelineScript(project: VideoProject, path: string | undefined): boolean {
  return path !== undefined && path === project.timelinePath
    && (project.narrative?.segments.some((segment) => segment.kind === "narration" && (segment.index !== undefined || segment.subtitleIndex !== undefined)) ?? false)
    && (project.narrationPath === undefined || project.narrative?.clips !== undefined);
}

export function videoDocumentTitle({ t, text }: I18n, artifact: VideoArtifactSummary, project?: VideoProject): string {
  if (project !== undefined && isTimelineScript(project, artifact.path)) return t("video.document.filmScript");
  const title = DOCUMENT_TITLES[artifactFileName(artifact.path)];
  return title === undefined ? text(artifact.label) : t(title);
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
export function videoRevoicePrompt({ t }: I18n, project: VideoProject, lines: readonly { readonly index: number; readonly text: string; readonly reading?: string | undefined }[]): string {
  const { title } = project;
  const script = project.timelinePath ?? t("shared.file.narration");
  const limits = t("video.draft.revoice.limits");
  if (lines.length === 0) return t("video.draft.revoice.find", { title, script, limits });
  const changed = lines.map(({ index, text, reading }) => reading === undefined
    ? t("video.draft.line", { number: index + 1, text })
    : t("video.draft.lineReading", { number: index + 1, text, reading })).join("\n");
  return t("video.draft.revoice.lines", {
    title, script, lines: changed,
    limits: lines.some((line) => line.reading !== undefined) ? t("video.draft.revoice.reading", { limits }) : limits
  });
}

/** 请 AI 重新体检, for a film its report does not describe. */
export function videoRecheckPrompt({ t }: I18n, project: VideoProject): string {
  const { title } = project;
  const film = project.previews.find((asset) => asset.role === "final") ?? project.previews.find((asset) => asset.role === "edited");
  const after = t("video.draft.recheckAfter");
  return film === undefined ? t("video.draft.recheck", { title, after }) : t("video.draft.recheckFile", { title, path: film.path, after });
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
export function videoDiscussPrompt({ t, list }: I18n, input: {
  readonly title: string;
  readonly preview: string | undefined;
  readonly time: number;
  readonly segment?: VideoNarrativeSegment | undefined;
  /** Whether the creator picked this segment rather than the frame on screen. */
  readonly picked?: boolean | undefined;
  readonly text?: string | undefined;
}): string {
  const { segment, title } = input;
  const original = segment?.kind === "original";
  const subject = (): string => {
    if (segment === undefined || input.picked !== true) {
      return input.preview === undefined ? t("video.draft.frame", { title })
        : t("video.draft.frameAt", { title, preview: input.preview, time: videoTime(input.time) });
    }
    const range = videoRange(segment.output);
    if (segment.sourceRanges.length === 0) return t(original ? "video.draft.original" : "video.draft.narration", { title, range });
    return t(original ? "video.draft.originalFrom" : "video.draft.narrationFrom", { title, range, sources: list(segment.sourceRanges.map(videoRange)) });
  };
  return [
    subject(),
    ...segment === undefined ? [] : [t(original ? "video.draft.wordsOriginal" : "video.draft.words", { text: input.text ?? t("video.draft.keepOriginal") })],
    t("video.draft.askFirst")
  ].join("\n");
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

export function videoCanvasModel(i18n: I18n, project: VideoProject, narrative: VideoNarrativeProjection | undefined, files: readonly GameWorkspaceFile[] = []): { readonly nodes: VideoCanvasNode[]; readonly edges: CreativeCanvasEdge[] } {
  const { t } = i18n;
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
      title: videoDocumentTitle(i18n, file),
      eyebrow: name === "EDIT_PLAN.md" || name === "SCRIPT.md" ? t("video.canvas.plan") : name === "REFERENCE_NOTES.md" ? t("video.canvas.reference") : t("video.canvas.idea"),
      path: file.path,
      excerpt: index === 0 && excerptSummary !== "" ? excerptSummary : undefined,
      initial: { x: 50, y: 60 + index * 230 },
      width: 292,
      height: 190
    });
  }
  const source = project.previews.find((asset) => asset.role === "source");
  if (source !== undefined) {
    nodes.push({ id: "source", kind: "source", title: project.title, eyebrow: t("video.preview.source"), path: source.path, initial: { x: 50, y: 60 + documents.length * 230 }, width: 292, height: 282 });
  }
  const segmentPath = project.narrationPath ?? project.timelinePath;
  for (const [index, segment] of (narrative?.segments ?? []).entries()) {
    nodes.push({
      id: `segment:${segment.id}`,
      kind: segment.kind === "original" ? "world" : "concept",
      title: segment.kind === "original" ? t("video.canvas.original") : t("video.canvas.narration", { number: (segment.index ?? index) + 1 }),
      eyebrow: t(narrative?.authoredClock === "unknown" ? "video.time.script" : "video.time.output", { range: videoRange(segment.output) }),
      excerpt: segment.text ?? t("video.canvas.listen"),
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
      eyebrow: preview.role === "final" ? t("video.canvas.playable") : videoPreviewLabel(i18n, preview),
      path: preview.path,
      initial: { x: 792, y: 80 + Math.ceil((narrative?.segments.length ?? 0) / 3) * 240 },
      width: 316,
      height: 282
    });
  }
  // Only evidence-backed source relationships. Chronological order is shown by times, not a forced pipeline.
  const edges: CreativeCanvasEdge[] = source === undefined || narrative?.authoredClock === "unknown" ? [] : nodes.flatMap((node) => {
    const span = node.segment === undefined ? undefined : videoSourceRange(project, node.segment, files);
    return span === undefined ? [] : [{ from: "source", to: node.id, label: t("video.time.source", { range: videoRange(span) }) }];
  });
  return { nodes, edges };
}
