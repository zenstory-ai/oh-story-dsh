import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { MAX_SEGMENTS, type VideoNarrativeSegment } from "../video-narrative.js";
import type { VideoArtifactSummary } from "../video-project.js";
import { editorText, isHumanDraft } from "./game-workspace-types.js";
import { ConflictNotice } from "./conflict-notice.js";
import type { GameDocumentEditor } from "./game-documents.js";
import { useI18n, type I18n, type PlainKey, type UiText } from "./i18n.js";
import { MarkdownPreview } from "./markdown-preview.js";
import { MissingDraft } from "./missing-draft.js";
import { SaveButton } from "./save-button.js";
import { CheckIcon } from "./workbench-icons.js";
import { WorkbenchSelect } from "./workbench-select.js";
import {
  editVideoNarration,
  isTimelineScript,
  matchingDraftText,
  videoCreativeDocuments,
  videoDocumentTitle,
  videoProductionRecords,
  videoRange,
  videoRevoicePrompt,
  videoTime,
  type VideoProject
} from "./video-workspace-model.js";
import { DocumentPending } from "./workbench-states.js";

interface NarrationRow {
  readonly index: number;
  readonly narration: string;
  readonly start: number;
  readonly end?: number | undefined;
  /** What the voice was given to read, when that is not simply the words shown. */
  readonly reading?: string | undefined;
}
function narrationRows(content: string): NarrationRow[] {
  try {
    const value: unknown = JSON.parse(content);
    if (!Array.isArray(value) || value.length > MAX_SEGMENTS) return [];
    return value.flatMap((row: unknown, index) => typeof row === "object" && row !== null && "narration" in row && typeof row.narration === "string" && "start" in row && typeof row.start === "number" && Number.isFinite(row.start) && "end" in row && typeof row.end === "number" && Number.isFinite(row.end) ? [{ index, narration: row.narration, start: row.start, end: row.end }] : []);
  } catch { return []; }
}

const LABELS: Readonly<Record<string, PlainKey>> = {
  viewer_promise: "video.plan.viewerPromise", dramatic_question: "video.plan.dramaticQuestion", pov: "video.plan.pov",
  narrative_spine: "video.plan.spine", spine: "video.plan.spine", emotional_start: "video.plan.emotionStart", emotional_end: "video.plan.emotionEnd",
  ending_aftertaste: "video.plan.aftertaste", director_intent: "video.plan.intent", beats: "video.plan.beats", title: "video.plan.title",
  description: "video.plan.description", narration_job: "video.plan.narrationJob", audio_owner: "video.plan.audioOwner",
  change: "video.plan.change", what_changes: "video.plan.change", reason: "video.plan.reason", visual_choice: "video.plan.visualChoice",
  original_anchor: "video.plan.originalAnchor"
};
export interface ReadablePlanItem {
  readonly label: string;
  readonly text: string;
  readonly compact: boolean;
}

function isCompactPlanText(text: string): boolean {
  return text.trim().length <= 42 && !text.includes("\n");
}

export function readableJson({ t }: I18n, content: string): readonly ReadablePlanItem[] {
  const result: ReadablePlanItem[] = [];
  const walk = (value: unknown, label: string, depth: number): void => {
    if (depth > 5 || result.length >= 100) return;
    if (typeof value === "string" && value.trim() !== "") {
      result.push({ label, text: value, compact: isCompactPlanText(value) });
    } else if (Array.isArray(value)) {
      value.slice(0, 50).forEach((item: unknown, i) => { walk(item, `${label} ${String(i + 1)}`, depth + 1); });
    } else if (typeof value === "object" && value !== null) {
      const record = value as Readonly<Record<string, unknown>>;
      const rawStart = record.emotional_start;
      const rawEnd = record.emotional_end;
      const mergeEmotionArc = typeof rawStart === "string" && rawStart.trim() !== ""
        && typeof rawEnd === "string" && rawEnd.trim() !== "";
      Object.entries(record).forEach(([key, item]) => {
        if (mergeEmotionArc && key === "emotional_end") return;
        if (mergeEmotionArc && key === "emotional_start") {
          const arcText = `${rawStart.trim()} → ${rawEnd.trim()}`;
          result.push({ label: t("video.plan.emotionArc"), text: arcText, compact: isCompactPlanText(arcText) });
          return;
        }
        const title = LABELS[key];
        if (title !== undefined) walk(item, t(title), depth + 1);
      });
    }
  };
  try { walk(JSON.parse(content) as unknown, t("video.plan.content"), 0); } catch { /* The source editor retains malformed and in-progress documents. */ }
  return result;
}

export interface VideoEditTarget {
  readonly path: string;
  readonly version: string;
  readonly segment: VideoNarrativeSegment;
}

type TimelineLines = "timeline" | "subtitle";

function fields(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : undefined;
}

/** `spoken_text` that spells out numbers or carries voice tags, unlike one that repeats `text`. */
function separateReading(text: unknown, spoken: unknown): string | undefined {
  return typeof text === "string" && typeof spoken === "string" && text.trim() !== "" && spoken.trim() !== "" && spoken.trim() !== text.trim() ? spoken : undefined;
}

/** The spoken lines of `timeline.json`: its narration, or its subtitles while nothing is voiced. */
function timelineRows(content: string): { readonly source: TimelineLines; readonly rows: readonly NarrationRow[] } {
  const none = { source: "timeline" as const, rows: [] };
  try {
    const document = fields(JSON.parse(content));
    const narration = fields(document?.audio)?.narration;
    const voiced = Array.isArray(narration) && narration.length > 0;
    const lines: unknown = voiced ? narration : document?.subtitles;
    if (!Array.isArray(lines) || lines.length > MAX_SEGMENTS) return none;
    const rows = lines.flatMap((candidate: unknown, index): NarrationRow[] => {
      const line = fields(candidate);
      const start = voiced ? line?.at : line?.start;
      if (line === undefined || typeof start !== "number" || !Number.isFinite(start)) return [];
      if (!voiced && line.style !== undefined && line.style !== "" && line.style !== "narration") return [];
      const text = typeof line.text === "string" && (line.text.trim() !== "" || typeof line.spoken_text !== "string") ? line.text : line.spoken_text;
      if (typeof text !== "string") return [];
      const end = voiced ? typeof line.duration === "number" ? start + line.duration : line.end : line.end;
      return [{ index, narration: text, start, end: typeof end === "number" && end > start ? end : undefined, reading: separateReading(line.text, line.spoken_text) }];
    });
    return { source: voiced ? "timeline" : "subtitle", rows };
  } catch { return none; }
}

type SourceRange = readonly [start: number, end: number];

/** Find one direct child of a validated JSON container without reserializing its source. */
function jsonChildRange(content: string, start: number, key: string | number): SourceRange | undefined {
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}[\]:,]|[^\s"{}[\]:,]+/gu;
  tokens.lastIndex = start;
  const next = () => tokens.exec(content);
  const array = typeof key === "number";
  if (next()?.[0] !== (array ? "[" : "{")) return undefined;
  let match: SourceRange | undefined;
  for (let index = 0; ; index += 1) {
    const member = next();
    if (member === null || member[0] === "]" || member[0] === "}") break;
    const name: unknown = array ? index : JSON.parse(member[0]);
    if (!array) next(); // Skip the colon before the property value.
    const value = array ? member : next();
    if (value === null) break;
    let depth = 0;
    let token = value;
    while (true) {
      if (token[0] === "[" || token[0] === "{") depth += 1;
      else if (token[0] === "]" || token[0] === "}") depth -= 1;
      if (depth === 0) break;
      const nested = next();
      if (nested === null) return undefined;
      token = nested;
    }
    // JSON.parse uses the last value when an object property is repeated.
    if (name === key) {
      match = [value.index, tokens.lastIndex];
      if (array) return match;
    }
    if (next()?.[0] !== ",") break;
  }
  return match;
}

function narrationTextRange(content: string, row: number, source: "timeline" | "narration" | "subtitle"): SourceRange | undefined {
  try {
    JSON.parse(content);
    let rowsStart = 0;
    if (source === "subtitle") {
      const subtitles = jsonChildRange(content, 0, "subtitles");
      if (subtitles === undefined) return undefined;
      rowsStart = subtitles[0];
    } else if (source === "timeline") {
      const audio = jsonChildRange(content, 0, "audio");
      const rows = audio === undefined ? undefined : jsonChildRange(content, audio[0], "narration");
      if (rows === undefined) return undefined;
      rowsStart = rows[0];
    }
    const item = jsonChildRange(content, rowsStart, row);
    if (item === undefined) return undefined;
    let empty: SourceRange | undefined;
    for (const field of source === "narration" ? ["narration"] : source === "subtitle" ? ["text"] : ["text", "spoken_text"]) {
      const value = jsonChildRange(content, item[0], field);
      if (value === undefined || content[value[0]] !== '"') continue;
      const text = JSON.parse(content.slice(...value)) as string;
      const range: SourceRange = [value[0] + 1, value[1] - 1];
      if (text.trim() !== "") return range;
      empty ??= range;
    }
    return empty;
  } catch { return undefined; }
}

/**
 * Change the words of one timeline line and nothing else: every other byte, times included, stays.
 * `spoken_text` follows only where it repeats `text`: a reading of its own cannot be derived from the
 * new words, so it stays for the Agent to adapt. Undoing an edit brings the line back as saved.
 */
export function editTimelineLine(content: string, row: number, text: string, saved: string, source: TimelineLines = "timeline"): string | undefined {
  const literals = (json: string) => {
    try {
      JSON.parse(json);
      const container = source === "subtitle" ? jsonChildRange(json, 0, "subtitles") : jsonChildRange(json, jsonChildRange(json, 0, "audio")?.[0] ?? json.length, "narration");
      const item = container === undefined ? undefined : jsonChildRange(json, container[0], row);
      if (item === undefined) return undefined;
      return ["text", "spoken_text"].flatMap((field) => {
        const range = jsonChildRange(json, item[0], field);
        return range === undefined || json[range[0]] !== '"' ? [] : [{ field, range, raw: json.slice(...range) }];
      });
    } catch { return undefined; }
  };
  const current = literals(content);
  if (current === undefined || current.length === 0) return undefined;
  const before = literals(saved) ?? [];
  const undone = before[0] !== undefined && JSON.parse(before[0].raw) === text;
  const [shown, spoken] = ["text", "spoken_text"].map((field): unknown => {
    const raw = (before.length > 0 ? before : current).find((item) => item.field === field)?.raw;
    return raw === undefined ? undefined : JSON.parse(raw);
  });
  const followers = separateReading(shown, spoken) === undefined ? current : current.filter(({ field }) => field === "text");
  return [...followers].sort((left, right) => right.range[0] - left.range[0]).reduce((json, { field, range }) => {
    const raw = undone ? before.find((item) => item.field === field)?.raw : undefined;
    return `${json.slice(0, range[0])}${raw ?? JSON.stringify(text)}${json.slice(range[1])}`;
  }, content);
}

/** Where 改稿 should select the chosen narration value in raw timeline.json. */
export function timelineNarrationRange(content: string, row: number): SourceRange | undefined {
  return narrationTextRange(content, row, "timeline");
}

export function VideoDocuments({
  project,
  editor,
  editRow,
  onChat,
  fileReadError,
  onRetryRead,
  resolveImageSrc,
  justSaved,
  running = false
}: {
  readonly project: VideoProject;
  readonly editor: GameDocumentEditor;
  /** Narration row 改稿 was pressed on; focused once its text box is on screen, then cleared. */
  readonly editRow?: RefObject<VideoEditTarget | undefined> | undefined;
  readonly onChat: (prompt: string) => void;
  readonly fileReadError?: UiText | undefined;
  readonly onRetryRead?: (() => void) | undefined;
  readonly resolveImageSrc?: ((src: string, basePath?: string) => string | undefined) | undefined;
  readonly justSaved?: boolean | undefined;
  /** The Agent is changing files of this project. */
  readonly running?: boolean | undefined;
}) {
  const i18n = useI18n();
  const { t, text } = i18n;
  const creative: VideoArtifactSummary[] = [...videoCreativeDocuments(project)];
  const records: VideoArtifactSummary[] = [...videoProductionRecords(project)];
  const files: VideoArtifactSummary[] = [...creative, ...records];
  const knownPaths = new Set(files.map((file) => file.path));
  const missingPaths = new Set<string>();
  for (const [bufferPath, buf] of Object.entries(editor.buffers)) {
    if (bufferPath.startsWith(`${project.root}/`) && buf.missing === true && !knownPaths.has(bufferPath)) {
      const relative = bufferPath.slice(project.root.length + 1);
      const draftArtifact: VideoArtifactSummary = {
        path: bufferPath,
        version: buf.version,
        label: relative,
        kind: "script"
      };
      creative.push(draftArtifact);
      files.push(draftArtifact);
      knownPaths.add(bufferPath);
      missingPaths.add(bufferPath);
    }
  }
  const artifactLabel = (file: VideoArtifactSummary): string => {
    const title = videoDocumentTitle(i18n, file, project);
    return missingPaths.has(file.path) ? t("video.document.deletedDraft", { title }) : title;
  };
  const selected = files.find((file) => file.path === editor.selected) ?? files[0];
  const path = selected?.path;
  useEffect(() => { if (path !== undefined && path !== editor.selected) editor.onSelect(path); }, [path, editor.selected, editor.onSelect]);
  const buffer = path === undefined ? undefined : editor.buffers[path];
  const readError = (path === undefined ? undefined : editor.errors[path])
    ?? ((editor.selected === undefined || editor.selected === path) ? fileReadError : undefined);
  const retryRead = onRetryRead ?? editor.onRetry;
  const dirty = isHumanDraft(buffer);
  const streaming = buffer?.source === "agent";
  const source = editor.mode === "source";
  const narration = path?.endsWith("/narration.json") === true;
  const timeline = isTimelineScript(project, path);
  const [rawPath, setRawPath] = useState<string>();
  const timelineLines = useMemo(() => buffer === undefined || !timeline ? undefined : timelineRows(buffer.content), [buffer?.content, timeline]);
  const raw = timelineLines !== undefined && timelineLines.rows.length > 0 && rawPath === path;
  const rows = buffer === undefined || raw ? [] : narration ? narrationRows(buffer.content) : timelineLines?.rows ?? [];
  const editLine = (row: number, text: string): string | undefined => buffer === undefined ? undefined
    : timelineLines === undefined ? editVideoNarration(buffer.content, row, text, buffer.saved)
      : editTimelineLine(buffer.content, row, text, buffer.saved, timelineLines.source);
  // Words saved into the timeline leave the film's voice as it was, until the Agent speaks them again.
  const unvoiced = timeline && !dirty ? rows.filter((row) => project.unvoiced?.includes(row.index) === true) : [];
  const rowList = useRef<HTMLDivElement>(null);
  /** The segment edited last. Its text box alone stands for the document, for 保存 and 讨论. */
  const [lastRow, setLastRow] = useState(0);
  const { textareaRef } = editor;
  /** Where 保存 hands its focus: the text box, or the narration segment edited last, else the first. */
  const editorRef = useMemo<RefObject<HTMLTextAreaElement | null>>(() => ({
    get current() {
      const boxes = [...rowList.current?.querySelectorAll<HTMLTextAreaElement>("[data-row]") ?? []];
      return boxes.find((box) => box.dataset.document !== undefined) ?? boxes[0] ?? textareaRef.current;
    }
  }), [textareaRef]);
  const [unmatchedPath, setUnmatchedPath] = useState<string>();
  useEffect(() => {
    if (editRow?.current === undefined || !source || buffer === undefined) return;
    // 改稿 is about the line, not the JSON around it.
    if (raw) { setRawPath(undefined); return; }
    const target = editRow.current;
    // The project index can refresh first. Wait for its matching file read, never for a dirty draft.
    if (target.path === path && target.version === selected?.version && target.version !== buffer.version
      && !streaming && !dirty && !buffer.missing && readError === undefined) return;
    editRow.current = undefined;
    const { segment } = target;
    const picked = segment.subtitleIndex ?? segment.index;
    // The script may have changed since the film was loaded; the same words are still the same line.
    const sameWords = rows.filter((item) => segment.text !== undefined && item.narration.trim() === segment.text);
    const row = picked !== undefined && matchingDraftText(segment, buffer.content, buffer.saved) !== undefined ? picked
      : sameWords.length === 1 ? sameWords[0]?.index : undefined;
    if (target.path !== path || streaming || buffer.missing === true || row === undefined) {
      setUnmatchedPath(path);
      return;
    }
    setUnmatchedPath(undefined);
    if (rows.length === 0) {
      const box = editor.textareaRef.current;
      if (box === null) return;
      const range = narrationTextRange(box.value, row, narration ? "narration" : segment.subtitleIndex === undefined ? "timeline" : "subtitle");
      if (range === undefined) { setUnmatchedPath(path); return; }
      box.setSelectionRange(...range);
      box.focus();
      // Include soft wraps in compact JSON. Measure once, only on an explicit 改稿 jump.
      const prefix = box.cloneNode(false) as HTMLTextAreaElement;
      prefix.removeAttribute("aria-label");
      prefix.style.cssText = `position:absolute;visibility:hidden;width:${String(box.offsetWidth)}px;height:0;min-height:0;`;
      prefix.value = box.value.slice(0, range[0]);
      box.after(prefix);
      box.scrollTop = prefix.scrollHeight - box.clientHeight / 2;
      prefix.remove();
      return;
    }
    const box = rowList.current?.querySelector<HTMLTextAreaElement>(`[data-row="${String(row)}"]`);
    box?.scrollIntoView({ block: "center" });
    box?.focus({ preventScroll: true });
  }, [buffer, dirty, editRow, editor.textareaRef, narration, path, raw, readError, rows, selected?.version, source, streaming]);
  const title = selected === undefined ? t("shared.documents.creative") : videoDocumentTitle(i18n, selected, project);
  const structured = buffer === undefined || narration ? [] : readableJson(i18n, buffer.content);
  const isCodeArtifact = path !== undefined && (path.endsWith(".srt") || path.endsWith(".ass") || path.endsWith(".json"));
  const pick = editor.onPick ?? editor.onSelect;
  /** A time says which video it belongs to, unless that is the final cut. */
  const rowTime = (row: NarrationRow): string => {
    const range = row.end === undefined ? videoTime(row.start) : videoRange({ start: row.start, end: row.end });
    const clock = project.narrative?.authoredClock;
    return timeline || clock === "output" ? range : t(clock === "source" ? "video.time.source.row" : "video.time.unconfirmed", { range });
  };
  const navButton = (file: VideoArtifactSummary) => <button
    type="button"
    key={file.path}
    title={file.path}
    aria-current={file.path === path ? "page" : undefined}
    onClick={() => { pick(file.path); }}
  >
    <span>{artifactLabel(file)}</span>
    {isHumanDraft(editor.buffers[file.path]) && <><i /><span className="oh-hidden-text">{t("shared.unsaved")}</span></>}
  </button>;
  return <div className="oh-video-documents oh-game-documents">
    <nav aria-label={t("video.documents.label")}>
      {creative.map(navButton)}
      {records.length > 0 && <details open={records.some((file) => file.path === path)}>
        <summary>{t("video.details.records")}</summary>
        {records.map(navButton)}
      </details>}
    </nav>
    <div className="oh-game-doc-picker"><WorkbenchSelect
      ariaLabel={t("video.documents.choose")}
      value={path ?? ""}
      placeholder={t("shared.documents.creative")}
      options={creative.map((file) => ({ value: file.path, label: artifactLabel(file) }))}
      groups={records.length === 0 ? [] : [{ label: t("video.details.records"), options: records.map((file) => ({ value: file.path, label: artifactLabel(file) })) }]}
      onChange={pick}
    /></div>
    <section className="oh-game-document-body">
      <header>
        <div className="oh-video-doc-title-group">
          <h2 title={path}>{title}</h2>
          {dirty && <span className="oh-game-draft-label oh-video-doc-dirty-pill" role="status">{t("video.documents.dirty")}</span>}
          {!streaming && !dirty && buffer?.saving !== true && justSaved === true && <span className="oh-story-saved-pill" role="status"><CheckIcon size={13} />{t("shared.saved")}</span>}
        </div>
        <div className="oh-video-doc-actions">
          {buffer !== undefined && buffer.missing !== true && <>
            <button type="button" onClick={() => { editor.onMode(source ? "preview" : "source"); }}>{t(source ? "shared.document.read" : rows.length > 0 ? "video.documents.editNarration" : "video.documents.editSource")}</button>
            {timelineLines !== undefined && timelineLines.rows.length > 0 && <button type="button" aria-pressed={raw} onClick={() => { setRawPath(raw ? undefined : path); }}>{t(raw ? "video.documents.backToScript" : "video.documents.json")}</button>}
            {(dirty || buffer.saving === true) && <SaveButton saving={buffer.saving === true} editorRef={editorRef} onSave={() => { if (path !== undefined) void editor.onSave(path); }} />}
          </>}
          <button type="button" onClick={() => { if (path === undefined) onChat(t("video.draft.document", { title: project.title, document: title })); else editor.onDiscuss(path, t("video.draft.documentFile", { title: project.title, document: title, path })); }}>{t("shared.discuss")}</button>
        </div>
      </header>
      {path === undefined ? <div className="oh-game-design-empty"><strong>{t("video.documents.empty.title")}</strong><p>{t("video.documents.empty")}</p><button type="button" onClick={() => { onChat(t("video.draft.direction", { title: project.title })); }}>{t("video.script.discussDirection")}</button></div>
        : buffer === undefined ? <DocumentPending error={readError} onRetry={retryRead} />
          : <>
            {unmatchedPath === path && <div className="oh-video-notice" role="status">{t(running ? "video.notice.scriptInWork" : "video.documents.unmatched")}</div>}
            {unvoiced.length > 0 || (timeline && justSaved === true && project.previews.some((asset) => asset.role === "final"))
              ? <div className="oh-video-action-notice" role="status"><div><strong>{t("video.documents.oldVoice")}</strong><span>{t("video.documents.oldVoice.detail")}</span></div><button type="button" disabled={running} onClick={() => { onChat(videoRevoicePrompt(i18n, project, unvoiced.map((row) => ({ index: row.index, text: row.narration, reading: row.reading })))); }}>{t("video.documents.revoice")}</button></div>
              : timeline && source && !raw && <p className="oh-video-notice">{t("video.documents.textOnly")}</p>}
            {buffer.error !== undefined && <div className="oh-story-error" role="alert">{text(buffer.error)}</div>}
            <ConflictNotice key={path} title={title} buffer={buffer} onResolve={editor.onConflict} onUndo={editor.onUndoConflict} />
            {buffer.missing === true ? <MissingDraft key={path} title={title} buffer={buffer} onRecreate={editor.onRecreate === undefined ? undefined : () => { editor.onRecreate?.(path); }} onDiscard={() => { editor.onDiscard(path); }} />
              : rows.length > 0 ? <div ref={rowList} className="oh-video-script-document" onFocus={(event) => { if (event.target.dataset.row !== undefined) setLastRow(Number(event.target.dataset.row)); }}>{rows.map((row) => <section key={row.index}><header><strong>{t("video.documents.segment", { number: row.index + 1 })}</strong><span>{rowTime(row)}</span></header>{source ? <textarea readOnly={streaming} aria-label={t("video.documents.segment.narration", { number: row.index + 1 })} data-row={row.index} data-document={row.index === lastRow ? path : undefined} rows={2} placeholder={t("video.documents.segment.empty")} value={row.narration} onChange={(event) => { const updated = editLine(row.index, event.target.value); if (updated !== undefined) editor.onEdit(path, updated); }} /> : <p>{row.narration.trim() === "" ? <small>{t("video.documents.segment.empty")}</small> : row.narration}</p>}</section>)}</div>
                : source ? <textarea readOnly={streaming} ref={editor.textareaRef} aria-label={title} data-document={path} value={editorText(buffer.content)} onChange={(event) => { editor.onEdit(path, event.target.value); }} onBlur={editor.onRememberPosition} onSelect={editor.onRememberPosition} onScroll={editor.onRememberPosition} />
                  : path.endsWith(".md") ? <MarkdownPreview content={buffer.content} label={title} resolveImageSrc={resolveImageSrc} />
                    : structured.length > 0 ? <div className="oh-video-readable-plan">{structured.map((item, index) => <section key={index} data-span={item.compact ? undefined : "full"}><h3>{item.label}</h3><p>{item.text}</p></section>)}</div>
                      : isCodeArtifact && buffer.content.trim() !== "" ? <pre className="oh-game-source" aria-label={t("shared.document.source", { title })}>{buffer.content}</pre>
                        : <div className="oh-game-design-empty"><p>{t("video.documents.unstructured")}</p><button type="button" onClick={() => { editor.onMode("source"); }}>{t("shared.document.viewSource")}</button></div>}
          </>}
    </section>
  </div>;
}
