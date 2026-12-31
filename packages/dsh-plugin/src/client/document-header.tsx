import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ConflictNotice } from "./conflict-notice.js";
import { copyText } from "./copy-text.js";
import type { DocumentFormat } from "./document-content.js";
import type { WorkbenchMode } from "./file-activity.js";
import { documentTitle } from "./file-tree.js";
import { isHumanDraft, type GameDocumentBuffer } from "./game-workspace-types.js";
import { useI18n } from "./i18n.js";
import { plainManuscript } from "./plain-text.js";
import { SaveButton } from "./save-button.js";
import { keepWrittenLine } from "./text-height.js";
import { CheckIcon, CopyIcon, InfoIcon } from "./workbench-icons.js";
import type { WorkbenchMemory } from "./workbench-memory.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { handleTabKey } from "./workbench-ui.js";

type EditorMode = WorkbenchMemory["editorMode"];

/** Takes the whole manuscript out of the workbench as readers will see it. */
function CopyManuscript({ markdown, text }: { readonly markdown: boolean; readonly text: () => string }) {
  const { t } = useI18n();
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
    <WorkbenchTooltip label={t(result === "failed" ? "shell.copy.denied" : markdown ? "shell.copy.plain" : "shell.copy")}>
      <button type="button" className="oh-document-copy" onClick={() => { void copy(); }}>
        {result === undefined ? <CopyIcon size={15} /> : result === "copied" ? <CheckIcon size={15} /> : <InfoIcon size={15} />}
        <span>{t(result === undefined ? "shell.copy" : result === "copied" ? "shared.copied" : "shell.copy.failed")}</span>
      </button>
    </WorkbenchTooltip>
    <span className="oh-hidden-text" role="status">{result === undefined ? "" : t(result === "copied" ? "shell.copy.done" : "shell.copy.failedHint")}</span>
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
  const { t } = useI18n();
  const saving = buffer?.saving === true;
  const prose = selected !== undefined && (markdown || text) && buffer !== undefined && buffer.missing !== true && buffer.source !== "agent" && buffer.content.trim() !== "";
  const title = selected === undefined ? t(workbench === "drama" ? "shell.document.choose.drama" : "shell.document.choose.story") : documentTitle(selected);
  const selectedDirname = selected !== undefined && selected.includes("/") ? selected.slice(0, selected.lastIndexOf("/") + 1) : undefined;
  return <header className="oh-document-header" hidden={hidden}>
    <span className="oh-story-editor-path" title={selected}>
      <span>{selectedDirname !== undefined && <em>{selectedDirname}</em>}<b>{title}</b></span>
      <strong>{title}</strong>
    </span>
    <div className="oh-story-editor-actions">
      {justSaved && <span className="oh-story-saved-pill" role="status"><CheckIcon size={13} />{t("shared.saved")}</span>}
      {(isHumanDraft(buffer) || saving) && selected !== undefined && buffer?.missing !== true && <SaveButton saving={saving} editorRef={editorRef} onSave={() => { onSave(selected); }} />}
      {modes.length > 0 && <div className="oh-story-editor-tabs" role="tablist" aria-label={t(modes.includes("production") ? "shell.document.views.drama" : markdown ? "shell.document.views.markdown" : text ? "shell.document.views.text" : "shell.document.views.jsonl")}>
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
        >{t(mode === "preview" ? "shared.preview" : mode === "production" ? "shell.document.production" : markdown || text ? "shell.document.edit" : "shell.document.source")}</button>)}
      </div>}
      {prose && <CopyManuscript key={selected} markdown={markdown} text={() => markdown ? plainManuscript(buffer.content) : buffer.content} />}
      {selected !== undefined && <button type="button" className="oh-document-discuss" onClick={() => { onDiscuss(selected); }}>{t("shared.discuss")}</button>}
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
  const notices = useRef<HTMLDivElement>(null);
  const asking = buffer?.conflict?.theirs !== undefined;
  const error = buffer?.error;
  useLayoutEffect(() => {
    // The notices take their room from the text box under them.
    const box = document.activeElement;
    if (!(box instanceof HTMLTextAreaElement) || notices.current?.parentElement?.contains(box) !== true) return;
    const room = notices.current.getBoundingClientRect().height;
    if (room > 0) keepWrittenLine(box, room);
  }, [asking, error]);
  if (selected === undefined || buffer === undefined) return null;
  return <div ref={notices} className="oh-document-notices">
    <ConflictNotice key={selected} title={documentTitle(selected)} buffer={buffer} onResolve={onResolveConflict} onUndo={onUndoConflict} />
    {buffer.error !== undefined && <div className="oh-story-error" role="alert" title={buffer.errorDetail === undefined ? undefined : text(buffer.errorDetail)}>{text(buffer.error)}</div>}
  </div>;
}
