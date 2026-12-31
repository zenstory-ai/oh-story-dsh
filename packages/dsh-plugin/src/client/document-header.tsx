import { ConfirmButton } from "./confirm-button.js";
import type { DocumentFormat } from "./document-content.js";
import { workbenchLabel, type WorkbenchMode } from "./file-activity.js";
import { displayFileName } from "./file-tree.js";
import { isHumanDraft, type GameDocumentBuffer } from "./game-workspace-types.js";
import { CheckIcon } from "./workbench-icons.js";
import type { WorkbenchMemory } from "./workbench-memory.js";
import { handleTabKey } from "./workbench-ui.js";

const EDITOR_MODES = ["preview", "source", "production"] as const;

/** The name, save state and reading modes of the story and drama workbenches' selected document. */
export function DocumentHeader({ hidden, workbench, selected, buffer, media, format: { markdown, previewable }, justSaved, showProduction, editorMode, onMode, onSave }: {
  readonly hidden: boolean;
  readonly workbench: WorkbenchMode;
  readonly selected: string | undefined;
  readonly buffer: GameDocumentBuffer | undefined;
  readonly media: boolean;
  readonly format: DocumentFormat;
  readonly justSaved: boolean;
  /** Offer 生产 beside 预览 and 源码. */
  readonly showProduction: boolean;
  readonly editorMode: WorkbenchMemory["editorMode"];
  readonly onMode: (mode: WorkbenchMemory["editorMode"]) => void;
  readonly onSave: (path: string) => void;
}) {
  const dirty = isHumanDraft(buffer);
  const saving = buffer?.saving === true;
  const editorModes = showProduction ? EDITOR_MODES : EDITOR_MODES.filter((mode) => mode !== "production");
  const selectedLabel = selected ?? `在当前工作区中选择${workbenchLabel(workbench)}文件`;
  const selectedBasename = selected === undefined ? selectedLabel : displayFileName(selected.split("/").at(-1) ?? selected);
  const selectedDirname = selected !== undefined && selected.includes("/") ? selected.slice(0, selected.lastIndexOf("/") + 1) : undefined;
  return <header hidden={hidden}>
    <span className="oh-story-editor-path" title={selected}>
      <span>{selectedDirname !== undefined && <em>{selectedDirname}</em>}<b>{selectedBasename}</b></span>
      <strong>{selectedBasename}</strong>
    </span>
    <div className="oh-story-editor-actions">
      {justSaved && <span className="oh-story-saved-pill" role="status"><CheckIcon size={13} />已保存</span>}
      {(dirty || saving) && selected !== undefined && buffer?.missing !== true && <button className="oh-story-save" data-dirty={dirty || undefined} title="保存（⌘S / Ctrl+S）" type="button" disabled={saving} onClick={() => { onSave(selected); }}>
        {saving ? "保存中…" : "保存"}
      </button>}
      {(previewable || showProduction) && !media && buffer?.missing !== true && <div className="oh-story-editor-tabs" role="tablist" aria-label={showProduction ? "短剧文档查看方式" : markdown ? "Markdown 查看方式" : "JSONL 查看方式"}>
        {editorModes.map((mode) => <button
          type="button"
          role="tab"
          key={mode}
          tabIndex={editorMode === mode ? 0 : -1}
          aria-selected={editorMode === mode}
          onKeyDown={(event) => { handleTabKey(event, editorModes, editorMode, onMode); }}
          onClick={() => { onMode(mode); }}
        >{mode === "preview" ? "预览" : mode === "source" ? "源码" : "生产"}</button>)}
      </div>}
    </div>
  </header>;
}

/** What needs the creator's decision before the document can be trusted: a newer version, or a failed read or save. */
export function DocumentNotices({ buffer, onResolveConflict }: {
  readonly buffer: GameDocumentBuffer | undefined;
  readonly onResolveConflict: (keepLocal: boolean) => void;
}) {
  const conflict = buffer?.conflict;
  return <>
    {conflict !== undefined && <div className="oh-story-conflict" role="alert">
      <span>{conflict.message}</span>
      {conflict.theirs !== undefined && conflict.theirsVersion !== undefined && <div>
        <ConfirmButton label="载入磁盘版本" confirmLabel="确认覆盖本地草稿" onConfirm={() => { onResolveConflict(false); }} />
        <button type="button" onClick={() => { onResolveConflict(true); }}>保留本地草稿</button>
      </div>}
    </div>}
    {buffer?.error !== undefined && buffer.missing !== true && <div className="oh-story-error" role="alert" title={buffer.errorDetail}>{buffer.error}</div>}
  </>;
}
