import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { MAX_SEGMENTS, type VideoNarrativeSegment } from "../video-narrative.js";
import type { VideoArtifactSummary } from "../video-project.js";
import { editorText, isHumanDraft } from "./game-workspace-types.js";
import { ConfirmButton } from "./confirm-button.js";
import { ConflictNotice } from "./conflict-notice.js";
import type { GameDocumentEditor } from "./game-documents.js";
import { MarkdownPreview } from "./markdown-preview.js";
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

const LABELS: Readonly<Record<string, string>> = {
  viewer_promise: "观众会看到什么", dramatic_question: "让人想看下去的疑问", pov: "从谁的视角讲", narrative_spine: "叙事主线", spine: "叙事主线", emotional_start: "开场情绪", emotional_end: "结尾情绪", ending_aftertaste: "留下的余味", director_intent: "表达意图", beats: "故事段落", title: "这一段", description: "内容", narration_job: "解说要做什么", audio_owner: "让谁来讲", change: "这一段的变化", what_changes: "这一段的变化", reason: "为什么保留", visual_choice: "画面选择", original_anchor: "原声依据"
};
export interface ReadablePlanItem {
  readonly label: string;
  readonly text: string;
  readonly compact: boolean;
}

function isCompactPlanText(text: string): boolean {
  return text.trim().length <= 42 && !text.includes("\n");
}

export function readableJson(content: string): readonly ReadablePlanItem[] {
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
          result.push({ label: "情绪弧线", text: arcText, compact: isCompactPlanText(arcText) });
          return;
        }
        const title = LABELS[key];
        if (title !== undefined) walk(item, title, depth + 1);
      });
    }
  };
  try { walk(JSON.parse(content) as unknown, "创作内容", 0); } catch { /* The source editor retains malformed and in-progress documents. */ }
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
  readonly fileReadError?: string | null | undefined;
  readonly onRetryRead?: (() => void) | undefined;
  readonly resolveImageSrc?: ((src: string, basePath?: string) => string | undefined) | undefined;
  readonly justSaved?: boolean | undefined;
  /** The Agent is changing files of this project. */
  readonly running?: boolean | undefined;
}) {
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
    const base = videoDocumentTitle(file, project);
    return missingPaths.has(file.path) ? `${base}（已删除草稿）` : base;
  };
  const selected = files.find((file) => file.path === editor.selected) ?? files[0];
  const path = selected?.path;
  useEffect(() => { if (path !== undefined && path !== editor.selected) editor.onSelect(path); }, [path, editor.selected, editor.onSelect]);
  const buffer = path === undefined ? undefined : editor.buffers[path];
  const readError = (path === undefined ? undefined : editor.errors[path])
    ?? (fileReadError !== null && fileReadError !== undefined && fileReadError !== "" && (editor.selected === undefined || editor.selected === path) ? fileReadError : undefined);
  const retryRead = onRetryRead ?? editor.onRetry;
  const dirty = isHumanDraft(buffer);
  const streaming = buffer?.source === "agent";
  const source = editor.mode === "source";
  const [missingCopyStatus, setMissingCopyStatus] = useState<string>();
  useEffect(() => { setMissingCopyStatus(undefined); }, [path]);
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
  const title = selected === undefined ? "创作文稿" : videoDocumentTitle(selected, project);
  const structured = buffer === undefined || narration ? [] : readableJson(buffer.content);
  const isCodeArtifact = path !== undefined && (path.endsWith(".srt") || path.endsWith(".ass") || path.endsWith(".json"));
  const pick = editor.onPick ?? editor.onSelect;
  const navButton = (file: VideoArtifactSummary) => <button
    type="button"
    key={file.path}
    title={file.path}
    aria-current={file.path === path ? "page" : undefined}
    onClick={() => { pick(file.path); }}
  >
    <span>{artifactLabel(file)}</span>
    {isHumanDraft(editor.buffers[file.path]) && <><i /><span className="oh-hidden-text">未保存</span></>}
  </button>;
  return <div className="oh-video-documents oh-game-documents">
    <nav aria-label="视频创作文稿">
      {creative.map(navButton)}
      {records.length > 0 && <details open={records.some((file) => file.path === path)}>
        <summary>高级制作记录（JSON）</summary>
        {records.map(navButton)}
      </details>}
    </nav>
    <div className="oh-game-doc-picker"><WorkbenchSelect
      ariaLabel="选择视频创作文稿"
      value={path ?? ""}
      placeholder="创作文稿"
      options={creative.map((file) => ({ value: file.path, label: artifactLabel(file) }))}
      groups={records.length === 0 ? [] : [{ label: "高级制作记录（JSON）", options: records.map((file) => ({ value: file.path, label: artifactLabel(file) })) }]}
      onChange={pick}
    /></div>
    <section className="oh-game-document-body">
      <header>
        <div className="oh-video-doc-title-group">
          <h2 title={path}>{title}</h2>
          {dirty && <span className="oh-game-draft-label oh-video-doc-dirty-pill" role="status">改稿草稿 · 尚未保存</span>}
          {!streaming && !dirty && buffer?.saving !== true && justSaved === true && <span className="oh-story-saved-pill" role="status"><CheckIcon size={13} />已保存</span>}
        </div>
        <div className="oh-video-doc-actions">
          {buffer !== undefined && buffer.missing !== true && <>
            <button type="button" onClick={() => { editor.onMode(source ? "preview" : "source"); }}>{source ? "阅读文稿" : rows.length > 0 ? "编辑解说" : "编辑原文"}</button>
            {timelineLines !== undefined && timelineLines.rows.length > 0 && <button type="button" aria-pressed={raw} onClick={() => { setRawPath(raw ? undefined : path); }}>{raw ? "回到解说稿" : "高级：JSON"}</button>}
            {(dirty || buffer.saving === true) && <SaveButton saving={buffer.saving === true} editorRef={editorRef} onSave={() => { if (path !== undefined) void editor.onSave(path); }} />}
          </>}
          <button type="button" onClick={() => { if (path === undefined) onChat(`我想继续讨论《${project.title}》的「${title}」。请先讨论表达与修改思路。`); else editor.onDiscuss(path, `我想继续讨论《${project.title}》的「${title}」。文稿：${path}。请先讨论表达与修改思路。`); }}>讨论</button>
        </div>
      </header>
      {path === undefined ? <div className="oh-game-design-empty"><strong>先想清楚，怎么讲</strong><p>一起讨论观众最想知道什么、哪些画面和原声值得留下。已有文稿会出现在这里。</p><button type="button" onClick={() => { onChat(`我想讨论《${project.title}》的解说方向，先明确故事主线和想保留的原声。`); }}>聊聊解说方向</button></div>
        : buffer === undefined ? <DocumentPending error={readError} onRetry={retryRead} />
          : <>
            {unmatchedPath === path && <div className="oh-video-notice" role="status">{running ? "AI 正在修改这份稿子，稍后再试。" : "这一段在稿子里已经变了，请在下面找到它再改。"}</div>}
            {unvoiced.length > 0 || (timeline && justSaved === true && project.previews.some((asset) => asset.role === "final"))
              ? <div className="oh-video-action-notice" role="status"><div><strong>文字已改，配音还是旧的</strong><span>成片里的声音和字幕要请 AI 重做，发送前你可以再改改这段话。</span></div><button type="button" disabled={running} onClick={() => { onChat(videoRevoicePrompt(project, unvoiced.map((row) => ({ index: row.index, text: row.narration, reading: row.reading })))); }}>请 AI 重配这几段</button></div>
              : timeline && source && !raw && <p className="oh-video-notice">这里只改文字，画面和时间不会动。配音要在保存后请 AI 重做。</p>}
            {buffer.error !== undefined && <div className="oh-story-error" role="alert">{buffer.error}</div>}
            <ConflictNotice key={path} title={title} buffer={buffer} onResolve={editor.onConflict} onUndo={editor.onUndoConflict} />
            {buffer.missing === true ? <div className="oh-game-design-empty"><p>文稿已移除，你的草稿仍保留在当前会话。「重新创建」会按原来的位置写回去。</p><textarea aria-label={`${title} 本地草稿`} value={buffer.content} readOnly /><div className="oh-story-missing-draft-actions">{editor.onRecreate !== undefined && <button type="button" disabled={buffer.saving === true} onClick={() => { editor.onRecreate?.(path); }}>重新创建</button>}<button type="button" onClick={() => { void navigator.clipboard.writeText(buffer.content).then(() => { setMissingCopyStatus("已复制本地草稿。"); }).catch(() => { setMissingCopyStatus("复制暂不可用，请在上方文本框全选复制。"); }); }}>复制草稿</button><ConfirmButton label="放弃本地草稿" confirmLabel="确认放弃" onConfirm={() => { setMissingCopyStatus(undefined); editor.onDiscard(path); }} /></div>{missingCopyStatus !== undefined && <p role="status">{missingCopyStatus}</p>}</div>
              : rows.length > 0 ? <div ref={rowList} className="oh-video-script-document" onFocus={(event) => { if (event.target.dataset.row !== undefined) setLastRow(Number(event.target.dataset.row)); }}>{rows.map((row) => <section key={row.index}><header><strong>第 {row.index + 1} 段</strong><span>{timeline || project.narrative?.authoredClock === "output" ? "" : project.narrative?.authoredClock === "source" ? "原片时间 " : "未确认时间 "}{row.end === undefined ? videoTime(row.start) : videoRange({ start: row.start, end: row.end })}</span></header>{source ? <textarea readOnly={streaming} aria-label={`第 ${String(row.index + 1)} 段解说`} data-row={row.index} data-document={row.index === lastRow ? path : undefined} rows={2} placeholder="这一段没有解说" value={row.narration} onChange={(event) => { const updated = editLine(row.index, event.target.value); if (updated !== undefined) editor.onEdit(path, updated); }} /> : <p>{row.narration.trim() === "" ? <small>这一段没有解说</small> : row.narration}</p>}</section>)}</div>
                : source ? <textarea readOnly={streaming} ref={editor.textareaRef} aria-label={title} data-document={path} value={editorText(buffer.content)} onChange={(event) => { editor.onEdit(path, event.target.value); }} onBlur={editor.onRememberPosition} onSelect={editor.onRememberPosition} onScroll={editor.onRememberPosition} />
                  : path.endsWith(".md") ? <MarkdownPreview content={buffer.content} label={title} resolveImageSrc={resolveImageSrc} />
                    : structured.length > 0 ? <div className="oh-video-readable-plan">{structured.map((item, index) => <section key={index} data-span={item.compact ? undefined : "full"}><h3>{item.label}</h3><p>{item.text}</p></section>)}</div>
                      : isCodeArtifact && buffer.content.trim() !== "" ? <pre className="oh-game-source" aria-label={`${title} 源码`}>{buffer.content}</pre>
                        : <div className="oh-game-design-empty"><p>这份文稿尚没有可整理的创作段落，可以查看原文，或在对话里讨论。</p><button type="button" onClick={() => { editor.onMode("source"); }}>查看原文</button></div>}
          </>}
    </section>
  </div>;
}
