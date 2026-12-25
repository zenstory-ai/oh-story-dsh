import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { VideoArtifactSummary } from "../video-project.js";
import { ConfirmButton } from "./confirm-button.js";
import type { GameDocumentEditor } from "./game-documents.js";
import { MarkdownPreview } from "./markdown-preview.js";
import { CheckIcon } from "./workbench-icons.js";
import {
  editVideoNarration,
  videoCreativeDocuments,
  videoDocumentTitle,
  videoProductionRecords,
  videoRange,
  type VideoProject
} from "./video-workspace-model.js";

interface NarrationRow { readonly index: number; readonly narration: string; readonly start: number; readonly end: number }
function narrationRows(content: string): NarrationRow[] {
  try {
    const value: unknown = JSON.parse(content);
    if (!Array.isArray(value)) return [];
    return value.slice(0, 200).flatMap((row: unknown, index) => typeof row === "object" && row !== null && "narration" in row && typeof row.narration === "string" && "start" in row && typeof row.start === "number" && Number.isFinite(row.start) && "end" in row && typeof row.end === "number" && Number.isFinite(row.end) ? [{ index, narration: row.narration, start: row.start, end: row.end }] : []);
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

/** Where narration `row` sits in a raw timeline.json, so 改稿 can select it; undefined when it has no text there. */
export function timelineNarrationRange(content: string, row: number): readonly [start: number, end: number] | undefined {
  try {
    const items = (JSON.parse(content) as { audio?: { narration?: readonly { text?: unknown; spoken_text?: unknown }[] } }).audio?.narration ?? [];
    const texts = items.map((item) => [item.text, item.spoken_text].find((value) => typeof value === "string" && value.trim() !== ""));
    const text = texts[row];
    if (typeof text !== "string" || text === "") return undefined;
    const plain = JSON.stringify(text);
    // JSON escapes UTF-16 units one by one, so an emoji becomes two escapes.
    const escaped = Array.from({ length: plain.length }, (_, index) => plain.charCodeAt(index)).map((unit) => unit < 0x80 ? String.fromCharCode(unit) : `\\u${unit.toString(16).padStart(4, "0")}`).join("");
    const token = content.includes(plain) ? plain : escaped;
    let at = content.indexOf('"narration"');
    for (let seen = items.slice(0, row).flatMap((item) => [item.text, item.spoken_text]).filter((other) => other === text).length; seen >= 0 && at !== -1; seen -= 1) at = content.indexOf(token, at + 1);
    return at === -1 ? undefined : [at + 1, at + token.length - 1];
  } catch { return undefined; }
}

export function VideoDocuments({
  project,
  editor,
  editRow,
  onChat,
  fileReadError,
  onRetryRead,
  resolveImageSrc,
  justSaved
}: {
  readonly project: VideoProject;
  readonly editor: GameDocumentEditor;
  /** Narration row 改稿 was pressed on; focused once its text box is on screen, then cleared. */
  readonly editRow?: MutableRefObject<number | undefined> | undefined;
  readonly onChat: (prompt: string) => void;
  readonly fileReadError?: string | null | undefined;
  readonly onRetryRead?: (() => void) | undefined;
  readonly resolveImageSrc?: ((src: string, basePath?: string) => string | undefined) | undefined;
  readonly justSaved?: boolean | undefined;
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
    const base = videoDocumentTitle(file);
    return missingPaths.has(file.path) ? `${base}（已删除草稿）` : base;
  };
  const selected = files.find((file) => file.path === editor.selected) ?? files[0];
  const path = selected?.path;
  useEffect(() => { if (path !== undefined && path !== editor.selected) editor.onSelect(path); }, [path, editor.selected, editor.onSelect]);
  const buffer = path === undefined ? undefined : editor.buffers[path];
  const readError = (path === undefined ? undefined : editor.errors[path])
    ?? (fileReadError !== null && fileReadError !== undefined && fileReadError !== "" && (editor.selected === undefined || editor.selected === path) ? fileReadError : undefined);
  const retryRead = onRetryRead ?? editor.onRetry;
  const dirty = buffer !== undefined && buffer.content !== buffer.saved;
  const source = editor.mode === "source";
  const [missingCopyStatus, setMissingCopyStatus] = useState<string>();
  useEffect(() => { setMissingCopyStatus(undefined); }, [path]);
  const narration = path?.endsWith("/narration.json") === true;
  const rows = buffer === undefined || !narration ? [] : narrationRows(buffer.content);
  const rowList = useRef<HTMLDivElement>(null);
  const loaded = buffer?.content;
  useEffect(() => {
    if (editRow?.current === undefined || !source || loaded === undefined) return;
    const row = editRow.current;
    editRow.current = undefined;
    if (rows.length === 0) {
      const range = path?.endsWith("/timeline.json") === true ? timelineNarrationRange(loaded, row) : undefined;
      if (range === undefined) return;
      const box = editor.textareaRef.current;
      if (box === null) return;
      box.setSelectionRange(...range);
      box.focus();
      // Browsers don't reveal a selection made by script; line count is close enough to bring it into view.
      box.scrollTop = loaded.slice(0, range[0]).split("\n").length / loaded.split("\n").length * box.scrollHeight - box.clientHeight / 2;
      return;
    }
    const box = rowList.current?.querySelector<HTMLTextAreaElement>(`[data-row="${String(row)}"]`);
    box?.scrollIntoView({ block: "center" });
    box?.focus({ preventScroll: true });
  }, [editRow, editor.textareaRef, loaded, path, rows.length, source]);
  const title = selected === undefined ? "创作文稿" : videoDocumentTitle(selected);
  const structured = buffer === undefined || narration ? [] : readableJson(buffer.content);
  const isCodeArtifact = path !== undefined && (path.endsWith(".srt") || path.endsWith(".ass") || path.endsWith(".json"));
  const navButton = (file: VideoArtifactSummary) => <button
    type="button"
    key={file.path}
    title={file.path}
    aria-current={file.path === path ? "page" : undefined}
    onClick={() => { editor.onSelect(file.path); }}
  >
    <span>{artifactLabel(file)}</span>
    {editor.buffers[file.path] !== undefined && editor.buffers[file.path]?.content !== editor.buffers[file.path]?.saved && <i title="尚未保存" />}
  </button>;
  return <div className="oh-video-documents oh-game-documents">
    <nav aria-label="视频创作文稿">
      {creative.map(navButton)}
      {records.length > 0 && <details open={records.some((file) => file.path === path)}>
        <summary>高级制作记录（JSON）</summary>
        {records.map(navButton)}
      </details>}
    </nav>
    <label className="oh-game-doc-picker">创作文稿<select aria-label="选择视频创作文稿" value={path ?? ""} onChange={(event) => { editor.onSelect(event.target.value); }}>
      {creative.map((file) => <option key={file.path} value={file.path}>{artifactLabel(file)}</option>)}
      {records.length > 0 && <optgroup label="高级制作记录（JSON）">{records.map((file) => <option key={file.path} value={file.path}>{artifactLabel(file)}</option>)}</optgroup>}
    </select></label>
    <section className="oh-game-document-body">
      <header>
        <div className="oh-video-doc-title-group">
          <h2 title={path}>{title}</h2>
          {dirty && <span className="oh-game-draft-label oh-video-doc-dirty-pill" role="status">改稿草稿 · 尚未保存</span>}
          {!dirty && buffer?.saving !== true && justSaved === true && <span className="oh-story-saved-pill" role="status"><CheckIcon size={13} />已保存</span>}
          {!dirty && buffer?.saving !== true && justSaved !== true && source && buffer !== undefined && buffer.missing !== true && <span className="oh-video-doc-saved-hint" role="status">当前已保存</span>}
        </div>
        <div className="oh-video-doc-actions">
          {buffer !== undefined && buffer.missing !== true && <>
            <button type="button" onClick={() => { editor.onMode(source ? "preview" : "source"); }}>{source ? "阅读文稿" : narration && rows.length > 0 ? "编辑解说" : "编辑原文"}</button>
            {(source || dirty || buffer.saving === true) && <button className="oh-story-save" data-dirty={dirty ? "true" : undefined} title={dirty ? "保存（⌘S / Ctrl+S）" : "当前没有未保存的修改"} type="button" disabled={!dirty || buffer.saving === true} onClick={() => { if (path !== undefined && dirty) void editor.onSave(path); }}>{buffer.saving === true ? "正在保存…" : dirty ? "保存文稿" : "已保存"}</button>}
          </>}
          <button type="button" onClick={() => { onChat(`我想继续讨论《${project.title}》的「${title}」。${path === undefined ? "" : `文稿：${path}。`}请先讨论表达与修改思路。`); }}>讨论</button>
        </div>
      </header>
      {path === undefined ? <div className="oh-game-design-empty"><strong>先想清楚，怎么讲</strong><p>一起讨论观众最想知道什么、哪些画面和原声值得留下。已有文稿会出现在这里。</p><button type="button" onClick={() => { onChat(`我想讨论《${project.title}》的解说方向，先明确故事主线和想保留的原声。`); }}>聊聊解说方向</button></div>
        : buffer === undefined ? <div className={`oh-game-design-empty${readError === undefined ? " oh-loading-state" : ""}`} role={readError === undefined ? "status" : "alert"}><p>{readError ?? "正在读取文稿…"}</p>{readError !== undefined && <button type="button" onClick={retryRead}>重新读取</button>}</div>
          : <>
            {buffer.error !== undefined && <div className="oh-story-error" role="alert">{buffer.error}</div>}
            {buffer.conflict !== undefined && <div className="oh-story-conflict" role="alert">
              <p>{buffer.conflict.message}</p>
              {buffer.conflict.theirs !== undefined && <>
                <ConfirmButton label="载入磁盘版本" confirmLabel="确认覆盖本地草稿" onConfirm={() => { editor.onConflict(false); }} />
                <button type="button" onClick={() => { editor.onConflict(true); }}>保留本地草稿</button>
              </>}
            </div>}
            {buffer.missing === true ? <div className="oh-game-design-empty"><p>文稿已移除，你的草稿仍保留在当前会话。可先复制需要的内容，再放弃草稿。</p><textarea aria-label={`${path} 本地草稿`} value={buffer.content} readOnly /><div className="oh-story-missing-draft-actions"><button type="button" onClick={() => { void navigator.clipboard.writeText(buffer.content).then(() => { setMissingCopyStatus("已复制本地草稿。"); }).catch(() => { setMissingCopyStatus("复制暂不可用，请在上方文本框全选复制。"); }); }}>复制草稿</button><ConfirmButton label="放弃本地草稿" confirmLabel="确认放弃" onConfirm={() => { setMissingCopyStatus(undefined); editor.onDiscard(path); }} /></div>{missingCopyStatus !== undefined && <p role="status">{missingCopyStatus}</p>}</div>
              : narration && rows.length > 0 ? <div ref={rowList} className="oh-video-script-document">{rows.map((row) => <section key={row.index}><header><strong>第 {row.index + 1} 段</strong><span>{project.narrative?.authoredClock === "output" ? "" : project.narrative?.authoredClock === "source" ? "原片时间 " : "未确认时间 "}{videoRange(row)}</span></header>{source ? <textarea aria-label={`第 ${String(row.index + 1)} 段解说`} data-row={row.index} rows={2} placeholder="这一段没有解说" value={row.narration} onChange={(event) => { const updated = editVideoNarration(buffer.content, row.index, event.target.value); if (updated !== undefined) editor.onEdit(path, updated); }} /> : <p>{row.narration.trim() === "" ? <small>这一段没有解说</small> : row.narration}</p>}</section>)}</div>
                : source ? <textarea ref={editor.textareaRef} aria-label={path} value={buffer.content} onChange={(event) => { editor.onEdit(path, event.target.value); }} onBlur={editor.onRememberPosition} onSelect={editor.onRememberPosition} onScroll={editor.onRememberPosition} />
                  : path.endsWith(".md") ? <MarkdownPreview content={buffer.content} label={path} resolveImageSrc={resolveImageSrc} />
                    : structured.length > 0 ? <div className="oh-video-readable-plan">{structured.map((item, index) => <section key={index} data-span={item.compact ? undefined : "full"}><h3>{item.label}</h3><p>{item.text}</p></section>)}</div>
                      : isCodeArtifact && buffer.content.trim() !== "" ? <pre className="oh-game-source" aria-label={`${path} 源码`}>{buffer.content}</pre>
                        : <div className="oh-game-design-empty"><p>这份文稿尚没有可整理的创作段落，可以查看原文，或在对话里讨论。</p><button type="button" onClick={() => { editor.onMode("source"); }}>查看原文</button></div>}
          </>}
    </section>
  </div>;
}
