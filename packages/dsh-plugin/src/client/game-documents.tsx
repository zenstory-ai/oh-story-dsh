import { useEffect, useRef, useState, type RefObject } from "react";
import { editorText, isHumanDraft } from "./game-workspace-types.js";
import { ConfirmButton } from "./confirm-button.js";
import { ConflictNotice } from "./conflict-notice.js";
import { KNOWN_CREATIVE_DOCUMENTS } from "./game-canvas-model.js";
import { MarkdownPreview } from "./markdown-preview.js";
import type { GameDocumentBuffer, GameProject, GameWorkspaceFile } from "./game-workspace-types.js";
import { SaveButton } from "./save-button.js";
import { CheckIcon } from "./workbench-icons.js";
import { WorkbenchSelect } from "./workbench-select.js";
import { DocumentPending } from "./workbench-states.js";

export interface GameDocumentEditor {
  readonly selected: string | undefined;
  readonly buffers: Readonly<Record<string, GameDocumentBuffer>>;
  readonly mode: "preview" | "source" | "production";
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly errors: Readonly<Record<string, string>>;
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
  readonly fileReadError?: string | null | undefined;
  readonly onRetryRead?: (() => void) | undefined;
  readonly resolveImageSrc?: ((src: string, basePath?: string) => string | undefined) | undefined;
  readonly justSaved?: boolean | undefined;
}) {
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
    return file === undefined ? [] : [{ ...file, title }];
  });
  const other = available.filter((file) => !creative.some((item) => item.path === file.path));
  const relativePath = (file: GameWorkspaceFile): string => file.path.slice(project.root.length + 1);
  const notes = other.filter((file) => isGameNote(relativePath(file)));
  const groups = [
    { label: "更多项目文件", files: notes },
    { label: "游戏工程文件", files: other.filter((file) => !notes.includes(file)) }
  ].filter((group) => group.files.length > 0);
  const allFiles = [...available, ...missingDrafts];
  const missingLabel = (filePath: string): string => {
    const relative = filePath.slice(project.root.length + 1);
    const known = KNOWN_CREATIVE_DOCUMENTS.find((item) => item.relativePath === relative);
    return `${known?.title ?? relative}（已删除草稿）`;
  };
  const selected = editor.selected?.startsWith(`${project.root}/`) === true && (allFiles.some((file) => file.path === editor.selected) || editor.buffers[editor.selected] !== undefined)
    ? editor.selected : creative[0]?.path ?? notes[0]?.path ?? allFiles[0]?.path;
  useEffect(() => {
    if (selected !== undefined && selected !== editor.selected) editor.onSelect(selected);
  }, [selected, editor.selected, editor.onSelect]);
  const buffer = selected === undefined ? undefined : editor.buffers[selected];
  const readError = (selected === undefined ? undefined : editor.errors[selected])
    ?? (fileReadError !== null && fileReadError !== undefined && fileReadError !== "" ? fileReadError : undefined);
  const retryRead = onRetryRead ?? editor.onRetry;
  const title = creative.find((file) => file.path === selected)?.title ?? selected?.split("/").at(-1) ?? "创作文稿";
  const dirty = isHumanDraft(buffer);
  const streaming = buffer?.source === "agent";
  const source = editor.mode === "source";
  const [missingCopyStatus, setMissingCopyStatus] = useState<string>();
  const bodyRef = useRef<HTMLElement>(null);
  useEffect(() => {
    setMissingCopyStatus(undefined);
    if (bodyRef.current !== null) bodyRef.current.scrollTop = 0;
  }, [selected]);
  const pick = editor.onPick ?? editor.onSelect;
  const navButton = (file: GameWorkspaceFile, label: string) => <button type="button" key={file.path} title={file.path} aria-current={file.path === selected ? "page" : undefined} onClick={() => { pick(file.path); }}><span>{label}</span>{isHumanDraft(editor.buffers[file.path]) && <><i /><span className="oh-hidden-text">未保存</span></>}</button>;
  return <div className="oh-game-documents">
    <nav aria-label="游戏创作文稿">{creative.map((file) => navButton(file, file.title))}{missingDrafts.map((file) => navButton(file, missingLabel(file.path)))}{groups.map((group) => <details key={group.label} open={group.files.some((file) => file.path === selected)}><summary>{group.label}</summary>{group.files.map((file) => navButton(file, relativePath(file)))}</details>)}</nav>
    <div className="oh-game-doc-picker"><WorkbenchSelect ariaLabel="选择游戏创作文稿" value={selected ?? ""} placeholder="创作文稿" options={[...creative.map((file) => ({ value: file.path, label: file.title })), ...missingDrafts.map((file) => ({ value: file.path, label: missingLabel(file.path) }))]} groups={groups.map((group) => ({ label: group.label, options: group.files.map((file) => ({ value: file.path, label: relativePath(file) })) }))} onChange={pick} /></div>
    <section ref={bodyRef} className="oh-game-document-body">
      <header><div><h2 title={selected}>{title}</h2>{dirty && <span className="oh-game-draft-label">本地草稿 · 尚未保存</span>}{!streaming && !dirty && buffer?.saving !== true && justSaved === true && <span className="oh-story-saved-pill" role="status"><CheckIcon size={13} />已保存</span>}</div><div>{buffer !== undefined && buffer.missing !== true && <>{dirty && <SaveButton saving={buffer.saving === true} editorRef={editor.textareaRef} onSave={() => { if (selected !== undefined) void editor.onSave(selected); }} />}<button type="button" aria-pressed={source} onClick={() => { editor.onMode(source ? "preview" : "source"); }}>{source ? "阅读文稿" : "编辑文稿"}</button></>}<button type="button" onClick={() => { if (selected === undefined) onChat(`我想讨论「${title}」这份创作设定。请先和我讨论思路。`); else editor.onDiscuss(selected, `我想讨论「${title}」这份创作设定。文稿：${selected}。请先和我讨论思路。`); }}>讨论</button></div></header>
      {selected === undefined ? <div className="oh-game-design-empty"><strong>把想法留在文稿里</strong><p>先和 AI 讨论故事、玩法和美术方向，已有的创作内容会出现在这里。</p><button type="button" onClick={() => { onChat("我想先梳理这个游戏的故事、核心玩法和美术方向，请和我讨论思路。"); }}>和 AI 讨论创作设定</button></div>
        : buffer === undefined ? <DocumentPending error={readError} onRetry={retryRead} />
          : <>
            {buffer.error !== undefined && <div className="oh-story-error" role="alert">{buffer.error}</div>}
            <ConflictNotice key={selected} title={title} buffer={buffer} onResolve={editor.onConflict} onUndo={editor.onUndoConflict} />
            {buffer.missing === true ? <div className="oh-game-design-empty"><p>文稿已从项目移除，你的草稿仍保留在当前会话中。「重新创建」会按原来的位置写回去。</p><textarea aria-label={`${title} 本地草稿`} value={buffer.content} readOnly /><div className="oh-story-missing-draft-actions">{editor.onRecreate !== undefined && <button type="button" disabled={buffer.saving === true} onClick={() => { editor.onRecreate?.(selected); }}>重新创建</button>}<button type="button" onClick={() => { void navigator.clipboard.writeText(buffer.content).then(() => { setMissingCopyStatus("已复制本地草稿。"); }).catch(() => { setMissingCopyStatus("复制暂不可用，请在上方文本框全选复制。"); }); }}>复制草稿</button><ConfirmButton label="放弃本地草稿" confirmLabel="确认放弃" onConfirm={() => { setMissingCopyStatus(undefined); editor.onDiscard(selected); }} /></div>{missingCopyStatus !== undefined && <p role="status">{missingCopyStatus}</p>}</div>
              : source ? <textarea readOnly={streaming} ref={editor.textareaRef} aria-label={title} data-document={selected} value={editorText(buffer.content)} spellCheck={selected.endsWith(".md")} onChange={(event) => { editor.onEdit(selected, event.target.value); }} onBlur={editor.onRememberPosition} onScroll={editor.onRememberPosition} onSelect={editor.onRememberPosition} />
                : selected.toLocaleLowerCase().endsWith(".md") ? <MarkdownPreview content={buffer.content} label={title} resolveImageSrc={resolveImageSrc} /> : <pre className="oh-game-source" aria-label={`${title} 源码`}>{buffer.content}</pre>}
          </>}
    </section>
  </div>;
}
