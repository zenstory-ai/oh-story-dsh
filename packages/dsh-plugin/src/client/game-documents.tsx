import { useEffect, useRef, type RefObject } from "react";
import { editorText, isHumanDraft } from "./game-workspace-types.js";
import { ConflictNotice } from "./conflict-notice.js";
import { KNOWN_CREATIVE_DOCUMENTS } from "./game-canvas-model.js";
import { MarkdownPreview } from "./markdown-preview.js";
import type { GameDocumentBuffer, GameProject, GameWorkspaceFile } from "./game-workspace-types.js";
import { MissingDraft } from "./missing-draft.js";
import { SaveButton } from "./save-button.js";
import { CheckIcon } from "./workbench-icons.js";
import { useI18n, type PlainKey, type UiText } from "./i18n.js";
import { WorkbenchSelect } from "./workbench-select.js";
import { DocumentPending } from "./workbench-states.js";

export interface GameDocumentEditor {
  readonly selected: string | undefined;
  readonly buffers: Readonly<Record<string, GameDocumentBuffer>>;
  readonly mode: "preview" | "source" | "production";
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly errors: Readonly<Record<string, UiText>>;
  readonly onSelect: (path: string) => void;
  /** The creator's own choice of a document; the studio opens the first one by itself with `onSelect`. */
  readonly onPick?: ((path: string) => void) | undefined;
  readonly onEdit: (path: string, content: string) => void;
  readonly onSave: (path: string) => Promise<void>;
  readonly onMode: (mode: "preview" | "source") => void;
  readonly onConflict: (keepLocal: boolean) => void;
  readonly onUndoConflict: () => void;
  /** Take the document to Chat; `prompt` stands in where DSH takes no file reference. */
  readonly onDiscuss: (path: string, prompt: string) => void;
  /** Write the draft of a removed document back to its path. */
  readonly onRecreate?: ((path: string) => void) | undefined;
  readonly onDiscard: (path: string) => void;
  readonly onRememberPosition: () => void;
  readonly onRetry: () => void;
}

/** Notes a creator would open. The build output, tool data and hidden folders are the game's own files. */
export function isGameNote(relativePath: string): boolean {
  return /\.(?:md|txt)$/iu.test(relativePath) && !/^build\/|(?:^|\/)\./u.test(relativePath);
}

export function GameDocuments({ project, files, editor, onChat, fileReadError, onRetryRead, resolveImageSrc, justSaved }: {
  readonly project: GameProject;
  readonly files: readonly GameWorkspaceFile[];
  readonly editor: GameDocumentEditor;
  readonly onChat: (prompt: string) => void;
  readonly fileReadError?: UiText | undefined;
  readonly onRetryRead?: (() => void) | undefined;
  readonly resolveImageSrc?: ((src: string, basePath?: string) => string | undefined) | undefined;
  readonly justSaved?: boolean | undefined;
}) {
  const { t, text } = useI18n();
  const available = files.filter((file) => file.kind === "text" && file.path.startsWith(`${project.root}/`));
  const availablePaths = new Set(available.map((file) => file.path));
  const missingDrafts: GameWorkspaceFile[] = Object.entries(editor.buffers)
    .filter(([filePath, buf]) =>
      filePath.startsWith(`${project.root}/`)
      && buf.missing === true
      && !availablePaths.has(filePath)
    )
    .map(([filePath, buf]) => ({
      path: filePath,
      bytes: buf.content.length,
      version: buf.version,
      kind: "text" as const
    }));
  const creative = KNOWN_CREATIVE_DOCUMENTS.flatMap(({ relativePath, title }) => {
    const file = available.find((item) => item.path === `${project.root}/${relativePath}`);
    return file === undefined ? [] : [{ ...file, title: t(title) }];
  });
  const other = available.filter((file) => !creative.some((item) => item.path === file.path));
  const relativePath = (file: GameWorkspaceFile): string => file.path.slice(project.root.length + 1);
  const notes = other.filter((file) => isGameNote(relativePath(file)));
  const allGroups: readonly { readonly label: PlainKey; readonly files: readonly GameWorkspaceFile[] }[] = [
    { label: "game.documents.more", files: notes },
    { label: "game.documents.engine", files: other.filter((file) => !notes.includes(file)) }
  ];
  const groups = allGroups.filter((group) => group.files.length > 0);
  const allFiles = [...available, ...missingDrafts];
  const missingLabel = (filePath: string): string => {
    const relative = filePath.slice(project.root.length + 1);
    const known = KNOWN_CREATIVE_DOCUMENTS.find((item) => item.relativePath === relative);
    return t("game.documents.removed", { title: known === undefined ? relative : t(known.title) });
  };
  const selected = editor.selected?.startsWith(`${project.root}/`) === true && (allFiles.some((file) => file.path === editor.selected) || editor.buffers[editor.selected] !== undefined)
    ? editor.selected : creative[0]?.path ?? notes[0]?.path ?? allFiles[0]?.path;
  useEffect(() => {
    if (selected !== undefined && selected !== editor.selected) editor.onSelect(selected);
  }, [selected, editor.selected, editor.onSelect]);
  const buffer = selected === undefined ? undefined : editor.buffers[selected];
  const readError = (selected === undefined ? undefined : editor.errors[selected]) ?? fileReadError;
  const retryRead = onRetryRead ?? editor.onRetry;
  const title = creative.find((file) => file.path === selected)?.title ?? selected?.split("/").at(-1) ?? t("shared.documents.creative");
  const dirty = isHumanDraft(buffer);
  const streaming = buffer?.source === "agent";
  const source = editor.mode === "source";
  const bodyRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (bodyRef.current !== null) bodyRef.current.scrollTop = 0;
  }, [selected]);
  const pick = editor.onPick ?? editor.onSelect;
  const navButton = (file: GameWorkspaceFile, label: string) => <button type="button" key={file.path} title={file.path} aria-current={file.path === selected ? "page" : undefined} onClick={() => { pick(file.path); }}><span>{label}</span>{isHumanDraft(editor.buffers[file.path]) && <><i /><span className="oh-hidden-text">{t("shared.unsaved")}</span></>}</button>;
  return <div className="oh-game-documents">
    <nav aria-label={t("game.documents")}>{creative.map((file) => navButton(file, file.title))}{missingDrafts.map((file) => navButton(file, missingLabel(file.path)))}{groups.map((group) => <details key={group.label} open={group.files.some((file) => file.path === selected)}><summary>{t(group.label)}</summary>{group.files.map((file) => navButton(file, relativePath(file)))}</details>)}</nav>
    <div className="oh-game-doc-picker"><WorkbenchSelect ariaLabel={t("game.documents.choose")} value={selected ?? ""} placeholder={t("shared.documents.creative")} options={[...creative.map((file) => ({ value: file.path, label: file.title })), ...missingDrafts.map((file) => ({ value: file.path, label: missingLabel(file.path) }))]} groups={groups.map((group) => ({ label: t(group.label), options: group.files.map((file) => ({ value: file.path, label: relativePath(file) })) }))} onChange={pick} /></div>
    <section ref={bodyRef} className="oh-game-document-body">
      <header><div><h2 title={selected}>{title}</h2>{dirty && <span className="oh-game-draft-label">{t("game.documents.draft")}</span>}{!streaming && !dirty && buffer?.saving !== true && justSaved === true && <span className="oh-story-saved-pill" role="status"><CheckIcon size={13} />{t("shared.saved")}</span>}</div><div>{buffer !== undefined && buffer.missing !== true && <>{dirty && <SaveButton saving={buffer.saving === true} editorRef={editor.textareaRef} onSave={() => { if (selected !== undefined) void editor.onSave(selected); }} />}<button type="button" aria-pressed={source} onClick={() => { editor.onMode(source ? "preview" : "source"); }}>{t(source ? "shared.document.read" : "game.documents.edit")}</button></>}<button type="button" onClick={() => { if (selected === undefined) onChat(t("game.documents.discuss", { title })); else editor.onDiscuss(selected, t("game.documents.discussFile", { title, path: selected })); }}>{t("shared.discuss")}</button></div></header>
      {selected === undefined ? <div className="oh-game-design-empty"><strong>{t("game.documents.empty.title")}</strong><p>{t("game.documents.empty.text")}</p><button type="button" onClick={() => { onChat(t("game.documents.empty.prompt")); }}>{t("game.documents.empty.action")}</button></div>
        : buffer === undefined ? <DocumentPending error={readError} onRetry={retryRead} />
          : <>
            {buffer.missing === true ? <MissingDraft key={selected} title={title} buffer={buffer} onRecreate={editor.onRecreate === undefined ? undefined : () => { editor.onRecreate?.(selected); }} onDiscard={() => { editor.onDiscard(selected); }} />
              : source ? <textarea readOnly={streaming} ref={editor.textareaRef} aria-label={title} data-document={selected} value={editorText(buffer.content)} spellCheck={selected.endsWith(".md")} onChange={(event) => { editor.onEdit(selected, event.target.value); }} onBlur={editor.onRememberPosition} onScroll={editor.onRememberPosition} onSelect={editor.onRememberPosition} />
                : selected.toLocaleLowerCase().endsWith(".md") ? <MarkdownPreview content={buffer.content} label={title} resolveImageSrc={resolveImageSrc} /> : <pre className="oh-game-source" aria-label={t("shared.document.source", { title })}>{buffer.content}</pre>}
            <div className="oh-game-document-notices">
              {buffer.error !== undefined && <div className="oh-story-error" role="alert">{text(buffer.error)}</div>}
              <ConflictNotice key={selected} title={title} buffer={buffer} onResolve={editor.onConflict} onUndo={editor.onUndoConflict} />
            </div>
          </>}
    </section>
  </div>;
}
