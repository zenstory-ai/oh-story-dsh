import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentBuffers, FilePayload } from "./document-buffers.js";
import { reopenConflict, settleConflict } from "./document-conflict.js";
import { isHumanDraft, type GameDocumentBuffer } from "./game-workspace-types.js";
import { message } from "./i18n.js";
import { failureDetail, json, WorkspaceRequestError } from "./request-error.js";
import { endpoint } from "./workbench-ui.js";

const SAVE_FAILED_MESSAGE = message("shell.document.saveFailed");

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
  const write = useCallback(async (path: string, submitted: GameDocumentBuffer): Promise<string | undefined> => {
    setBuffers((current) => {
      const existing = current[path];
      return existing === undefined ? current : { ...current, [path]: { ...existing, saving: true, error: undefined } };
    });
    try {
      const file = await json<FilePayload>(await fetch(endpoint("file", sessionId, path), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: submitted.content, baseVersion: submitted.version })
      }));
      rememberEditorPosition();
      setBuffers((current) => {
        const latest = current[path];
        if (latest?.source !== "human" || latest.saving !== true) return current;
        const unchanged = latest.content === submitted.content;
        return {
          ...current,
          [path]: {
            content: unchanged ? file.content : latest.content,
            saved: file.content,
            source: unchanged ? "disk" : "human",
            version: file.version,
            saving: false
          }
        };
      });
      if (savedNoticeTimer.current !== undefined) globalThis.clearTimeout(savedNoticeTimer.current);
      setSavedPathNotice(path);
      savedNoticeTimer.current = globalThis.setTimeout(() => {
        setSavedPathNotice((current) => current === path ? undefined : current);
      }, 1800);
      reload();
      return submitted.content;
    } catch (reason) {
      if (reason instanceof WorkspaceRequestError && reason.code === "oh-story/stale-version") {
        try {
          const theirs = await json<FilePayload>(await fetch(endpoint("file", sessionId, path)));
          setBuffers((current) => {
            const latest = current[path];
            if (latest === undefined) return current;
            return {
              ...current,
              [path]: {
                ...latest,
                saving: false,
                conflict: {
                  theirs: theirs.content,
                  theirsVersion: theirs.version
                }
              }
            };
          });
        } catch (refreshError) {
          setBuffers((current) => {
            const existing = current[path];
            return existing === undefined ? current : {
              ...current,
              [path]: { ...existing, saving: false, error: SAVE_FAILED_MESSAGE, errorDetail: failureDetail(refreshError) }
            };
          });
        }
      } else {
        setBuffers((current) => {
          const existing = current[path];
          return existing === undefined ? current : {
            ...current,
            [path]: { ...existing, saving: false, error: SAVE_FAILED_MESSAGE, errorDetail: failureDetail(reason) }
          };
        });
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
  const savePath = useCallback(async (path: string): Promise<void> => { await saveDocument(path); }, [saveDocument]);
  const changeSelected = (change: (buffer: GameDocumentBuffer) => GameDocumentBuffer): void => {
    if (selected === undefined) return;
    setBuffers((current) => {
      const existing = current[selected];
      return existing === undefined ? current : { ...current, [selected]: change(existing) };
    });
  };
  const resolveConflict = (keepLocal: boolean): void => { changeSelected((buffer) => settleConflict(buffer, keepLocal)); };
  const undoConflict = (): void => { changeSelected(reopenConflict); };
  return { savePath, saveDocument, savedPathNotice, resolveConflict, undoConflict };
}
