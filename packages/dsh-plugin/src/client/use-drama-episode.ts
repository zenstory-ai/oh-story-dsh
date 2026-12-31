import { useMemo } from "react";
import { dramaPath, isDeliveryDocument } from "../creative-paths.js";
import { createPathOrder } from "../manuscript.js";
import { CREATIVE_STARTERS } from "./creative-starters.js";
import type { DocumentBuffers } from "./document-buffers.js";
import {
  creatorDocumentPaths,
  episodeDirectoryForPath,
  episodeProject,
  isCreatorDocumentPath,
  parseEpisodeProduction,
  productionDocumentContent,
  productionKnownTargets,
  resolveMediaTargetIds,
  targetDisplayName
} from "./drama-production.js";
import type { WorkbenchMode } from "./file-activity.js";
import type { I18n, UiText } from "./i18n.js";
import { mediaBelongsToEpisode, mediaTargetFromPath, type ProductionMediaVersion } from "./production-runtime.js";
import type { WorkspacePayload } from "./use-workspace.js";
import type { WorkbenchStore } from "./workbench-memory.js";
import { endpoint } from "./workbench-ui.js";

/** The workspace's own project first, then the others and their episodes in the tree's order. */
function sortEpisodes(episodes: readonly string[]): string[] {
  const inOrder = createPathOrder();
  return [...episodes].sort((left, right) => Number(episodeProject(left) !== "") - Number(episodeProject(right) !== "") || inOrder(left, right));
}

/** The short-drama episode on screen, read from its documents and media. */
export function useDramaEpisode({ sessionId, workspace, workbench, selected, documents: { buffers, fileReadErrors }, useStore }: {
  readonly sessionId: string;
  readonly workspace: WorkspacePayload | undefined;
  readonly workbench: WorkbenchMode;
  readonly selected: string | undefined;
  readonly documents: Pick<DocumentBuffers, "buffers" | "fileReadErrors">;
  readonly useStore: WorkbenchStore;
}) {
  const dramaEpisode = useStore((memory) => memory.dramaEpisode);
  const dramaEpisodes = useMemo(() => sortEpisodes([...new Set((workspace?.files ?? [])
    .filter((file) => isCreatorDocumentPath(file.path))
    .flatMap((file) => { const directory = episodeDirectoryForPath(file.path); return directory === undefined ? [] : [directory]; }))]), [workspace?.files]);
  const selectedEpisode = episodeDirectoryForPath(selected);
  const episodeDirectory = workbench === "drama"
    ? dramaEpisode !== undefined && dramaEpisodes.includes(dramaEpisode) ? dramaEpisode : selectedEpisode ?? dramaEpisodes[0]
    : selectedEpisode;
  const productionAvailable = episodeDirectory !== undefined && (workbench === "drama" || (selected !== undefined && isCreatorDocumentPath(selected)));
  const episodeDocumentPaths = useMemo(
    () => episodeDirectory === undefined ? [] : creatorDocumentPaths(workspace?.files.filter((file) => file.kind === "text") ?? [], episodeDirectory),
    [episodeDirectory, workspace?.files]
  );
  const episodeReadPaths = useMemo(() => {
    if (episodeDirectory === undefined) return episodeDocumentPaths;
    const cutListPath = `${episodeDirectory}/剪辑单.md`;
    const hasCutList = workspace?.files.some((file) => file.kind === "text" && file.path === cutListPath) === true;
    return hasCutList ? [...episodeDocumentPaths, cutListPath] : episodeDocumentPaths;
  }, [episodeDirectory, episodeDocumentPaths, workspace?.files]);
  const cutListPath = episodeReadPaths.find((path) => path.endsWith("/剪辑单.md"));
  const cutListError = cutListPath === undefined ? undefined : fileReadErrors[cutListPath];
  const episodeDocuments = useMemo(() => Object.fromEntries(episodeReadPaths.flatMap((path) => {
    if (path === cutListPath && cutListError !== undefined) return [];
    const content = productionDocumentContent(buffers[path]);
    return content === undefined ? [] : [[path, content] as const];
  })), [buffers, cutListError, cutListPath, episodeReadPaths]);
  const episodeProduction = useMemo(
    () => episodeDirectory === undefined ? undefined : parseEpisodeProduction(episodeDocuments, episodeDirectory),
    [episodeDirectory, episodeDocuments]
  );
  const project = episodeProject(episodeDirectory ?? "");
  const productionLibrary = useMemo(() => (workspace?.files ?? []).flatMap((file): ProductionMediaVersion[] => {
    if (file.kind !== "media" || isDeliveryDocument(file.path)) return [];
    // Another project's pictures belong to another story: they are neither versions nor references here.
    const drama = dramaPath(file.path);
    if (drama?.project !== project || !/^(?:剧集|交付)\//u.test(drama.inProject)) return [];
    const kind: ProductionMediaVersion["kind"] = file.mimeType?.startsWith("image/") === true
      ? "image"
      : file.mimeType?.startsWith("audio/") === true
        ? "audio"
        : "video";
    const targetId = file.path.toLocaleUpperCase().match(/(?:SHOT|IMG|MOTION|VISUAL|GROUP|MUSIC)-[A-Z0-9-]+/u)?.[0]
      ?? file.path.split("/").at(-2)
      ?? "PROJECT-MEDIA";
    return [{
      id: `workspace:${file.path}:${file.version}`,
      targetId,
      kind,
      url: endpoint("media", sessionId, file.path, file.version),
      path: file.path
    }];
  }), [project, sessionId, workspace?.files]);
  const productionVersions = useMemo(() => {
    if (episodeProduction === undefined) return [];
    const knownTargets = productionKnownTargets(episodeProduction);
    return productionLibrary.flatMap((version) => {
      if (version.path === undefined || !mediaBelongsToEpisode(version.path, episodeProduction.episodeDirectory)) return [];
      const matched = mediaTargetFromPath(version.path, knownTargets);
      // Drama Skills 0.7+ renders the assembled cut into 制作成果/成片/ (excluding 制作成果/成片/分段/,
      // 制作成果/成片/规格统一/, and 叠层.webm); earlier native compositions wrote 成片-<job>.mp4.
      const composition = /(?:^|\/)成片-[^/]+\.mp4$/iu.test(version.path)
        || (/(?:^|\/)制作成果\/成片\/[^/]+\.mp4$/iu.test(version.path) && !/(?:^|\/)叠层\.webm$/iu.test(version.path));
      if (matched === undefined && !composition) return [];
      if (matched === undefined) return [{ ...version, targetId: episodeProduction.episodeDirectory }];
      const resolvedTargets = resolveMediaTargetIds(episodeProduction, matched);
      const targets = resolvedTargets.length > 0 ? resolvedTargets : [matched];
      return targets.map((targetId) => ({ ...version, targetId }));
    });
  }, [episodeProduction, productionLibrary]);
  const pendingDocuments = episodeDocumentPaths.filter((path) => episodeDocuments[path] === undefined);
  const episodeLoadFailure = episodeDocumentPaths.map((path) => fileReadErrors[path]).find((error) => error !== undefined);
  return {
    dramaEpisodes, episodeDirectory, productionAvailable, episodeReadPaths, episodeDocuments, episodeProduction,
    pendingDocuments, episodeLoadFailure, cutListError, productionLibrary, productionVersions
  };
}

export type DramaEpisode = ReturnType<typeof useDramaEpisode>;

/** What 对话 opens with when the creator discusses the episode or one of its targets. */
export function dramaDiscussionPrompt({ t }: I18n, { episodeDirectory, episodeProduction, episodeDocuments }: DramaEpisode, targetId: string | undefined): string | undefined {
  let title: UiText | undefined;
  if (targetId !== undefined && episodeProduction !== undefined) {
    const resolved = targetDisplayName(episodeProduction, targetId, episodeDocuments);
    title = resolved !== targetId || episodeProduction.targets.has(targetId) ? resolved : undefined;
  }
  return title === undefined
    ? episodeDirectory === undefined ? t(CREATIVE_STARTERS.drama) : undefined
    : t("drama.draft.discuss", { episode: episodeDirectory === undefined ? t("drama.draft.thisEpisode") : [episodeProject(episodeDirectory), episodeDirectory.split("/").at(-1)].filter(Boolean).join(" "), title });
}
