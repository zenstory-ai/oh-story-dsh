import { useCallback } from "react";
import { dramaPath, inDramaProject } from "../creative-paths.js";
import type { WorkspaceFile } from "./use-workspace.js";
import { endpoint } from "./workbench-ui.js";

function normalizeRelativeWorkspacePath(baseFilePath: string | undefined, rawSrc: string): string | undefined {
  const stripped = rawSrc.trim().split(/[?#]/u, 1)[0] ?? "";
  let decoded: string;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    decoded = stripped;
  }
  const cleaned = decoded.replaceAll("\\", "/");
  if (cleaned === "" || cleaned.startsWith("/") || /^[a-z][a-z0-9+.-]*:/iu.test(cleaned)) return undefined;
  const baseSegments = baseFilePath === undefined ? [] : baseFilePath.split("/").slice(0, -1);
  const combined = [...baseSegments, ...cleaned.split("/")];
  const resolved: string[] = [];
  for (const segment of combined) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (resolved.length === 0) return undefined;
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }
  return resolved.length === 0 ? undefined : resolved.join("/");
}

/** Resolves an image a document names, relative to that document, to its short-drama project or to the workspace root, to its media URL. */
export function useImageSrc({ sessionId, files, selected }: {
  readonly sessionId: string;
  readonly files: readonly WorkspaceFile[] | undefined;
  readonly selected: string | undefined;
}): (rawSrc: string, basePath?: string) => string | undefined {
  return useCallback((rawSrc: string, basePath?: string): string | undefined => {
    const trimmed = rawSrc.trim();
    if (trimmed === "") return undefined;
    if (/^https?:\/\//iu.test(trimmed)) return trimmed;
    if (trimmed.startsWith("/")) return trimmed;
    const effectiveBase = basePath ?? selected;
    const relativeResolved = normalizeRelativeWorkspacePath(effectiveBase, trimmed);
    const rootResolved = normalizeRelativeWorkspacePath(undefined, trimmed);
    const projectResolved = rootResolved === undefined ? undefined : inDramaProject(dramaPath(effectiveBase)?.project ?? "", rootResolved);
    const matched = [relativeResolved, projectResolved, rootResolved]
      .flatMap((path) => path === undefined ? [] : files?.find((file) => file.path === path) ?? [])[0];
    if (matched !== undefined) return endpoint("media", sessionId, matched.path, matched.version);
    const targetPath = relativeResolved ?? rootResolved;
    return targetPath === undefined ? undefined : endpoint("media", sessionId, targetPath);
  }, [files, selected, sessionId]);
}
