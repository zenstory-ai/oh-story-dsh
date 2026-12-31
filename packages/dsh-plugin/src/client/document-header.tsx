import { useEffect, useRef, useState, type RefObject } from "react";
import { ConflictNotice } from "./conflict-notice.js";
import { copyText } from "./copy-text.js";
import type { DocumentFormat } from "./document-content.js";
import { workbenchLabel, type WorkbenchMode } from "./file-activity.js";
import { documentTitle } from "./file-tree.js";
import { isHumanDraft, type GameDocumentBuffer } from "./game-workspace-types.js";
import { useI18n } from "./i18n.js";
import { plainManuscript } from "./plain-text.js";
import { SaveButton } from "./save-button.js";
import { CheckIcon, CopyIcon, InfoIcon } from "./workbench-icons.js";
import type { WorkbenchMemory } from "./workbench-memory.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { handleTabKey } from "./workbench-ui.js";

type EditorMode = WorkbenchMemory["editorMode"];

/** Takes the whole manuscript out of the workbench as readers will see it. */
function CopyManuscript({ markdown, text }: { readonly markdown: boolean; readonly text: () => string }) {
  const [result, setResult] = useState<"copied" | "failed">();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => { globalThis.clearTimeout(timer.current); }, []);
  const copy = async (): Promise<void> => {
    const copied = await copyText(text());
    globalThis.clearTimeout(timer.current);
    setResult(copied ? "copied" : "failed");
    timer.current = globalThis.setTimeout(() => { setResult(undefined); }, copied ? 1800 : 6000);
  };
  return <>
    <WorkbenchTooltip label={result === "failed" ? "浏览器没有允许复制，请切到编辑后全选复制" : markdown ? "复制全文，不带 Markdown 标记" : "复制全文"}>
      <button type="button" className="oh-document-copy" onClick={() => { void copy(); }}>
        {result === undefined ? <CopyIcon size={15} /> : result === "copied" ? <CheckIcon size={15} /> : <InfoIcon size={15} />}
        <span>{result === undefined ? "复制全文" : result === "copied" ? "已复制" : "没能复制"}</span>
      </button>
    </WorkbenchTooltip>
    <span className="oh-hidden-text" role="status">{result === undefined ? "" : result === "copied" ? "已复制全文" : "没能复制，请切到编辑后全选复制"}</span>
  </>;
}

/** The ways a story or drama document can be read; none when there is nothing to choose. */
export function readingModes({ previewable, buffer, media, showProduction }: {
  readonly previewable: boolean;
  readonly buffer: GameDocumentBuffer | undefined;
  readonly media: boolean;
  /** Offer 生产 beside reading and editing. */
  readonly showProduction: boolean;
}): readonly EditorMode[] {
  if (media || buffer?.missing === true) return [];
  return showProduction ? ["preview", "source", "production"] : previewable ? ["preview", "source"] : [];
}

/** The name, save state and reading modes of the story and drama workbenches' selected document. */
export function DocumentHeader({ hidden, workbench, selected, buffer, format: { markdown, text }, justSaved, modes, editorMode, panelId, editorRef, onMode, onSave, onDiscuss }: {
  readonly hidden: boolean;
  readonly workbench: WorkbenchMode;
  readonly selected: string | undefined;
  readonly buffer: GameDocumentBuffer | undefined;
  readonly format: DocumentFormat;
  readonly justSaved: boolean;
  readonly modes: readonly EditorMode[];
  readonly editorMode: EditorMode;
  /** The tabpanel the reading modes switch; each tab's id is this with its name. */
  readonly panelId: string;
  readonly editorRef: RefObject<HTMLTextAreaElement | null>;
  readonly onMode: (mode: EditorMode) => void;
  readonly onSave: (path: string) => void;
  readonly onDiscuss: (path: string) => void;
}) {
  const saving = buffer?.saving === true;
  const prose = selected !== undefined && (markdown || text) && buffer !== undefined && buffer.missing !== true && buffer.source !== "agent" && buffer.content.trim() !== "";
  const title = selected === undefined ? `在当前工作区中选择${workbenchLabel(workbench)}文件` : documentTitle(selected);
  const selectedDirname = selected !== undefined && selected.includes("/") ? selected.slice(0, selected.lastIndexOf("/") + 1) : undefined;
  return <header className="oh-document-header" hidden={hidden}>
    <span className="oh-story-editor-path" title={selected}>
      <span>{selectedDirname !== undefined && <em>{selectedDirname}</em>}<b>{title}</b></span>
      <strong>{title}</strong>
    </span>
    <div className="oh-story-editor-actions">
      {justSaved && <span className="oh-story-saved-pill" role="status"><CheckIcon size={13} />已保存</span>}
      {(isHumanDraft(buffer) || saving) && selected !== undefined && buffer?.missing !== true && <SaveButton saving={saving} editorRef={editorRef} onSave={() => { onSave(selected); }} />}
      {modes.length > 0 && <div className="oh-story-editor-tabs" role="tablist" aria-label={modes.includes("production") ? "短剧文档查看方式" : markdown ? "Markdown 查看方式" : text ? "文稿查看方式" : "JSONL 查看方式"}>
        {modes.map((mode) => <button
          type="button"
          role="tab"
          key={mode}
          id={`${panelId}-${mode}`}
          aria-controls={panelId}
          tabIndex={editorMode === mode ? 0 : -1}
          aria-selected={editorMode === mode}
          onKeyDown={(event) => { handleTabKey(event, modes, editorMode, onMode); }}
          onClick={() => { onMode(mode); }}
        >{mode === "preview" ? "预览" : mode === "production" ? "生产" : markdown || text ? "编辑" : "源码"}</button>)}
      </div>}
      {prose && <CopyManuscript key={selected} markdown={markdown} text={() => markdown ? plainManuscript(buffer.content) : buffer.content} />}
      {selected !== undefined && <button type="button" className="oh-document-discuss" onClick={() => { onDiscuss(selected); }}>讨论</button>}
    </div>
  </header>;
}

/** What needs the creator's decision before the document can be trusted: a newer version, or a failed read or save. */
export function DocumentNotices({ selected, buffer, onResolveConflict, onUndoConflict }: {
  readonly selected: string | undefined;
  readonly buffer: GameDocumentBuffer | undefined;
  readonly onResolveConflict: (keepLocal: boolean) => void;
  readonly onUndoConflict: () => void;
}) {
  const { text } = useI18n();
  if (selected === undefined || buffer === undefined) return null;
  return <>
    <ConflictNotice key={selected} title={documentTitle(selected)} buffer={buffer} onResolve={onResolveConflict} onUndo={onUndoConflict} />
    {buffer.error !== undefined && <div className="oh-story-error" role="alert" title={buffer.errorDetail === undefined ? undefined : text(buffer.errorDetail)}>{text(buffer.error)}</div>}
  </>;
}
