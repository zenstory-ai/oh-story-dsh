import { useCallback, useEffect, useRef, useState } from "react";
import { conflictMessage, type DocumentBuffers, type FilePayload } from "./document-buffers.js";
import { insideComposer } from "./dsh-dom-contract.js";
import { isHumanDraft, keptDraft } from "./game-workspace-types.js";
import { json, WorkspaceRequestError } from "./request-error.js";
import { endpoint } from "./workbench-ui.js";

const SAVE_FAILED_MESSAGE = "没保存成功，你的改动还在，请再按一次保存。";

/** Saving a draft, and settling it when the file changed underneath. */
export function useDocumentSave({ buffers, buffersRef, setBuffers, saveLocks, readOrder }: DocumentBuffers, { sessionId, selected, reload, rememberEditorPosition }: {
  readonly sessionId: string;
  readonly selected: string | undefined;
  readonly reload: () => void;
  readonly rememberEditorPosition: () => void;
}) {
  /** The path whose save just finished, for as long as 已保存 shows. */
  const [savedPathNotice, setSavedPathNotice] = useState<string>();
  const savedNoticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { if (savedNoticeTimer.current !== undefined) globalThis.clearTimeout(savedNoticeTimer.current); }, []);
  const savePath = useCallback(async (path: string) => {
    if (saveLocks.current.has(path)) return;
    const submitted = buffersRef.current[path];
    if (submitted === undefined || submitted.missing === true || !isHumanDraft(submitted)) return;
    saveLocks.current.add(path);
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
                  message: conflictMessage(path),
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
              [path]: { ...existing, saving: false, error: SAVE_FAILED_MESSAGE, errorDetail: refreshError instanceof Error ? refreshError.message : String(refreshError) }
            };
          });
        }
      } else {
        setBuffers((current) => {
          const existing = current[path];
          return existing === undefined ? current : {
            ...current,
            [path]: { ...existing, saving: false, error: SAVE_FAILED_MESSAGE, errorDetail: reason instanceof Error ? reason.message : String(reason) }
          };
        });
      }
    } finally {
      readOrder.invalidate(path);
      saveLocks.current.delete(path);
    }
  }, [readOrder, reload, rememberEditorPosition, sessionId]);
  const resolveConflict = (keepLocal: boolean): void => {
    const conflict = selected === undefined ? undefined : buffers[selected]?.conflict;
    if (selected === undefined || conflict?.theirs === undefined || conflict.theirsVersion === undefined) return;
    const theirs = conflict.theirs;
    const theirsVersion = conflict.theirsVersion;
    setBuffers((current) => {
      const existing = current[selected];
      if (existing === undefined) return current;
      return {
        ...current,
        [selected]: keepLocal
          ? { ...existing, content: keptDraft(theirs, existing.content), saved: theirs, version: theirsVersion, source: "human", conflict: undefined }
          : { content: theirs, saved: theirs, source: "disk", version: theirsVersion }
      };
    });
  };
  return { savePath, savedPathNotice, resolveConflict };
}

/** ⌘S / Ctrl+S saves the selected draft while its text is on screen (`editing`). */
export function useSaveShortcut({ open, editing, selected, buffersRef, savePath }: {
  readonly open: boolean;
  readonly editing: boolean;
  readonly selected: string | undefined;
  readonly buffersRef: DocumentBuffers["buffersRef"];
  readonly savePath: (path: string) => Promise<void>;
}): void {
  useEffect(() => {
    if (!open) return;
    const saveShortcut = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLocaleLowerCase() !== "s") return;
      if (insideComposer(event.target)) return;
      if (!editing || selected === undefined) return;
      const activeBuffer = buffersRef.current[selected];
      if (activeBuffer?.source === "agent") {
        event.preventDefault();
        return;
      }
      if (activeBuffer?.missing === true || !isHumanDraft(activeBuffer)) return;
      event.preventDefault();
      void savePath(selected);
    };
    globalThis.addEventListener("keydown", saveShortcut);
    return () => { globalThis.removeEventListener("keydown", saveShortcut); };
  }, [buffersRef, editing, open, savePath, selected]);
}
