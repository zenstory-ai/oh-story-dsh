import { useMemo, type PointerEvent as ReactPointerEvent } from "react";
import { CreativeCanvas } from "./creative-canvas.js";
import { gameCanvasEdges, gameCanvasNodes, type GameCanvasNode } from "./game-canvas-model.js";
import type { GameCanvasState, GameProject, GameWorkspaceFile } from "./game-workspace-types.js";
import { useI18n } from "./i18n.js";

export interface GameCanvasProps {
  readonly project: GameProject;
  readonly files: readonly GameWorkspaceFile[];
  readonly documents: Readonly<Record<string, string>>;
  readonly state: GameCanvasState;
  readonly onChange: (state: GameCanvasState) => void;
  readonly onOpenDocument: (path: string) => void;
  readonly onContinueInChat: (title: string, path?: string) => void;
  readonly onPlay: () => void;
}

export function GameCanvas(props: GameCanvasProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const nodes = useMemo(() => gameCanvasNodes(i18n, props.project, props.files, props.documents), [i18n, props.project, props.files, props.documents]);
  const edges = useMemo(() => gameCanvasEdges(i18n, nodes), [i18n, nodes]);
  const open = (node: GameCanvasNode) => {
    if (node.path !== undefined) props.onOpenDocument(node.path);
    else if (node.kind === "preview") props.onPlay();
  };
  return <CreativeCanvas
    nodes={nodes}
    edges={edges}
    state={props.state}
    onChange={props.onChange}
    ariaLabel={t("game.canvas")}
    helpText={t("game.canvas.help")}
    empty={{
      title: t("game.canvas.empty.title"),
      description: t("game.canvas.empty.text"),
      actionLabel: t("game.canvas.empty.action"),
      onAction: () => { props.onContinueInChat(t("game.canvas.empty.topic")); }
    }}
    onOpen={open}
    onContinueInChat={(node) => { props.onContinueInChat(node.title, node.path); }}
    renderNodeActions={(node) => <>
      {node.path !== undefined && <button type="button" data-document-path={node.path} aria-label={t("game.canvas.openNode", { title: node.title })} onPointerDown={stopPointer} onClick={(event) => { event.stopPropagation(); if (node.path !== undefined) props.onOpenDocument(node.path); }}>{t("game.canvas.open")}</button>}
      {node.kind === "preview" && <button type="button" onPointerDown={stopPointer} onClick={(event) => { event.stopPropagation(); props.onPlay(); }}>{t("game.canvas.play")}</button>}
      <button type="button" onPointerDown={stopPointer} onClick={(event) => { event.stopPropagation(); props.onContinueInChat(node.title, node.path); }}>{t("shared.chat.continue")}</button>
    </>}
    renderContextActions={(node) => node.kind === "preview"
      ? <button type="button" onClick={props.onPlay}>{t("game.canvas.play")}</button>
      : node.path !== undefined && <button type="button" data-document-path={node.path} aria-label={t("game.canvas.openNode", { title: node.title })} onClick={() => { if (node.path !== undefined) props.onOpenDocument(node.path); }}>{t("game.canvas.open")}</button>}
  />;
}

function stopPointer(event: ReactPointerEvent<HTMLElement>) {
  event.stopPropagation();
}
