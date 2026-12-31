import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentBuffers, FilePayload } from "./document-buffers.js";
import { draftOverDisk, reopenConflict, settleConflict } from "./document-conflict.js";
import { isHumanDraft, type GameDocumentBuffer } from "./game-workspace-types.js";
import { message, type Message } from "./i18n.js";
import { failureDetail, json, WorkspaceRequestError } from "./request-error.js";
import { endpoint } from "./workbench-ui.js";

/** Why a save failed and what helps. Pressing 保存 again is advised only where it can work, and a reload only after the text is copied. */
function saveFailureMessage(reason: unknown): Message {
  if (!(reason instanceof WorkspaceRequestError)) return message("shell.document.saveFailed.unreachable");
  if (reason.status >= 500) return message("shell.document.saveFailed.notWritten");
  if (reason.code === undefined) return message("shell.document.saveFailed.refused");
  return message("shell.document.saveFailed.reason", { reason: reason.text });
}

const isRouteError = (reason: unknown, code: string): boolean => reason instanceof WorkspaceRequestError && reason.code === `oh-story/${code}`;

/** Saving a draft, and settling it when the file changed underneath. */
export function useDocumentSave({ buffersRef, setBuffers, saveLocks, readOrder }: DocumentBuffers, { sessionId, selected, reload, rememberEditorPosition }: {
  readonly sessionId: string;
  readonly selected: string | undefined;
  readonly reload: () => void;
  readonly rememberEditorPosition: () => void;
}) {
  /** The path whose save just finished, for as long as 已保存 shows. */
  const [savedPathNotice, setSavedPathNotice] = useState<string>();
  const savedNoticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { if (savedNoticeTimer.current !== undefined) globalThis.clearTimeout(savedNoticeTimer.current); }, []);
  /** `create` writes the draft of a removed file back to its path, and only while nothing is there. */
  const write = useCallback(async (path: string, submitted: GameDocumentBuffer, create = false): Promise<string | undefined> => {
    const change = (update: (buffer: GameDocumentBuffer) => GameDocumentBuffer): void => {
      setBuffers((current) => {
        const existing = current[path];
        return existing === undefined ? current : { ...current, [path]: update(existing) };
      });
    };
    const url = endpoint("file", sessionId, path);
    const post = async (content: string, guard: { readonly baseVersion: string } | { readonly create: true }): Promise<FilePayload> => json<FilePayload>(await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content, ...guard })
    }));
    change((buffer) => ({ ...buffer, saving: true, error: undefined }));
    try {
      let file: FilePayload;
      try {
        file = await post(submitted.content, create ? { create: true } : { baseVersion: submitted.version });
      } catch (reason) {
        if (!isRouteError(reason, "stale-version")) throw reason;
        const theirs = await json<FilePayload>(await fetch(url));
        const beside = draftOverDisk(submitted, theirs);
        if (beside.conflict !== undefined) {
          change((buffer) => ({ ...draftOverDisk(buffer, theirs), saving: false }));
          if (create) reload();
          return undefined;
        }
        // The same text under a new version, or one the draft's lines went into, so there is nothing to ask; or the
        // draft itself, so there is nothing to write.
        file = beside.source === "disk" ? theirs : await post(beside.content, { baseVersion: theirs.version });
      }
      rememberEditorPosition();
      change((latest) => {
        if (latest.source !== "human" || latest.saving !== true) return latest;
        if (latest.content === submitted.content) return { content: file.content, saved: file.content, source: "disk", version: file.version, saving: false };
        // What was typed meanwhile started from the submitted text.
        return { ...draftOverDisk({ ...latest, saved: submitted.content }, file), saving: false, settled: undefined };
      });
      if (savedNoticeTimer.current !== undefined) globalThis.clearTimeout(savedNoticeTimer.current);
      setSavedPathNotice(path);
      savedNoticeTimer.current = globalThis.setTimeout(() => {
        setSavedPathNotice((current) => current === path ? undefined : current);
      }, 1800);
      reload();
      return file.content;
    } catch (reason) {
      if (isRouteError(reason, "not-found")) {
        change((buffer) => ({ ...buffer, saving: false, missing: true, conflict: undefined }));
        reload();
      } else {
        change((buffer) => ({ ...buffer, saving: false, error: saveFailureMessage(reason), errorDetail: failureDetail(reason) }));
      }
      return undefined;
    } finally {
      readOrder.invalidate(path);
      saveLocks.current.delete(path);
    }
  }, [readOrder, reload, rememberEditorPosition, sessionId]);
  /** Saves a document unless it is saved; the text that is on disk then, or undefined when the draft did not get there. */
  const saveDocument = useCallback(async (path: string): Promise<string | undefined> => {
    const underWay = saveLocks.current.get(path);
    if (underWay !== undefined) return underWay;
    const buffer = buffersRef.current[path];
    if (buffer === undefined || buffer.missing === true) return undefined;
    if (!isHumanDraft(buffer)) return buffer.saved;
    const save = write(path, buffer);
    saveLocks.current.set(path, save);
    return save;
  }, [write]);
  /** Puts the draft of a removed document back at its path. */
  const recreateDocument = useCallback((path: string): void => {
    const buffer = buffersRef.current[path];
    if (buffer?.missing === true && !saveLocks.current.has(path)) saveLocks.current.set(path, write(path, buffer, true));
  }, [write]);
  /** 保存, pressed by the creator. It also leads to the question that has to be answered first. */
  const savePath = useCallback(async (path: string): Promise<void> => {
    setBuffers((current) => {
      const existing = current[path];
      return existing?.conflict?.theirs === undefined ? current
        : { ...current, [path]: { ...existing, conflict: { ...existing.conflict, savePressed: (existing.conflict.savePressed ?? 0) + 1 } } };
    });
    await saveDocument(path);
  }, [saveDocument, setBuffers]);
  const changeSelected = (change: (buffer: GameDocumentBuffer) => GameDocumentBuffer): void => {
    if (selected === undefined) return;
    setBuffers((current) => {
      const existing = current[selected];
      return existing === undefined ? current : { ...current, [selected]: change(existing) };
    });
  };
  const resolveConflict = (keepLocal: boolean): void => { changeSelected((buffer) => settleConflict(buffer, keepLocal)); };
  const undoConflict = (): void => { changeSelected(reopenConflict); };
  return { savePath, saveDocument, recreateDocument, savedPathNotice, resolveConflict, undoConflict };
}
