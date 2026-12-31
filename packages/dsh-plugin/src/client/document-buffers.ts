import { useCallback, useEffect, useRef, useState } from "react";
import { FileReadOrder } from "./client-runtime.js";
import { isHumanDraft, type GameDocumentBuffer as FileBuffer } from "./game-workspace-types.js";
import { message, type UiText } from "./i18n.js";
import { failureDetail, json } from "./request-error.js";
import { useStableCallback } from "./use-stable-callback.js";
import type { WorkspaceFile, WorkspacePayload } from "./use-workspace.js";
import { endpoint } from "./workbench-ui.js";
import type { WorkbenchActions, WorkbenchStore } from "./workbench-memory.js";

export interface FilePayload {
  readonly path: string;
  readonly content: string;
  readonly bytes: number;
  readonly version: string;
}

const READ_FAILED_MESSAGE = message("shell.document.readFailed");

/** The Session's open documents: their text, and which reads and saves are under way. */
export function useDocumentBuffers(useStore: WorkbenchStore, actions: WorkbenchActions) {
  const buffers = useStore((memory) => memory.buffers);
  const buffersRef = useRef<Record<string, FileBuffer>>({});
  const [creativeLoadAttempt, setCreativeLoadAttempt] = useState(0);
  const [fileReadAttempts, setFileReadAttempts] = useState<Readonly<Record<string, number>>>({});
  /** Why each document could not be read, with the technical words, shown behind 详情. */
  const [fileReadErrors, setFileReadErrors] = useState<Readonly<Record<string, UiText>>>({});
  const retryReadFile = useCallback((path: string): void => {
    setFileReadErrors((current) => {
      if (!(path in current)) return current;
      const next = { ...current };
      delete next[path];
      return next;
    });
    setFileReadAttempts((current) => ({ ...current, [path]: (current[path] ?? 0) + 1 }));
  }, []);
  /** Read again every preloaded document that failed or went stale. */
  const retryPreload = useCallback((): void => { setCreativeLoadAttempt((current) => current + 1); }, []);
  /** The saves under way, by path. */
  const saveLocks = useRef(new Map<string, Promise<string | undefined>>());
  const [readOrder] = useState(() => new FileReadOrder());
  useEffect(() => { buffersRef.current = buffers; }, [buffers]);
  return {
    buffers, buffersRef, setBuffers: actions.setBuffers,
    fileReadErrors, setFileReadErrors, fileReadAttempts, retryReadFile, creativeLoadAttempt, retryPreload,
    saveLocks, readOrder
  };
}

export type DocumentBuffers = ReturnType<typeof useDocumentBuffers>;

/** Reads the selected document and the ones its workbench shows, and marks drafts whose file is gone. */
export function useDocumentLoading({ buffersRef, setBuffers, fileReadErrors, setFileReadErrors, fileReadAttempts, creativeLoadAttempt, saveLocks, readOrder }: DocumentBuffers, {
  sessionId, workspace, workspaceLoading, sessionRunning, selected, selectedFile, preloadPaths, activityPaths, settledPath, rememberEditorPosition
}: {
  readonly sessionId: string;
  readonly workspace: WorkspacePayload | undefined;
  readonly workspaceLoading: boolean;
  readonly sessionRunning: boolean;
  readonly selected: string | undefined;
  readonly selectedFile: WorkspaceFile | undefined;
  readonly preloadPaths: readonly string[];
  /** Documents the Agent is writing now; the disk copy must not replace their preview. */
  readonly activityPaths: ReadonlySet<string>;
  readonly settledPath: string | undefined;
  readonly rememberEditorPosition: () => void;
}): void {
  const latestActivityPaths = useRef(activityPaths);
  latestActivityPaths.current = activityPaths;
  const selectedDiskVersion = selectedFile?.version;
  const selectedMedia = selectedFile?.kind === "media";
  const selectedInActivity = selected !== undefined && activityPaths.has(selected);
  const selectedReadAttempt = selected === undefined ? 0 : fileReadAttempts[selected] ?? 0;

  useEffect(() => {
    if (workspace === undefined || workspaceLoading) return;
    const paths = new Set(workspace.files.map((file) => file.path));
    setBuffers((current) => {
      let changed = false;
      const next = { ...current };
      for (const [path, value] of Object.entries(current)) {
        if (paths.has(path) || activityPaths.has(path)) continue;
        // A write that just settled is on disk before the workspace reload lists it; keep its
        // preview (and so the selection) until then. A denied write never settles and is pruned.
        if (value.source === "agent" && sessionRunning && path === settledPath) continue;
        if (isHumanDraft(value)) {
          if (value.missing !== true) {
            next[path] = { ...value, missing: true, error: message("shell.document.removed") };
            changed = true;
          }
        } else {
          delete next[path];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [activityPaths, sessionRunning, settledPath, workspace, workspaceLoading]);

  const acceptFile = useCallback((file: FilePayload) => {
    if (latestActivityPaths.current.has(file.path)) return;
    setFileReadErrors((current) => {
      if (!(file.path in current)) return current;
      const next = { ...current };
      delete next[file.path];
      return next;
    });
    setBuffers((current) => {
      const existing = current[file.path];
      if (existing !== undefined && isHumanDraft(existing)) {
        if (existing.version === file.version) {
          return { ...current, [file.path]: { ...existing, missing: false, error: undefined, conflict: undefined } };
        }
        return {
          ...current,
          [file.path]: {
            ...existing,
            missing: false,
            error: undefined,
            conflict: {
              theirs: file.content,
              theirsVersion: file.version
            }
          }
        };
      }
      return {
        ...current,
        [file.path]: { content: file.content, saved: file.content, source: "disk", version: file.version, settled: existing?.settled }
      };
    });
  }, [setBuffers]);

  useEffect(() => {
    if (selected === undefined || selectedMedia || selectedDiskVersion === undefined || selectedInActivity) return;
    const controller = new AbortController();
    setFileReadErrors((current) => {
      if (!(selected in current)) return current;
      const next = { ...current };
      delete next[selected];
      return next;
    });
    setBuffers((current) => {
      const existing = current[selected];
      return existing === undefined ? current : { ...current, [selected]: { ...existing, error: undefined } };
    });
    const acceptRead = readOrder.begin(selected);
    void fetch(endpoint("file", sessionId, selected), { signal: controller.signal })
      .then((response) => json<FilePayload>(response))
      .then((file) => {
        if (controller.signal.aborted || saveLocks.current.has(selected) || !acceptRead()) return;
        rememberEditorPosition();
        acceptFile(file);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || saveLocks.current.has(selected) || !acceptRead()) return;
        const detail = failureDetail(reason);
        setFileReadErrors((current) => ({ ...current, [selected]: detail }));
        setBuffers((current) => {
          const existing = current[selected];
          return existing === undefined ? current : {
            ...current,
            [selected]: { ...existing, error: READ_FAILED_MESSAGE, errorDetail: detail }
          };
        });
      });
    return () => { controller.abort(); };
  }, [acceptFile, readOrder, rememberEditorPosition, selected, selectedDiskVersion, selectedInActivity, selectedMedia, selectedReadAttempt, sessionId, setBuffers]);

  // Each document settles independently. An unreadable optional cut list must not hide the episode.
  const failedRead = useStableCallback((path: string) => fileReadErrors[path] !== undefined);
  useEffect(() => {
    const missing = preloadPaths.filter((path) => {
      const current = buffersRef.current[path];
      const file = workspace?.files.find((item) => item.path === path);
      if (activityPaths.has(path)) return false;
      return current === undefined || current.source === "agent" || current.missing === true || failedRead(path)
        || (current.version !== file?.version && current.content === current.saved);
    });
    if (missing.length === 0) return;
    const controller = new AbortController();
    void Promise.all(missing.map(async (path) => {
      const acceptRead = readOrder.begin(path);
      try {
        const file = await json<FilePayload>(await fetch(endpoint("file", sessionId, path), { signal: controller.signal }));
        if (!controller.signal.aborted && !saveLocks.current.has(path) && acceptRead()) acceptFile(file);
      } catch (reason) {
        if (!controller.signal.aborted && !saveLocks.current.has(path) && acceptRead()) setFileReadErrors((current) => ({ ...current, [path]: failureDetail(reason) }));
      }
    }));
    return () => { controller.abort(); };
  }, [acceptFile, activityPaths, creativeLoadAttempt, failedRead, preloadPaths, readOrder, sessionId, setBuffers, workspace?.files]);
}
