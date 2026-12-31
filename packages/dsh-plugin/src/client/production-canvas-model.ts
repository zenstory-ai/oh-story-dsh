import { deduplicateEpisodeAssets, type DramaAssetKind, type DramaDocumentTarget, type DramaEpisodeProduction } from "./drama-production.js";
import type { I18n, PlainKey } from "./i18n.js";
import type { CanvasPoint } from "./production-runtime.js";

export type ProductionCanvasNodeKind = "story" | "asset" | "shot";
export type ProductionCanvasEdgeKind = "story" | "reference" | "sequence";

export interface ProductionCanvasNode {
  readonly id: string;
  readonly title: string;
  readonly kind: ProductionCanvasNodeKind;
  readonly eyebrow: string;
  /** What the card says in large letters when the canvas is zoomed out too far to read it. */
  readonly mark: string;
  readonly description?: string | undefined;
  readonly prompt?: string | undefined;
  readonly videoPrompt?: string | undefined;
  /** True for VISUAL-* entries that do not yet have a corresponding IMG-* entry in 图片提示词.md. */
  readonly needsImagePrompt?: boolean | undefined;
  /** Single-shot MOTION-* id when this shot has a video prompt entry. */
  readonly motionId?: string | undefined;
  /** Multi-shot GROUP-* id when this shot belongs to a video group. */
  readonly groupId?: string | undefined;
  /** Canonical video production source_entry (`GROUP-*` preferred over `MOTION-*`). */
  readonly videoTargetId?: string | undefined;
  readonly initial: CanvasPoint;
  readonly width: number;
  readonly height: number;
  readonly target?: DramaDocumentTarget | undefined;
}

export interface ProductionCanvasEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: ProductionCanvasEdgeKind;
}

const STORY_SIZE = { width: 260, height: 210 } as const;
const ASSET_SIZE = { width: 248, height: 344 } as const;
const SHOT_SIZE = { width: 292, height: 384 } as const;
const ORIGIN = { x: 80, y: 80 } as const;
const COLUMN_GAP = 36;
const ROW_GAP = 72;
const GROUP_GAP = 180;
/**
 * About five rows. A group that would grow taller gets more columns, so that a long episode still fits on the
 * screen. Lower, and the dozen characters and places of a usual episode push the shots out of the first view.
 */
const TALL_GROUP = 2_100;

const ASSET_LABEL: Readonly<Record<DramaAssetKind, PlainKey>> = {
  character: "drama.asset.character.reference",
  scene: "drama.asset.location.reference",
  prop: "drama.asset.prop.reference",
  state: "drama.asset.state.reference",
  unknown: "shared.file.visualDesign"
};

export function productionCanvasNodes({ t, plural }: I18n, production: DramaEpisodeProduction, documents: Readonly<Record<string, string>> = {}): ProductionCanvasNode[] {
  const screenplayPath = `${production.episodeDirectory}/剧本.md`;
  const documentScenes = screenplayScenes(screenplayPath, documents[screenplayPath]);
  const sceneIds = unique([...documentScenes.map((scene) => scene.id), ...production.shots.flatMap((shot) => shot.sceneIds.length > 0
    ? shot.sceneIds
    : shot.source === undefined ? [] : [shot.source])]);
  const story = sceneIds.map((id, index) => {
    const related = production.shots.filter((shot) => shot.sceneIds.includes(id) || (shot.sceneIds.length === 0 && shot.source === id));
    const documentScene = documentScenes.find((scene) => scene.id === id);
    const target = production.targets.get(id) ?? documentScene?.target;
    const excerpt = documentScene ?? storyExcerpt(target, documents);
    return {
      id,
      title: excerpt?.title.replace(/^[A-Z0-9]+-SC\d+\s*[·｜|]?\s*/iu, "") || t("drama.canvas.scene.title", { number: index + 1 }),
      kind: "story" as const,
      eyebrow: t("drama.canvas.scene"),
      description: excerpt?.body ?? (related.length === 0 ? undefined : plural("drama.canvas.scene.shots", related.length)),
      target
    };
  });

  const assetSources = deduplicateEpisodeAssets(production).map((entry) => entry.kind === "prompt"
    ? {
      id: entry.asset.id,
      title: entry.asset.title,
      kind: entry.asset.kind,
      description: entry.asset.purpose ?? entry.asset.reference,
      prompt: entry.asset.prompt,
      needsImagePrompt: false,
      target: production.targets.get(entry.asset.id)
    }
    : {
      id: entry.asset.id,
      title: entry.asset.title,
      kind: entry.asset.kind,
      description: cleanVisualExcerpt(entry.asset.description),
      prompt: undefined,
      needsImagePrompt: true,
      target: production.targets.get(entry.asset.id)
    });
  const assets = assetSources.map((asset) => ({
    ...asset,
    kind: "asset" as const,
    eyebrow: t(ASSET_LABEL[asset.kind])
  }));
  const shots = production.shots.map((shot, index) => ({
    id: shot.id,
    title: shot.title,
    kind: "shot" as const,
    eyebrow: shot.durationSeconds === undefined
      ? t("drama.canvas.shot", { number: twoDigits(index + 1) })
      : t("drama.canvas.shot.timed", { number: twoDigits(index + 1), seconds: shot.durationSeconds }),
    description: shot.purpose ?? shot.shotSpec ?? shot.start,
    prompt: shot.keyframePrompt,
    videoPrompt: shot.group?.prompt ?? shot.motion?.prompt,
    motionId: shot.motion?.id,
    groupId: shot.group?.id,
    videoTargetId: shot.group?.prompt !== undefined
      ? shot.group.id
      : shot.motion?.prompt !== undefined
        ? shot.motion.id
        : shot.group?.id ?? shot.motion?.id,
    target: production.targets.get(shot.id)
  }));

  const storyLayout = layoutGrid(story.length, ORIGIN, STORY_SIZE, gridColumns(story.length, STORY_SIZE, 1));
  const storyRight = gridRight(storyLayout, STORY_SIZE, ORIGIN.x);
  const assetOrigin = { x: storyRight + GROUP_GAP, y: ORIGIN.y };
  const assetLayout = layoutGrid(assets.length, assetOrigin, ASSET_SIZE, gridColumns(assets.length, ASSET_SIZE, 2));
  const assetRight = gridRight(assetLayout, ASSET_SIZE, assetOrigin.x);
  const shotOrigin = { x: assetRight + GROUP_GAP, y: ORIGIN.y };
  const shotLayout = layoutGrid(shots.length, shotOrigin, SHOT_SIZE, gridColumns(shots.length, SHOT_SIZE, 3));

  return [
    ...story.map((node, index) => ({ ...node, mark: t("drama.canvas.scene.mark", { number: twoDigits(index + 1) }), initial: storyLayout[index]!, ...STORY_SIZE })),
    ...assets.map((node, index) => ({ ...node, mark: node.title, initial: assetLayout[index]!, ...ASSET_SIZE })),
    ...shots.map((node, index) => ({ ...node, mark: t("drama.shot.number", { number: twoDigits(index + 1) }), initial: shotLayout[index]!, ...SHOT_SIZE }))
  ];
}

export function productionCanvasEdges(
  production: DramaEpisodeProduction,
  nodeIds: ReadonlySet<string>
): ProductionCanvasEdge[] {
  const edges: ProductionCanvasEdge[] = [];
  for (const [index, shot] of production.shots.entries()) {
    const stories = shot.sceneIds.length > 0 ? shot.sceneIds : shot.source === undefined ? [] : [shot.source];
    for (const id of stories) if (nodeIds.has(id)) edges.push({ from: id, to: shot.id, kind: "story" });
    for (const id of shot.references) if (nodeIds.has(id)) edges.push({ from: id, to: shot.id, kind: "reference" });
    const next = production.shots[index + 1];
    if (next !== undefined) edges.push({ from: shot.id, to: next.id, kind: "sequence" });
  }
  return uniqueBy(edges, (edge) => `${edge.kind}:${edge.from}:${edge.to}`);
}

export function layoutGrid(count: number, origin: CanvasPoint, size: { readonly width: number; readonly height: number }, columns: number): CanvasPoint[] {
  const safeColumns = Math.max(1, Math.floor(columns));
  return Array.from({ length: count }, (_, index) => ({
    x: origin.x + (index % safeColumns) * (size.width + COLUMN_GAP),
    y: origin.y + Math.floor(index / safeColumns) * (size.height + ROW_GAP)
  }));
}

function gridColumns(count: number, size: { readonly width: number; readonly height: number }, fewest: number): number {
  let columns = fewest;
  const height = (): number => Math.ceil(count / columns) * (size.height + ROW_GAP);
  while (height() > TALL_GROUP && columns * (size.width + COLUMN_GAP) < height()) columns += 1;
  return columns;
}

function gridRight(points: readonly CanvasPoint[], size: { readonly width: number }, fallback: number): number {
  return points.length === 0 ? fallback : Math.max(...points.map((point) => point.x + size.width));
}

const twoDigits = (value: number): string => String(value).padStart(2, "0");

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function uniqueBy<T>(values: readonly T[], key: (value: T) => string): T[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const id = key(value);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function cleanVisualExcerpt(raw: string): string {
  const first = raw.split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line !== "" && !/^[-*•]\s*(?:\*\*|__)?(?:ID|资产\s*ID)(?:\*\*|__)?\s*[：:]/iu.test(line));
  if (first === undefined) return raw.trim();
  return first
    .replace(/^\s*(?:[-*•]+|\d+\.)\s+/u, "")
    .replace(/\*\*([^*]+)\*\*/gu, "$1")
    .replace(/__([^_]+)__/gu, "$1")
    .replace(/^(?:外观特征|外观|视觉特征|核心特征|特征|描述|说明|用途)[：:]\s*/u, "")
    .trim();
}

function storyExcerpt(target: DramaDocumentTarget | undefined, documents: Readonly<Record<string, string>>): { readonly title: string; readonly body?: string | undefined } | undefined {
  if (target === undefined) return undefined;
  const document = documents[target.path];
  if (document === undefined) return undefined;
  const section = document.slice(target.offset).split(/\n(?=#{1,2}\s)/u, 1)[0]?.trim();
  if (section === undefined || section === "") return undefined;
  const lines = section.split("\n");
  const heading = lines.shift()?.replace(/^#{1,6}\s*/u, "").trim();
  if (heading === undefined || heading === "") return undefined;
  const body = lines.join(" ").replace(/(?:^|\s)[-*]\s+/gu, " ").replace(/\s+/gu, " ").trim();
  return { title: heading, body: body === "" ? undefined : body.slice(0, 150) };
}

function screenplayScenes(path: string, document: string | undefined): Array<{ readonly id: string; readonly title: string; readonly body?: string | undefined; readonly target: DramaDocumentTarget }> {
  if (document === undefined) return [];
  const headings = [...document.matchAll(/^##\s+([^\n]+)$/gmu)];
  return headings.flatMap((match, index) => {
    const heading = match[1]?.trim();
    const offset = match.index;
    if (heading === undefined || offset === undefined) return [];
    const id = /^([A-Z][A-Z0-9-]{3,})(?:\s|$)/u.exec(heading)?.[1];
    if (id === undefined) return [];
    const end = headings[index + 1]?.index ?? document.length;
    const body = document.slice(offset + match[0].length, end).replace(/\s+/gu, " ").trim();
    return [{ id, title: heading, body: body === "" ? undefined : body.slice(0, 150), target: { path, offset, id } }];
  });
}
