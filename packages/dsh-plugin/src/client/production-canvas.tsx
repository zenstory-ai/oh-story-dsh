import { useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { DramaDocumentTarget, DramaEpisodeProduction } from "./drama-production.js";
import type { OrderNoteFor } from "./drama-service-note.js";
import { jobUnfinished, PRODUCTION_STATUS_LABELS, type CanvasPoint, type ProductionJob, type ProductionMediaVersion } from "./production-runtime.js";
import { FAR_ZOOM, initialReadableViewport, type CanvasViewport } from "./canvas-viewport.js";
import { productionCanvasEdges, productionCanvasNodes, type ProductionCanvasNode } from "./production-canvas-model.js";
import { nodeRects, useInfiniteCanvas } from "./use-infinite-canvas.js";
import { CloseIcon, MinusIcon, PlusIcon } from "./workbench-icons.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

export type DramaMediaVersion = Omit<ProductionMediaVersion, "kind"> & {
  readonly kind: ProductionMediaVersion["kind"] | "audio";
};

const AUDIO_FILE_PATTERN = /\.(?:mp3|wav|m4a|aac|ogg|flac|opus)$/iu;
const INTERACTIVE_NODE_DESCENDANTS = "button, a, video, audio, input, select, textarea";

export function isAudioMediaVersion(version: DramaMediaVersion): boolean {
  return version.kind === "audio" || (version.path !== undefined && AUDIO_FILE_PATTERN.test(version.path));
}

function versionsForNode(node: ProductionCanvasNode, versions: readonly DramaMediaVersion[]): DramaMediaVersion[] {
  const seen = new Set<string>();
  const result: DramaMediaVersion[] = [];
  for (const version of versions) {
    const matches = version.targetId === node.id
      || (node.groupId !== undefined && version.targetId === node.groupId)
      || (node.motionId !== undefined && version.targetId === node.motionId);
    if (!matches || seen.has(version.id)) continue;
    seen.add(version.id);
    result.push(version);
  }
  return result;
}

function selectCanvasVersion(
  node: ProductionCanvasNode,
  versions: readonly DramaMediaVersion[],
  selections: Readonly<Record<string, string>>
): DramaMediaVersion | undefined {
  const explicit = selections[node.id]
    ?? (node.groupId === undefined ? undefined : selections[node.groupId])
    ?? (node.motionId === undefined ? undefined : selections[node.motionId]);
  return versions.find((version) => version.id === explicit) ?? versions.at(-1);
}

export type CanvasNodeFilter = "all" | "pending" | "ready";

const CANVAS_FILTERS: ReadonlyArray<{ readonly value: CanvasNodeFilter; readonly label: string }> = [
  { value: "all", label: "全部" },
  { value: "pending", label: "还没有画面" },
  { value: "ready", label: "已生成" }
];

/** Decide whether a canvas node matches the lightweight status filter (non-matching nodes dim, never unmount). */
export function canvasNodeMatchesFilter(
  node: Pick<ProductionCanvasNode, "kind">,
  versions: readonly DramaMediaVersion[],
  filter: CanvasNodeFilter
): boolean {
  if (filter === "all") return true;
  if (filter === "ready") return versions.length > 0;
  return node.kind !== "story" && versions.length === 0;
}

export interface ProductionCanvasProps {
  readonly production: DramaEpisodeProduction;
  readonly selectedId: string | undefined;
  readonly canvas: Readonly<Record<string, CanvasPoint>>;
  /** Undefined until the creator pans or zooms this episode; the first view then frames the nodes. */
  readonly viewport: CanvasViewport | undefined;
  readonly onSelect: (id: string | undefined) => void;
  readonly updatingPaths?: readonly string[] | undefined;
  readonly onNavigate: (target: DramaDocumentTarget) => void;
  readonly onCanvasChange: (canvas: Record<string, CanvasPoint>) => void;
  readonly onViewportChange: (viewport: CanvasViewport) => void;
  /** Existing DSH-owned media only. The canvas never invents generated results. */
  readonly versions?: readonly DramaMediaVersion[] | undefined;
  readonly jobs?: readonly ProductionJob[] | undefined;
  readonly selections?: Readonly<Record<string, string>> | undefined;
  readonly documents?: Readonly<Record<string, string>> | undefined;
  /** Shown while 图片提示词.md or 视频提示词.md was not read yet, as no card can say then that its prompt or picture is missing. */
  readonly readingImagePrompts?: string | undefined;
  readonly readingVideoPrompts?: string | undefined;
  readonly initialFilter?: CanvasNodeFilter | undefined;
  readonly onSelectionsChange?: ((value: Record<string, string>) => void) | undefined;
  readonly onPrepare?: ((targetId: string, kind: "image" | "video", prompt: string, card?: string) => void | Promise<void>) | undefined;
  /** Keys of the buttons whose order is being checked or sent, such as `image:<target>`. */
  readonly submittingIds?: ReadonlySet<string> | undefined;
  readonly orderNote?: OrderNoteFor | undefined;
  readonly onWriteImagePrompts?: ((node: ProductionCanvasNode) => void | Promise<void>) | undefined;
  readonly onOpenMedia?: ((path: string) => void) | undefined;
  readonly onContinueInChat?: ((targetId: string) => void) | undefined;
}

export function ProductionCanvas(props: ProductionCanvasProps) {
  const [filter, setFilter] = useState<CanvasNodeFilter>(props.initialFilter ?? "all");
  const nodes = useMemo(() => productionCanvasNodes(props.production, props.documents, props.readingImagePrompts !== undefined), [props.documents, props.production, props.readingImagePrompts]);
  const edges = useMemo(
    () => productionCanvasEdges(props.production, new Set(nodes.map((node) => node.id))),
    [props.production, nodes]
  );
  const versions = props.versions ?? [];
  const selections = props.selections ?? {};
  const navigate = (node: ProductionCanvasNode) => {
    if (node.target !== undefined && !props.updatingPaths?.includes(node.target.path)) props.onNavigate(node.target);
  };

  const canvas = useInfiniteCanvas({
    nodes,
    positions: props.canvas,
    viewport: props.viewport,
    selectedId: props.selectedId,
    activateOnSpace: true,
    clearSelectionOnEscape: true,
    defaultViewport: (_rects, size, positions) => initialReadableViewport(nodeRects(readableNodes(nodes), positions), size),
    onActivate: navigate,
    onCommit: (patch) => {
      if (patch.positions !== undefined) props.onCanvasChange(patch.positions);
      if (patch.viewport !== undefined) props.onViewportChange(patch.viewport);
      if (patch.selectedId !== undefined) props.onSelect(patch.selectedId ?? undefined);
    }
  });

  const nodeVersionsById = useMemo(
    () => new Map(nodes.map((node) => [node.id, versionsForNode(node, versions)] as const)),
    [nodes, versions]
  );
  const dimmedIds = useMemo(() => {
    const set = new Set<string>();
    if (filter === "all") return set;
    for (const node of nodes) {
      const nodeVersions = nodeVersionsById.get(node.id) ?? [];
      if (!canvasNodeMatchesFilter(node, nodeVersions, filter)) set.add(node.id);
    }
    return set;
  }, [filter, nodes, nodeVersionsById]);

  const selectedNode = nodes.find((node) => node.id === props.selectedId);
  const gridSize = 20 * canvas.viewport.zoom;

  return <section
    className="oh-story-canvas-shell"
    aria-label="短剧故事与镜头无限画布"
    onKeyDown={(event) => {
      // The note beside a button takes Escape itself.
      if (event.target instanceof Element && event.target.closest(".oh-drama-service-note") !== null) return;
      canvas.onCanvasKeyDown(event);
    }}
  >
    <div className="oh-story-canvas-toolbar">
      <div className="oh-story-canvas-help" id="oh-story-canvas-help">拖动空白处平移 · 滚轮缩放 · 方向键移动卡片 · 双击打开原文</div>
      <div className="oh-story-canvas-filter" role="group" aria-label="筛选画布节点">
        {CANVAS_FILTERS.map((option) => {
          const matchCount = option.value === "all"
            ? nodes.length
            : nodes.filter((node) => canvasNodeMatchesFilter(node, nodeVersionsById.get(node.id) ?? [], option.value)).length;
          return (
            <WorkbenchTooltip key={option.value} label={`${String(matchCount)} 项`}>
              <button type="button" aria-pressed={filter === option.value} onClick={() => { setFilter(option.value); }}>{option.label}</button>
            </WorkbenchTooltip>
          );
        })}
      </div>
      <div className="oh-story-canvas-controls">
        <WorkbenchTooltip label="缩小画布" keys={["-"]}><button type="button" aria-label="缩小画布" onClick={canvas.zoomOut}><MinusIcon /></button></WorkbenchTooltip>
        <WorkbenchTooltip label="重置缩放到 100%"><button type="button" className="oh-canvas-zoom-readout" aria-label="重置缩放到 100%" aria-live="polite" onClick={canvas.resetZoom}>{Math.round(canvas.viewport.zoom * 100)}%</button></WorkbenchTooltip>
        <WorkbenchTooltip label="放大画布" keys={["+"]}><button type="button" aria-label="放大画布" onClick={canvas.zoomIn}><PlusIcon /></button></WorkbenchTooltip>
        <WorkbenchTooltip label="显示全部卡片" keys={["0"]}><button type="button" onClick={canvas.fitAll}>适应</button></WorkbenchTooltip>
        <span className="oh-canvas-controls-sep" aria-hidden="true" />
        <WorkbenchTooltip label="把卡片放回默认位置"><button type="button" onClick={canvas.resetLayout}>复位</button></WorkbenchTooltip>
        {canvas.canUndoReset && <WorkbenchTooltip label="恢复复位前的位置"><button type="button" onClick={canvas.undoResetLayout}>撤销复位</button></WorkbenchTooltip>}
      </div>
    </div>
    <div
      ref={canvas.viewportRef}
      className="oh-story-canvas-viewport"
      role="application"
      aria-roledescription="无限画布"
      aria-label="画布视野"
      aria-describedby="oh-story-canvas-help"
      tabIndex={0}
      data-panning={canvas.panning || undefined}
      style={{ backgroundPosition: `${String(canvas.viewport.x)}px ${String(canvas.viewport.y)}px`, backgroundSize: `${String(gridSize)}px ${String(gridSize)}px` }}
      onPointerDown={canvas.startPan}
      onKeyDown={canvas.onViewportKeyDown}
    >
      <div className="oh-story-canvas" data-far={canvas.viewport.zoom < FAR_ZOOM || undefined} style={{ transform: `translate(${String(canvas.viewport.x)}px, ${String(canvas.viewport.y)}px) scale(${String(canvas.viewport.zoom)})` }}>
        <CanvasGroupLabels nodes={nodes} />
        <svg aria-hidden="true">{edges.map((edge) => {
          const from = nodes.find((node) => node.id === edge.from);
          const to = nodes.find((node) => node.id === edge.to);
          const a = from === undefined ? undefined : canvas.positions[from.id];
          const b = to === undefined ? undefined : canvas.positions[to.id];
          if (a === undefined || b === undefined || from === undefined || to === undefined) return null;
          const y1 = a.y + from.height / 2;
          const y2 = b.y + to.height / 2;
          const x1 = a.x + from.width;
          const bend = Math.max(60, Math.abs(b.x - x1) / 2);
          const active = edge.to === props.selectedId || edge.from === props.selectedId;
          const edgeDimmed = dimmedIds.has(edge.from) || dimmedIds.has(edge.to);
          return <g data-edge-kind={edge.kind} data-dimmed={edgeDimmed ? "true" : undefined} key={`${edge.kind}:${edge.from}:${edge.to}`}>
            <path className="oh-story-canvas-edge" data-active={active || undefined} d={`M ${String(x1)} ${String(y1)} C ${String(x1 + bend)} ${String(y1)}, ${String(b.x - bend)} ${String(y2)}, ${String(b.x)} ${String(y2)}`} />
            <text className="oh-story-canvas-edge-label" data-active={active || undefined} x={(x1 + b.x) / 2} y={(y1 + y2) / 2 - 7}>{edge.label}</text>
          </g>;
        })}</svg>
        {nodes.map((node) => <CanvasNodeCard
          key={node.id}
          node={node}
          reading={node.kind === "shot" ? props.readingVideoPrompts : props.readingImagePrompts}
          point={canvas.positions[node.id] ?? node.initial}
          selected={node.id === props.selectedId}
          dragging={canvas.draggingId === node.id}
          dimmed={dimmedIds.has(node.id)}
          relations={edges.filter((edge) => edge.from === node.id || edge.to === node.id).length}
          versions={nodeVersionsById.get(node.id) ?? []}
          job={props.jobs?.findLast((job) => (
            job.targetId === node.id
            || (node.groupId !== undefined && job.targetId === node.groupId)
            || (node.motionId !== undefined && job.targetId === node.motionId)
          ))}
          selections={selections}
          onSelectionsChange={props.onSelectionsChange}
          onPrepare={props.onPrepare === undefined ? undefined : (targetId, kind, prompt) => {
            props.onSelect(node.id);
            return props.onPrepare?.(targetId, kind, prompt, node.id);
          }}
          submittingIds={props.submittingIds}
          orderNote={props.orderNote}
          onWriteImagePrompts={props.onWriteImagePrompts === undefined ? undefined : (target) => {
            props.onSelect(target.id);
            return props.onWriteImagePrompts?.(target);
          }}
          onContinueInChat={props.onContinueInChat}
          onOpenMedia={props.onOpenMedia}
          onKeyDown={canvas.onNodeKeyDown}
          onPointerDown={canvas.startDrag}
          onNavigate={navigate}
        />)}
      </div>
      {filter !== "all" && nodes.length > 0 && dimmedIds.size === nodes.length && <div className="oh-canvas-filter-empty" role="status">
        <span>当前筛选下没有匹配节点</span>
        <button type="button" onClick={() => { setFilter("all"); }}>显示全部</button>
      </div>}
    </div>
    {selectedNode !== undefined && <div className="oh-story-canvas-context" aria-live="polite">
      <strong>{selectedNode.title}</strong>
      {selectedNode.target !== undefined && <button type="button" disabled={props.updatingPaths?.includes(selectedNode.target.path)} onClick={() => { navigate(selectedNode); }}>打开原文</button>}
      {props.onContinueInChat !== undefined && <button type="button" onClick={() => { props.onContinueInChat?.(selectedNode.id); }}>在对话中继续</button>}
      <WorkbenchTooltip label="取消选中" keys={["Esc"]}><button type="button" aria-label="取消选中" onClick={() => { props.onSelect(undefined); }}><CloseIcon /></button></WorkbenchTooltip>
    </div>}
  </section>;
}

function CanvasNodeCard(props: {
  readonly node: ProductionCanvasNode;
  readonly reading: string | undefined;
  readonly point: CanvasPoint;
  readonly selected: boolean;
  readonly dragging: boolean;
  readonly dimmed: boolean;
  readonly relations: number;
  readonly versions: readonly DramaMediaVersion[];
  readonly job: ProductionJob | undefined;
  readonly selections: Readonly<Record<string, string>>;
  readonly onSelectionsChange?: ((value: Record<string, string>) => void) | undefined;
  readonly onPrepare?: ProductionCanvasProps["onPrepare"];
  readonly submittingIds?: ProductionCanvasProps["submittingIds"];
  readonly orderNote?: OrderNoteFor | undefined;
  readonly onWriteImagePrompts?: ProductionCanvasProps["onWriteImagePrompts"];
  readonly onContinueInChat?: ProductionCanvasProps["onContinueInChat"];
  readonly onOpenMedia?: ProductionCanvasProps["onOpenMedia"];
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLElement>, node: ProductionCanvasNode) => void;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>, id: string) => void;
  readonly onNavigate: (node: ProductionCanvasNode) => void;
}) {
  const selectedVersion = selectCanvasVersion(props.node, props.versions, props.selections);
  const hasImageVersion = props.versions.some((version) => !isAudioMediaVersion(version) && version.kind === "image");
  const hasVideoVersion = props.versions.some((version) => !isAudioMediaVersion(version) && version.kind === "video");
  const canWriteImagePrompts = props.node.needsImagePrompt === true && (props.onWriteImagePrompts !== undefined || props.onContinueInChat !== undefined);
  const videoTargetId = props.node.videoTargetId ?? props.node.groupId ?? props.node.motionId ?? props.node.id;
  const submitting = (key: string): boolean => props.submittingIds?.has(key) === true;
  const status = canvasNodeStatus(props.node, selectedVersion, props.job);
  return <article
    className="oh-story-canvas-node"
    tabIndex={0}
    role="group"
    aria-label={`${kindLabel(props.node.kind)} ${props.node.title}，${String(props.relations)} 条关系`}
    title={`来源条目：${props.node.id}`}
    data-node-type={props.node.kind}
    data-mark={props.node.mark}
    data-selected={props.selected || undefined}
    data-dragging={props.dragging || undefined}
    data-dimmed={props.dimmed ? "true" : undefined}
    style={{ left: props.point.x, top: props.point.y, width: props.node.width }}
    onKeyDown={(event) => {
      if (event.target !== event.currentTarget) return;
      props.onKeyDown(event, props.node);
    }}
    onPointerDown={(event) => { props.onPointerDown(event, props.node.id); }}
    onDoubleClick={(event) => {
      if (event.target instanceof Element && event.target.closest(INTERACTIVE_NODE_DESCENDANTS) !== null) return;
      props.onNavigate(props.node);
    }}
  >
    <header className="oh-story-canvas-node-head" title={props.node.title}><div><small>{props.node.eyebrow}</small><strong>{props.node.title}</strong></div></header>
    {props.node.kind !== "story" && <div className="oh-story-canvas-node-media">
      {selectedVersion === undefined
        ? <div className="oh-story-canvas-node-placeholder">{props.reading ?? "还没有画面"}</div>
        : <MediaPreview version={selectedVersion} interactive />}
    </div>}
    <div className="oh-story-canvas-node-copy">{props.node.description !== undefined && <p>{props.node.description}</p>}</div>
    <div className="oh-story-canvas-node-meta">{status !== undefined && <span className="oh-story-status-chip" data-status={canvasNodeStatusTone(props.node, selectedVersion, props.job)}><i aria-hidden />{status}</span>}{props.versions.length > 0 && <span>{props.versions.length} 个版本</span>}</div>
    {props.versions.length > 1 && <div className="oh-story-canvas-node-versions" aria-label={`${props.node.title} 成果版本`} onPointerDown={stopPointer}>{props.versions.map((version, index) => <button
      type="button"
      key={version.id}
      aria-label={`选择 ${props.node.title} 版本 ${String(index + 1)}`}
      aria-pressed={version.id === selectedVersion?.id}
      data-selected={version.id === selectedVersion?.id || undefined}
      onPointerDown={stopPointer}
      onClick={(event) => { event.stopPropagation(); props.onSelectionsChange?.({ ...props.selections, [props.node.id]: version.id }); }}
    ><MediaPreview version={version} /><span className="oh-story-canvas-version-badge">V{String(index + 1)}</span></button>)}</div>}
    <footer className="oh-story-canvas-node-actions">
      {canWriteImagePrompts
        ? <button type="button" disabled={submitting(`prompt:${props.node.id}`)} onPointerDown={stopPointer} onClick={(event) => {
            event.stopPropagation();
            if (props.onWriteImagePrompts !== undefined) void props.onWriteImagePrompts(props.node);
            else props.onContinueInChat?.(props.node.id);
          }}>{submitting(`prompt:${props.node.id}`) ? "正在提交…" : "去写图片提示词"}</button>
        : props.node.prompt !== undefined && props.onPrepare !== undefined && <button type="button" disabled={submitting(`image:${props.node.id}`)} onPointerDown={stopPointer} onClick={(event) => { event.stopPropagation(); void props.onPrepare?.(props.node.id, "image", props.node.prompt!); }}>{submitting(`image:${props.node.id}`) ? "正在提交…" : props.node.kind === "shot" ? (hasImageVersion ? "重新生成关键帧" : "生成关键帧") : (hasImageVersion ? "重新生成" : "生成素材")}</button>}
      {props.node.videoPrompt !== undefined && props.onPrepare !== undefined && <button type="button" disabled={submitting(`video:${videoTargetId}`)} onPointerDown={stopPointer} onClick={(event) => { event.stopPropagation(); void props.onPrepare?.(videoTargetId, "video", props.node.videoPrompt!); }}>{submitting(`video:${videoTargetId}`) ? "正在提交…" : hasVideoVersion ? "重新生成视频" : "生成视频"}</button>}
      {selectedVersion?.path !== undefined && props.onOpenMedia !== undefined && <button type="button" onPointerDown={stopPointer} onClick={(event) => { event.stopPropagation(); props.onOpenMedia?.(selectedVersion.path!); }}>打开文件</button>}
    </footer>
    {props.node.prompt !== undefined && props.orderNote?.(`image:${props.node.id}`)}
    {props.node.videoPrompt !== undefined && props.orderNote?.(`video:${videoTargetId}`, props.node.id)}
  </article>;
}

function CanvasGroupLabels({ nodes }: { readonly nodes: readonly ProductionCanvasNode[] }) {
  const labels = (["story", "asset", "shot"] as const).flatMap((kind) => {
    const group = nodes.filter((node) => node.kind === kind);
    if (group.length === 0) return [];
    return [{ kind, x: Math.min(...group.map((node) => node.initial.x)), y: Math.min(...group.map((node) => node.initial.y)) - 34 }];
  });
  return <>{labels.map((label) => <div className="oh-story-canvas-group-label" data-group={label.kind} key={label.kind} style={{ left: label.x, top: label.y }}>{kindLabel(label.kind)}</div>)}</>;
}

function MediaPreview({ version, interactive = false }: { readonly version: DramaMediaVersion; readonly interactive?: boolean }) {
  if (isAudioMediaVersion(version)) {
    return <audio className="oh-story-media-preview oh-story-audio-preview" src={version.url} controls={interactive} preload="metadata" onPointerDown={interactive ? stopPointer : undefined} onClick={interactive ? stopClick : undefined} />;
  }
  return version.kind === "image"
    ? <img className="oh-story-media-preview" src={version.url} alt={version.targetId} loading="lazy" draggable={false} />
    : <video className="oh-story-media-preview" src={version.url} controls={interactive} muted={!interactive} preload="metadata" onPointerDown={interactive ? stopPointer : undefined} onClick={interactive ? stopClick : undefined} />;
}

export function canvasNodeStatusTone(
  node: ProductionCanvasNode,
  version: DramaMediaVersion | undefined,
  job?: ProductionJob
): "ready" | "working" | "warning" | "error" | "idle" {
  if (job !== undefined) {
    if (job.status === "failed") return "error";
    if (job.status === "dispatched_unknown" || job.status === "canceled") return "warning";
    if (jobUnfinished(job)) return "working";
  }
  if (version !== undefined) return "ready";
  if (node.needsImagePrompt === true) return "warning";
  return "idle";
}

/** Undefined for a card without a picture or a job: its placeholder already says so. */
export function canvasNodeStatus(node: ProductionCanvasNode, version: DramaMediaVersion | undefined, job?: ProductionJob): string | undefined {
  if (job !== undefined && job.status !== "succeeded") return PRODUCTION_STATUS_LABELS[job.status];
  if (version !== undefined) {
    if (isAudioMediaVersion(version)) return "已有音频";
    return version.kind === "video" ? "已有视频" : "已有画面";
  }
  if (node.kind === "story") return "来自剧本";
  return node.needsImagePrompt === true ? "待写图片提示词" : undefined;
}

function readableNodes(nodes: readonly ProductionCanvasNode[]): ProductionCanvasNode[] {
  return [
    nodes.find((node) => node.kind === "story"),
    nodes.find((node) => node.kind === "asset"),
    ...nodes.filter((node) => node.kind === "shot").slice(0, 1)
  ].filter((node): node is ProductionCanvasNode => node !== undefined);
}

function kindLabel(kind: ProductionCanvasNode["kind"]): string {
  if (kind === "story") return "故事";
  if (kind === "asset") return "人物与场景";
  return "镜头";
}

function stopPointer(event: ReactPointerEvent<HTMLElement>) {
  event.stopPropagation();
}

function stopClick(event: ReactMouseEvent<HTMLElement>) {
  event.stopPropagation();
}
