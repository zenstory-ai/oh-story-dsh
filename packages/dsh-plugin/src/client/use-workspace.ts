import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useLiveRefresh } from "./background-work.js";
import type { GameProject } from "./game-workspace-types.js";
import { json } from "./request-error.js";
import type { VideoProject } from "./video-studio.js";
import { workspaceEndpoint } from "./workbench-ui.js";

export interface WorkspaceFile {
  readonly path: string;
  readonly bytes: number;
  readonly version: string;
  readonly kind: "text" | "media";
  readonly mimeType?: string | undefined;
}
export interface WorkspacePayload {
  readonly cwd: string;
  readonly files: readonly WorkspaceFile[];
  readonly truncated?: boolean | undefined;
  readonly fileLimit?: number | undefined;
  readonly games: readonly GameProject[];
  readonly videos: readonly VideoProject[];
  readonly metadataErrors: readonly string[];
}

/** Apply-scoped pub/sub fan-out triggered on DSH `connection/reset` so mounted workbenches silently re-sync. */
export class WorkspaceReconnectSignal {
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

export const ReconnectSignalContext = createContext<WorkspaceReconnectSignal | undefined>(undefined);

/** How often the workspace is re-listed while the Session runs; see {@link useWorkspace}. */
const LIVE_WORKSPACE_REFRESH_MS = 4_000;

export function useWorkspace(sessionId: string, live: boolean): {
  readonly workspace: WorkspacePayload | undefined;
  readonly error: string | undefined;
  readonly loading: boolean;
  readonly reload: () => void;
} {
  const reconnect = useContext(ReconnectSignalContext);
  const [version, setVersion] = useState(0);
  const [workspace, setWorkspace] = useState<WorkspacePayload>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const listed = useRef<string | undefined>(undefined);
  const inFlight = useRef<AbortController | undefined>(undefined);
  const reload = useCallback(() => {
    setLoading(true);
    setVersion((value) => value + 1);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    inFlight.current = controller;
    void fetch(workspaceEndpoint(sessionId), { signal: controller.signal })
      .then((response) => json<WorkspacePayload>(response))
      .then((payload) => {
        // Cleared only on success: a quiet refresh that fails again must not blink the error away.
        setError(undefined);
        // An unchanged listing keeps the same object, so a quiet refresh re-renders nothing.
        const text = JSON.stringify(payload);
        if (text === listed.current) return;
        listed.current = text;
        setWorkspace(payload);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        // An aborted request settles after its successor started; only the owner clears the flag.
        if (inFlight.current === controller) inFlight.current = undefined;
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => { controller.abort(); };
  }, [sessionId, version]);
  // Writes by Role subagents, background jobs and scripts happen outside this Session's own tool
  // calls, so nothing here settles until the whole run ends (a Role can write for ten minutes).
  // While the Session or its background work runs, re-list the workspace quietly so new files reach
  // the tree.
  const refreshLive = useCallback((ended: boolean) => {
    if (!ended && (inFlight.current !== undefined || globalThis.document.visibilityState === "hidden")) return;
    setVersion((value) => value + 1);
  }, []);
  useLiveRefresh(live, LIVE_WORKSPACE_REFRESH_MS, refreshLive);
  useEffect(() => {
    let lastFocusRefresh = 0;
    const refreshQuietly = (): void => {
      if (globalThis.document?.visibilityState === "hidden" || inFlight.current !== undefined) return;
      const now = Date.now();
      if (now - lastFocusRefresh < 500) return;
      lastFocusRefresh = now;
      setVersion((value) => value + 1);
    };
    const onVisibilityChange = (): void => {
      if (globalThis.document?.visibilityState === "visible") refreshQuietly();
    };
    globalThis.document?.addEventListener("visibilitychange", onVisibilityChange);
    globalThis.addEventListener?.("focus", refreshQuietly);
    return () => {
      globalThis.document?.removeEventListener("visibilitychange", onVisibilityChange);
      globalThis.removeEventListener?.("focus", refreshQuietly);
    };
  }, []);
  useEffect(() => {
    if (reconnect === undefined) return;
    return reconnect.subscribe(() => {
      setVersion((value) => value + 1);
    });
  }, [reconnect]);
  return { workspace, error, loading, reload };
}
