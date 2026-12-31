import { useCallback, useMemo, useRef, type ComponentProps } from "react";
import type { CanvasViewport } from "./canvas-viewport.js";
import type { DocumentBuffers } from "./document-buffers.js";
import { DramaProductionView } from "./drama-production-view.js";
import type { DramaEpisodeProduction } from "./drama-production.js";
import { isHumanDraft } from "./game-workspace-types.js";
import { useI18n } from "./i18n.js";
import { runsForEpisode } from "./production-media-runs.js";
import type { CanvasPoint, ProductionJob, ProductionSequenceItem } from "./production-runtime.js";
import type { DramaEpisode } from "./use-drama-episode.js";
import { WorkbenchErrorBoundary } from "./workbench-error-boundary.js";
import type { WorkbenchActions, WorkbenchStore } from "./workbench-memory.js";
import { EpisodePending } from "./workbench-states.js";

/** The production view of one episode, with what the Session remembers about it. */
export function DramaEpisodePane({ sessionId, episode, production, buffers, useStore, actions, sessionRunning, mediaRuns, onStopMediaRun, queue, onNavigate, onOpenMedia, onContinueInChat, onSaveDocument, onDispatchPrompt, onOpenChat, onCancelTurn, onRemoveQueued, onRefresh }: {
  readonly episode: DramaEpisode;
  readonly production: DramaEpisodeProduction;
  readonly buffers: DocumentBuffers["buffers"];
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
} & Pick<ComponentProps<typeof DramaProductionView>, "sessionId" | "sessionRunning" | "mediaRuns" | "onStopMediaRun" | "queue" | "onNavigate" | "onOpenMedia" | "onContinueInChat" | "onSaveDocument" | "onDispatchPrompt" | "onOpenChat" | "onCancelTurn" | "onRemoveQueued" | "onRefresh">) {
  const { t } = useI18n();
  const { episodeDirectory, episodeReadPaths, episodeDocuments, pendingDocuments, episodeLoadFailure, cutListError, productionLibrary, productionVersions } = episode;
  const productionSection = useStore((memory) => memory.productionSection);
  const productionSelectedIds = useStore((memory) => memory.productionSelectedIds);
  const productionJobsByEpisode = useStore((memory) => memory.productionJobs);
  const productionSelectionsByEpisode = useStore((memory) => memory.productionSelections);
  const productionReferencesByEpisode = useStore((memory) => memory.productionReferences);
  const productionSequenceByEpisode = useStore((memory) => memory.productionSequence);
  const productionCanvasByEpisode = useStore((memory) => memory.productionCanvas);
  const productionViewportByEpisode = useStore((memory) => memory.productionViewport);
  const productionSelectedId = episodeDirectory === undefined ? undefined : productionSelectedIds[episodeDirectory];
  const productionJobs = episodeDirectory === undefined ? [] : productionJobsByEpisode[episodeDirectory] ?? [];
  const episodeMediaRuns = useMemo(() => runsForEpisode(mediaRuns ?? [], productionJobsByEpisode, episodeDirectory), [episodeDirectory, mediaRuns, productionJobsByEpisode]);
  const productionSelections = episodeDirectory === undefined ? {} : productionSelectionsByEpisode[episodeDirectory] ?? {};
  const productionReferences = episodeDirectory === undefined ? {} : productionReferencesByEpisode[episodeDirectory] ?? {};
  const productionSequence = episodeDirectory === undefined ? [] : productionSequenceByEpisode[episodeDirectory] ?? [];
  const productionCanvas = episodeDirectory === undefined ? {} : productionCanvasByEpisode[episodeDirectory] ?? {};
  const productionViewport = episodeDirectory === undefined ? undefined : productionViewportByEpisode[episodeDirectory];
  const setProductionSelectedId = useCallback((selectedId: string | undefined) => {
    if (episodeDirectory !== undefined) actions.setProductionSelectedIds((current) => ({ ...current, [episodeDirectory]: selectedId }));
  }, [actions, episodeDirectory]);
  const setProductionJobs = useCallback((jobs: ProductionJob[]) => {
    if (episodeDirectory !== undefined) actions.setProductionJobs((current) => ({ ...current, [episodeDirectory]: jobs }));
  }, [actions, episodeDirectory]);
  const setProductionSelections = useCallback((selections: Record<string, string>) => {
    if (episodeDirectory !== undefined) actions.setProductionSelections((current) => ({ ...current, [episodeDirectory]: selections }));
  }, [actions, episodeDirectory]);
  const setProductionReferences = useCallback((references: Record<string, string[]>) => {
    if (episodeDirectory !== undefined) actions.setProductionReferences((current) => ({ ...current, [episodeDirectory]: references }));
  }, [actions, episodeDirectory]);
  const setProductionSequence = useCallback((sequence: ProductionSequenceItem[]) => {
    if (episodeDirectory !== undefined) actions.setProductionSequence((current) => ({ ...current, [episodeDirectory]: sequence }));
  }, [actions, episodeDirectory]);
  const setProductionCanvas = useCallback((canvas: Record<string, CanvasPoint>) => {
    if (episodeDirectory !== undefined) actions.setProductionCanvas((current) => ({ ...current, [episodeDirectory]: canvas }));
  }, [actions, episodeDirectory]);
  const setProductionViewport = useCallback((viewport: CanvasViewport) => {
    if (episodeDirectory !== undefined) actions.setProductionViewport((current) => ({ ...current, [episodeDirectory]: viewport }));
  }, [actions, episodeDirectory]);
  const unsaved = useMemo(() => Object.fromEntries(episodeReadPaths.flatMap((path) => {
    const buffer = buffers[path];
    return buffer !== undefined && isHumanDraft(buffer) ? [[path, buffer.content] as const] : [];
  })), [buffers, episodeReadPaths]);
  // The view holds what the creator types and what an order waits for, so a document the Agent adds later must not take it away.
  const opened = useRef(false);
  if (pendingDocuments.length === 0) opened.current = true;
  const unreadPaths = useMemo(
    () => episodeReadPaths.filter((path) => episodeDocuments[path] === undefined && !(cutListError !== undefined && path.endsWith("/剪辑单.md"))),
    [cutListError, episodeDocuments, episodeReadPaths]
  );
  return <WorkbenchErrorBoundary label={t("drama.view")}>
    {!opened.current
      ? <EpisodePending error={episodeLoadFailure} onRefresh={onRefresh} />
      : <DramaProductionView
        sessionId={sessionId}
        production={production}
        documents={episodeDocuments}
        unreadPaths={unreadPaths}
        updatingPaths={episodeReadPaths.filter((path) => buffers[path]?.source === "agent")}
        unsaved={unsaved}
        onSaveDocument={onSaveDocument}
        cutListError={cutListError}
        documentError={episodeLoadFailure}
        sessionRunning={sessionRunning}
        mediaRuns={episodeMediaRuns}
        onStopMediaRun={onStopMediaRun}
        queue={queue}
        section={productionSection}
        selectedId={productionSelectedId}
        jobs={productionJobs}
        versions={productionVersions}
        libraryVersions={productionLibrary}
        selections={productionSelections}
        manualReferences={productionReferences}
        sequence={productionSequence}
        canvas={productionCanvas}
        viewport={productionViewport}
        onSectionChange={actions.setProductionSection}
        onSelect={setProductionSelectedId}
        onNavigate={onNavigate}
        onJobsChange={setProductionJobs}
        onSelectionsChange={setProductionSelections}
        onManualReferencesChange={setProductionReferences}
        onOpenMedia={onOpenMedia}
        onSequenceChange={setProductionSequence}
        onCanvasChange={setProductionCanvas}
        onViewportChange={setProductionViewport}
        onContinueInChat={onContinueInChat}
        onDispatchPrompt={onDispatchPrompt}
        onOpenChat={onOpenChat}
        onCancelTurn={onCancelTurn}
        onRemoveQueued={onRemoveQueued}
        onRefresh={onRefresh}
      />}
  </WorkbenchErrorBoundary>;
}
