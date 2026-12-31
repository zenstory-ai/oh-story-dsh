import { useEffect, useMemo, useState } from "react";
import { isDeliveryDocument } from "../creative-paths.js";
import { useClientRuntime } from "./client-runtime.js";
import { ConfirmButton } from "./confirm-button.js";
import { copyText } from "./copy-text.js";
import { adjacentStoryChapters } from "./file-activity.js";
import { documentTitle } from "./file-tree.js";
import { editedContent, editorText, type GameDocumentBuffer } from "./game-workspace-types.js";
import { JsonlPreview } from "./jsonl-preview.js";
import { MarkdownPreview } from "./markdown-preview.js";
import { TextPreview } from "./text-preview.js";
import type { ReadingPositionControls } from "./use-reading-position.js";
import type { WorkspaceFile } from "./use-workspace.js";
import { ArrowLeftIcon, ArrowRightIcon } from "./workbench-icons.js";
import type { WorkbenchActions, WorkbenchMemory } from "./workbench-memory.js";
import { DocumentPending } from "./workbench-states.js";
import { endpoint } from "./workbench-ui.js";

export interface DocumentFormat {
  readonly markdown: boolean;
  /** Plain text, shown as paragraphs. */
  readonly text: boolean;
  readonly structured: boolean;
  readonly previewable: boolean;
}

export function documentFormat(path: string | undefined): DocumentFormat {
  const lower = path?.toLocaleLowerCase();
  const markdown = lower?.endsWith(".md") === true;
  const text = lower?.endsWith(".txt") === true;
  const jsonl = lower?.endsWith(".jsonl") === true;
  return { markdown, text, structured: jsonl || lower?.endsWith(".json") === true, previewable: markdown || text || jsonl };
}

function isTrackingPath(path: string | undefined): boolean {
  return path !== undefined && (path.startsWith("追踪/") || path.includes("/追踪/"));
}

/** What the creator did to the selected document that is not its text. It outlives a closed workbench. */
export function useDocumentPaneState(selected: string | undefined) {
  const [missingCopyStatus, setMissingCopyStatus] = useState<string>();
  const [unlockedTracking, setUnlockedTracking] = useState<Readonly<Record<string, boolean>>>({});
  useEffect(() => { setMissingCopyStatus(undefined); }, [selected]);
  const trackingFile = selected !== undefined && isTrackingPath(selected);
  return {
    missingCopyStatus,
    setMissingCopyStatus,
    trackingFile,
    trackingLocked: trackingFile && unlockedTracking[selected] !== true,
    toggleTrackingLock: (): void => {
      if (selected !== undefined) setUnlockedTracking((current) => ({ ...current, [selected]: !current[selected] }));
    }
  };
}

export type DocumentPaneState = ReturnType<typeof useDocumentPaneState>;

export function TrackingGuard({ locked, onToggle }: { readonly locked: boolean; readonly onToggle: () => void }) {
  return <div className="oh-story-warning oh-story-tracking-guard" role="note">
    <span>这份记录由 AI 写作时自动更新，一般不用手改。</span>
    <button type="button" onClick={onToggle}>{locked ? "仍然解锁编辑" : "恢复只读"}</button>
  </div>;
}

/** A PDF or Word delivery: DSH's viewer beside the workbench shows it. */
function DeliveryDocument({ sessionId, cwd, path }: { readonly sessionId: string; readonly cwd: string | undefined; readonly path: string }) {
  const { fileViewer } = useClientRuntime();
  const [failed, setFailed] = useState(false);
  return <div className="oh-story-create-empty">
    <h2>{path.split("/").at(-1)}</h2>
    {failed ? <p role="status">这里打不开这份文件。请在文件夹里打开：<code>{path}</code></p> : <p>这份文件在 DSH 右侧的文件预览里打开。</p>}
    <button type="button" className="oh-story-create-primary" onClick={() => { setFailed(cwd === undefined || !fileViewer.open(sessionId, cwd, path)); }}>打开文件</button>
  </div>;
}

/** The text, media or remaining draft of the story and drama workbenches' selected document. */
export function DocumentContent({ sessionId, cwd, selected, file, buffer, format: { markdown, text, structured, previewable }, editorMode, readError, onRetryRead, state: { missingCopyStatus, setMissingCopyStatus, trackingLocked }, reading: { textareaRef, attachPreview, rememberEditorPosition, rememberPreviewPosition }, resolveImageSrc, setBuffers, onRecreate, onDiscard }: {
  readonly sessionId: string;
  readonly cwd: string | undefined;
  readonly selected: string;
  readonly file: WorkspaceFile | undefined;
  readonly buffer: GameDocumentBuffer | undefined;
  readonly format: DocumentFormat;
  readonly editorMode: WorkbenchMemory["editorMode"];
  readonly readError: string | undefined;
  readonly onRetryRead: () => void;
  readonly state: DocumentPaneState;
  readonly reading: ReadingPositionControls;
  readonly resolveImageSrc: (rawSrc: string, basePath?: string) => string | undefined;
  readonly setBuffers: WorkbenchActions["setBuffers"];
  /** Write the draft of a file that is gone back to its path. */
  readonly onRecreate: () => void;
  /** Drop the draft of a file that is gone and move on. */
  readonly onDiscard: () => void;
}) {
  const title = documentTitle(selected);
  if (isDeliveryDocument(selected)) return <DeliveryDocument key={selected} sessionId={sessionId} cwd={cwd} path={selected} />;
  if (file?.kind === "media") {
    return <div className="oh-story-media-document">{file.mimeType?.startsWith("image/") === true
      ? <img src={endpoint("media", sessionId, file.path, file.version)} alt={title} />
      : file.mimeType?.startsWith("audio/") === true
        ? <audio src={endpoint("media", sessionId, file.path, file.version)} controls />
        : <video src={endpoint("media", sessionId, file.path, file.version)} controls preload="metadata" />}</div>;
  }
  if (buffer === undefined) return <DocumentPending error={readError} onRetry={onRetryRead} />;
  if (buffer.missing === true) {
    return <div className="oh-story-missing-draft-panel">
      <div className="oh-story-warning" role="alert">
        <span>文件已从工作区移除，本地草稿仍保留。「重新创建」会按原来的位置写回去。</span>
        <div className="oh-story-missing-draft-actions">
          <button type="button" disabled={buffer.saving === true} onClick={onRecreate}>重新创建</button>
          <button type="button" onClick={() => {
            void copyText(buffer.content).then((copied) => { setMissingCopyStatus(copied ? "已复制本地草稿。" : "复制暂不可用，请在下方文本框全选复制。"); });
          }}>复制草稿</button>
          <ConfirmButton
            label="放弃本地草稿"
            confirmLabel="确认放弃"
            onConfirm={() => {
              setMissingCopyStatus(undefined);
              onDiscard();
            }}
          />
        </div>
        {missingCopyStatus !== undefined && <p role="status">{missingCopyStatus}</p>}
      </div>
      <textarea className="oh-story-missing-draft" aria-label={`${title} 本地草稿`} value={buffer.content} readOnly />
    </div>;
  }
  if (previewable && editorMode === "preview") {
    if (text) return <TextPreview content={buffer.content} label={title} scrollRef={attachPreview} onScroll={rememberPreviewPosition} />;
    return markdown
      ? <MarkdownPreview content={buffer.content} label={title} resolveImageSrc={resolveImageSrc} scrollRef={attachPreview} onScroll={rememberPreviewPosition} />
      : <JsonlPreview content={buffer.content} label={title} />;
  }
  return <textarea
    ref={textareaRef}
    value={editorText(buffer.content)}
    readOnly={trackingLocked || buffer.source === "agent"}
    data-format={structured ? "structured" : "prose"}
    onBlur={rememberEditorPosition}
    onScroll={rememberEditorPosition}
    onSelect={rememberEditorPosition}
    onChange={(event) => {
      if (trackingLocked || buffer.source === "agent") return;
      const content = event.target.value;
      setBuffers((current) => ({
        ...current,
        [selected]: {
          content: editedContent(current[selected]?.saved ?? "", content),
          saved: current[selected]?.saved ?? "",
          source: "human",
          version: current[selected]?.version ?? "",
          conflict: current[selected]?.conflict,
          saving: current[selected]?.saving
        }
      }));
    }}
    spellCheck={!structured}
    aria-label={title}
    data-document={selected}
  />;
}

export function ChapterNav({ files, selected, onSelect }: {
  readonly files: readonly WorkspaceFile[] | undefined;
  readonly selected: string | undefined;
  readonly onSelect: (path: string) => void;
}) {
  const chapterNav = useMemo(() => adjacentStoryChapters(files ?? [], selected), [files, selected]);
  if (chapterNav.prev === undefined && chapterNav.next === undefined) return null;
  return <nav className="oh-story-chapter-nav" aria-label="章节切换">
    <button type="button" disabled={chapterNav.prev === undefined} onClick={() => { if (chapterNav.prev !== undefined) onSelect(chapterNav.prev); }}><ArrowLeftIcon size={14} />上一章</button>
    {chapterNav.index !== undefined && chapterNav.total !== undefined && <span>第 {chapterNav.index + 1} / {chapterNav.total} 章</span>}
    <button type="button" disabled={chapterNav.next === undefined} onClick={() => { if (chapterNav.next !== undefined) onSelect(chapterNav.next); }}>下一章<ArrowRightIcon size={14} /></button>
  </nav>;
}
