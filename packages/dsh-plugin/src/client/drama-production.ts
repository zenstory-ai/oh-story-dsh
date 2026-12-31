import { dramaPath, inDramaProject } from "../creative-paths.js";

export type DramaProductionSection = "overview" | "shots" | "assets" | "tasks" | "sequence" | "canvas";

export type DramaAssetKind = "character" | "scene" | "prop" | "state" | "unknown";
export const PRODUCTION_PROTOCOL_VERSION = "short-drama/v1";

export interface DramaProductionDiagnostic {
  readonly severity: "error" | "warning";
  readonly code: string;
  readonly path: string;
  readonly offset: number;
  readonly line: number;
  readonly targetId?: string | undefined;
  readonly message: string;
}

export interface DramaDocumentTarget {
  readonly path: string;
  readonly offset: number;
  readonly id: string;
}

export interface DramaMotionGroup {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly offset: number;
  readonly memberMotionIds: readonly string[];
  readonly memberShotIds: readonly string[];
  readonly durationSeconds?: number | undefined;
  readonly reason?: string | undefined;
  readonly prompt?: string | undefined;
}

export interface DramaMusicPrompt {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly offset: number;
  readonly range?: string | undefined;
  readonly purpose?: string | undefined;
  readonly mood?: string | undefined;
  readonly avoid?: string | undefined;
  readonly prompt?: string | undefined;
}

export interface DramaShot {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly offset: number;
  readonly source?: string | undefined;
  /** Screenplay scene IDs named by 来源, in document order; empty when the field names none. */
  readonly sceneIds: readonly string[];
  readonly durationSeconds?: number | undefined;
  readonly purpose?: string | undefined;
  readonly shotSpec?: string | undefined;
  readonly start?: string | undefined;
  readonly end?: string | undefined;
  /** What is heard: lines spoken here, effects and pauses. */
  readonly sound?: string | undefined;
  readonly references: readonly string[];
  readonly keyframePrompt?: string | undefined;
  readonly motion?: DramaMotionPrompt | undefined;
  readonly group?: DramaMotionGroup | undefined;
}

export interface DramaAsset {
  readonly id: string;
  readonly title: string;
  readonly kind: DramaAssetKind;
  readonly path: string;
  readonly offset: number;
  readonly purpose?: string | undefined;
  readonly reference?: string | undefined;
  readonly prompt?: string | undefined;
}

export interface DramaMotionPrompt {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly offset: number;
  readonly shotId?: string | undefined;
  readonly durationSeconds?: number | undefined;
  readonly startFrame?: string | undefined;
  readonly end?: string | undefined;
  readonly prompt?: string | undefined;
}

export interface DramaVisualAsset {
  readonly id: string;
  readonly title: string;
  readonly kind: DramaAssetKind;
  readonly path: string;
  readonly offset: number;
  readonly description: string;
  readonly stableId: boolean;
  readonly declaredId?: string | undefined;
  /** One of a character's outfits (`造型`), not the character. */
  readonly outfit?: true;
}

export interface DramaEpisodeProduction {
  readonly protocolVersion: typeof PRODUCTION_PROTOCOL_VERSION;
  readonly episodeDirectory: string;
  readonly shots: readonly DramaShot[];
  readonly assets: readonly DramaAsset[];
  readonly visualAssets: readonly DramaVisualAsset[];
  readonly motions: readonly DramaMotionPrompt[];
  readonly groups: readonly DramaMotionGroup[];
  readonly music: readonly DramaMusicPrompt[];
  readonly targets: ReadonlyMap<string, DramaDocumentTarget>;
  readonly documentPaths: readonly string[];
  readonly diagnostics: readonly DramaProductionDiagnostic[];
}

interface MarkdownSection {
  readonly heading: string;
  readonly body: string;
  readonly offset: number;
}

const CREATOR_DOCUMENT_NAMES = new Set(["剧本.md", "视觉设定.md", "分镜.md", "图片提示词.md", "视频提示词.md"]);

export function episodeDirectoryForPath(path: string | undefined): string | undefined {
  const drama = dramaPath(path);
  const match = /^(剧集\/[^/]+)\/[^/]+$/u.exec(drama?.inProject ?? "");
  return drama === undefined || match === null ? undefined : inDramaProject(drama.project, match[1]!);
}

/** The project an episode belongs to; `""` when it is the workspace itself. */
export function episodeProject(episodeDirectory: string): string {
  return dramaPath(episodeDirectory)?.project ?? "";
}

/** How the creator tells episodes apart: `EP001`, with its project in front when there are several. */
export function episodeLabels(episodes: readonly string[]): readonly { readonly value: string; readonly label: string }[] {
  const several = new Set(episodes.map(episodeProject)).size > 1;
  return episodes.map((directory) => {
    const name = directory.split("/").at(-1) ?? directory;
    return { value: directory, label: several ? `${episodeProject(directory) || "当前文件夹"} · ${name}` : name };
  });
}

/**
 * The document 文稿 shows for an episode while a file of another episode is still selected: the same
 * document of this episode, else its screenplay, else its first text file. Undefined keeps the
 * selection, which already belongs to this episode or to the whole project.
 */
export function episodeDocumentToReveal(
  files: readonly { readonly path: string; readonly kind: string }[],
  directory: string | undefined,
  selected: string | undefined
): string | undefined {
  if (directory === undefined) return undefined;
  if (selected !== undefined && (selected.startsWith(`${directory}/`) || dramaPath(selected)?.inProject.startsWith("剧集/") !== true)) return undefined;
  const texts = files.filter((file) => file.kind === "text" && file.path.startsWith(`${directory}/`)).map((file) => file.path);
  const sameDocument = `${directory}/${selected?.split("/").at(-1) ?? ""}`;
  return [sameDocument, `${directory}/剧本.md`].find((path) => texts.includes(path)) ?? texts[0];
}

export function isCreatorDocumentPath(path: string): boolean {
  const directory = episodeDirectoryForPath(path);
  const name = path.split("/").at(-1);
  return directory !== undefined && name !== undefined && CREATOR_DOCUMENT_NAMES.has(name);
}

export function creatorDocumentPaths(files: readonly { readonly path: string }[], episodeDirectory: string): string[] {
  return files
    .map((file) => file.path)
    .filter((path) => path.startsWith(`${episodeDirectory}/`) && CREATOR_DOCUMENT_NAMES.has(path.slice(episodeDirectory.length + 1)))
    .sort((left, right) => creatorDocumentOrder(left) - creatorDocumentOrder(right) || left.localeCompare(right, "zh-Hans-CN"));
}

/** Reconciliation removes absent shots, so only project complete documents into the production view. */
export function productionDocumentContent(buffer: {
  readonly source: "agent" | "disk" | "human";
  readonly content: string;
  readonly saved: string;
  readonly version: string;
  readonly missing?: boolean | undefined;
} | undefined): string | undefined {
  if (buffer === undefined || buffer.missing === true) return undefined;
  if (buffer.source !== "agent") return buffer.content;
  return buffer.version === "" ? undefined : buffer.saved;
}

export function parseEpisodeProduction(documents: Readonly<Record<string, string>>, episodeDirectory: string): DramaEpisodeProduction {
  const storyboardPath = `${episodeDirectory}/分镜.md`;
  const imagePromptPath = `${episodeDirectory}/图片提示词.md`;
  const videoPromptPath = `${episodeDirectory}/视频提示词.md`;
  const visualPath = `${episodeDirectory}/视觉设定.md`;
  const shots = parseStoryboard(storyboardPath, documents[storyboardPath] ?? "");
  const assets = parseImagePrompts(imagePromptPath, documents[imagePromptPath] ?? "");
  const motions = parseVideoPrompts(videoPromptPath, documents[videoPromptPath] ?? "");
  const rawGroups = parseVideoGroups(videoPromptPath, documents[videoPromptPath] ?? "");
  const music = parseMusicPrompts(videoPromptPath, documents[videoPromptPath] ?? "");
  const visualAssets = parseVisualAssets(visualPath, documents[visualPath] ?? "");
  const motionById = new Map(motions.map((motion) => [motion.id, motion] as const));
  const motionByShot = new Map(motions.flatMap((motion) => motion.shotId === undefined ? [] : [[motion.shotId, motion] as const]));
  const groups = rawGroups.map((group): DramaMotionGroup => {
    const resolvedShots = new Set<string>(group.memberShotIds);
    for (const memberId of group.memberMotionIds) {
      const shotId = motionById.get(memberId)?.shotId;
      if (shotId !== undefined) resolvedShots.add(shotId);
    }
    return { ...group, memberShotIds: [...resolvedShots] };
  });
  const groupByShot = new Map<string, DramaMotionGroup>();
  for (const group of groups) {
    for (const shotId of group.memberShotIds) {
      if (!groupByShot.has(shotId)) groupByShot.set(shotId, group);
    }
  }
  const linkedShots = shots.map((shot) => ({
    ...shot,
    motion: motionByShot.get(shot.id),
    group: groupByShot.get(shot.id)
  }));
  const targets = new Map<string, DramaDocumentTarget>();
  for (const item of [...linkedShots, ...assets, ...motions, ...groups, ...music, ...visualAssets]) {
    targets.set(item.id, { path: item.path, offset: item.offset, id: item.id });
  }
  const screenplayPath = `${episodeDirectory}/剧本.md`;
  for (const shot of linkedShots) {
    for (const id of sourceKeys(shot)) {
      const target = sectionTarget(screenplayPath, documents[screenplayPath] ?? "", id);
      if (target === undefined) continue;
      targets.set(id, target);
    }
  }
  const diagnostics = validateProductionProtocol({
    documents,
    episodeDirectory,
    shots: linkedShots,
    assets,
    visualAssets,
    motions,
    groups,
    music
  });
  return {
    protocolVersion: PRODUCTION_PROTOCOL_VERSION,
    episodeDirectory,
    shots: linkedShots,
    assets,
    visualAssets,
    motions,
    groups,
    music,
    targets,
    documentPaths: Object.keys(documents).filter((path) => path.startsWith(`${episodeDirectory}/`)),
    diagnostics
  };
}

export function parseStoryboard(path: string, content: string): DramaShot[] {
  return levelTwoSections(content).flatMap((section) => {
    const match = /^(SHOT-[A-Z0-9-]+)\s*(?:[·｜|]\s*)?(.*)$/iu.exec(section.heading.trim());
    if (match === null || match[1] === undefined) return [];
    const fields = bulletFields(section.body);
    const id = match[1].toLocaleUpperCase();
    const source = firstField(fields, "来源", "场次");
    const referenceText = [
      fields.get("图片提示词项"),
      fields.get("输入参考图"),
      fields.get("参考"),
      fields.get("关联资产")
    ].filter((value): value is string => value !== undefined && value !== "").join("；");
    return [{
      id,
      title: match[2]?.trim() || id,
      path,
      offset: section.offset,
      source,
      sceneIds: sourceSceneIds(source),
      durationSeconds: seconds(firstField(fields, "时长")),
      purpose: firstField(fields, "目的", "镜头目的"),
      shotSpec: firstField(fields, "景别/机位", "景别", "镜头规格"),
      start: firstField(fields, "起点", "起始"),
      end: firstField(fields, "终点", "结束"),
      sound: firstField(fields, "声音", "对白", "台词"),
      references: splitReferences(referenceText),
      keyframePrompt: quoteUnderHeading(section.body, "首帧提示词") ?? quoteUnderHeading(section.body, "冻结关键帧提示词")
    }];
  });
}

export function parseImagePrompts(path: string, content: string): DramaAsset[] {
  return levelTwoSections(content).flatMap((section) => {
    const match = /^(IMG-[A-Z0-9-]+)\s*(?:[·｜|]\s*)?(.*)$/iu.exec(section.heading.trim());
    if (match === null || match[1] === undefined) return [];
    const fields = bulletFields(section.body);
    const id = match[1].toLocaleUpperCase();
    const title = match[2]?.trim() || id;
    return [{
      id,
      title,
      kind: inferAssetKind(`${id} ${title} ${firstField(fields, "用途") ?? ""}`),
      path,
      offset: section.offset,
      purpose: firstField(fields, "用途"),
      reference: firstField(fields, "参考", "参考约束"),
      prompt: quoteUnderHeading(section.body, "可复制提示词") ?? firstField(fields, "核心提示词", "可复制提示词")
    }];
  });
}

export function parseVideoPrompts(path: string, content: string): DramaMotionPrompt[] {
  return levelTwoSections(content).flatMap((section) => {
    const match = /^(MOTION-[A-Z0-9-]+)\s*(?:[·｜|]\s*)?(.*)$/iu.exec(section.heading.trim());
    if (match === null || match[1] === undefined) return [];
    const fields = bulletFields(section.body);
    const id = match[1].toLocaleUpperCase();
    const shotId = firstField(fields, "分镜", "镜头")?.match(/SHOT-[A-Z0-9-]+/iu)?.[0]?.toLocaleUpperCase();
    return [{
      id,
      title: match[2]?.trim() || id,
      path,
      offset: section.offset,
      shotId,
      durationSeconds: seconds(firstField(fields, "时长")),
      startFrame: firstField(fields, "起始帧", "开场画面", "起点"),
      end: firstField(fields, "终点", "动作过程", "结束"),
      prompt: quoteUnderHeading(section.body, "可复制提示词") ?? firstField(fields, "核心提示词", "可复制提示词")
    }];
  });
}

export function parseVideoGroups(path: string, content: string): DramaMotionGroup[] {
  return levelTwoSections(content).flatMap((section) => {
    const match = /^(GROUP-[A-Z0-9-]+)\s*(?:[·｜|]\s*)?(.*)$/iu.exec(section.heading.trim());
    if (match === null || match[1] === undefined) return [];
    const fields = bulletFields(section.body);
    const id = match[1].toLocaleUpperCase();
    const membersField = firstField(fields, "成员", "分镜", "镜头") ?? "";
    const memberMotionIds = [...new Set((membersField.match(/MOTION-[A-Z0-9-]+/giu) ?? []).map((item) => item.toLocaleUpperCase()))];
    const memberShotIds = [...new Set((membersField.match(/SHOT-[A-Z0-9-]+/giu) ?? []).map((item) => item.toLocaleUpperCase()))];
    return [{
      id,
      title: match[2]?.trim() || id,
      path,
      offset: section.offset,
      memberMotionIds,
      memberShotIds,
      durationSeconds: seconds(firstField(fields, "时长")),
      reason: firstField(fields, "理由", "合生理由"),
      prompt: quoteUnderHeading(section.body, "可复制提示词") ?? firstField(fields, "核心提示词", "可复制提示词")
    }];
  });
}

export function parseMusicPrompts(path: string, content: string): DramaMusicPrompt[] {
  return levelTwoSections(content).flatMap((section) => {
    const match = /^(MUSIC-[A-Z0-9-]+)\s*(?:[·｜|]\s*)?(.*)$/iu.exec(section.heading.trim());
    if (match === null || match[1] === undefined) return [];
    const fields = bulletFields(section.body);
    const id = match[1].toLocaleUpperCase();
    return [{
      id,
      title: match[2]?.trim() || id,
      path,
      offset: section.offset,
      range: firstField(fields, "区间", "覆盖区间"),
      purpose: firstField(fields, "剧情作用", "用途"),
      mood: firstField(fields, "情绪与乐器", "曲风", "风格"),
      avoid: firstField(fields, "禁用", "避免"),
      prompt: quoteUnderHeading(section.body, "可复制提示词") ?? firstField(fields, "核心提示词", "可复制提示词")
    }];
  });
}

export function parseVisualAssets(path: string, content: string): DramaVisualAsset[] {
  return levelTwoSections(content).flatMap((section) => {
    const match = /^(人物|角色|造型|地点|场景|道具|状态)\s*[·｜|:：]\s*(.+)$/u.exec(section.heading.trim());
    if (match === null || match[1] === undefined || match[2] === undefined) return [];
    const title = match[2].trim();
    if (title === "") return [];
    const fields = bulletFields(section.body);
    const declaredId = firstField(fields, "ID", "资产 ID", "资产ID")?.trim().toLocaleUpperCase();
    const stableId = declaredId !== undefined && /^VISUAL-[A-Z0-9-]+$/u.test(declaredId);
    const id = stableId ? declaredId : `VISUAL-${slug(`${match[1]}-${title}`)}`;
    return [{ id, title, kind: inferAssetKind(`${match[1]} ${title}`), path, offset: section.offset, description: section.body.trim(), stableId, declaredId, ...match[1] === "造型" ? { outfit: true as const } : {} }];
  });
}

/** Known episode production target IDs for matching workspace media paths (longest first). */
export function productionKnownTargets(production: DramaEpisodeProduction): string[] {
  return [
    ...production.shots.map((shot) => shot.id),
    ...production.assets.map((asset) => asset.id),
    ...production.visualAssets.map((asset) => asset.id),
    ...production.motions.map((motion) => motion.id),
    ...production.groups.map((group) => group.id),
    ...production.music.map((item) => item.id)
  ].sort((left, right) => right.length - left.length);
}

/** Map a matched media target ID (`MOTION-*`, `GROUP-*`, `MUSIC-*`, etc.) to its canonical display target(s). */
export function resolveMediaTargetIds(production: DramaEpisodeProduction, matchedId: string): string[] {
  const motion = production.motions.find((item) => item.id === matchedId);
  if (motion?.shotId !== undefined) return [motion.shotId];
  const group = production.groups.find((item) => item.id === matchedId);
  if (group !== undefined) {
    return group.memberShotIds.length > 0 ? [group.id, ...group.memberShotIds] : [group.id];
  }
  return [matchedId];
}

function validateProductionProtocol(input: {
  readonly documents: Readonly<Record<string, string>>;
  readonly episodeDirectory: string;
  readonly shots: readonly DramaShot[];
  readonly assets: readonly DramaAsset[];
  readonly visualAssets: readonly DramaVisualAsset[];
  readonly motions: readonly DramaMotionPrompt[];
  readonly groups: readonly DramaMotionGroup[];
  readonly music: readonly DramaMusicPrompt[];
}): DramaProductionDiagnostic[] {
  const diagnostics: DramaProductionDiagnostic[] = [];
  const add = (value: Omit<DramaProductionDiagnostic, "line">): void => {
    diagnostics.push({ ...value, line: lineAt(input.documents[value.path] ?? "", value.offset) });
  };
  const all = [...input.shots, ...input.assets, ...input.visualAssets, ...input.motions, ...input.groups, ...input.music];
  const byId = new Map<string, typeof all>();
  for (const item of all) byId.set(item.id, [...(byId.get(item.id) ?? []), item]);
  for (const [id, items] of byId) {
    if (items.length < 2) continue;
    for (const item of items) add({ severity: "error", code: "duplicate_id", path: item.path, offset: item.offset, targetId: id, message: `${id} 在当前集内重复，后出现的条目会遮蔽前一条。` });
  }

  for (const visual of input.visualAssets) {
    if (visual.stableId || visual.declaredId === undefined) continue;
    add({
      severity: "warning",
      code: "invalid_visual_id",
      path: visual.path,
      offset: visual.offset,
      targetId: visual.id,
      message: `${visual.title} 的 “- ID：${visual.declaredId}” 格式无效，已回退为按标题生成的 ID；请写成 VISUAL- 加大写字母、数字或连字符。`
    });
  }

  const knownReferences = new Set([...input.assets, ...input.visualAssets, ...input.shots, ...input.motions, ...input.groups, ...input.music].map((item) => item.id));
  const screenplayPath = `${input.episodeDirectory}/剧本.md`;
  for (const shot of input.shots) {
    for (const reference of shot.references) {
      if (reference.startsWith("REF-")) continue;
      if (!knownReferences.has(reference)) add({ severity: "warning", code: "unknown_reference", path: shot.path, offset: shot.offset, targetId: shot.id, message: `${shot.id} 引用了未解析的 ${reference}。` });
    }
    for (const id of sourceKeys(shot)) {
      if (sectionTarget(screenplayPath, input.documents[screenplayPath] ?? "", id) === undefined) {
        add({ severity: "warning", code: "unknown_source", path: shot.path, offset: shot.offset, targetId: shot.id, message: `${shot.id} 的来源 ${id} 在剧本中不存在。` });
      }
    }
  }

  const shots = new Set(input.shots.map((shot) => shot.id));
  const motionsByShot = new Map<string, DramaMotionPrompt[]>();
  for (const motion of input.motions) {
    if (motion.shotId === undefined) {
      add({ severity: "warning", code: "motion_without_shot", path: motion.path, offset: motion.offset, targetId: motion.id, message: `${motion.id} 没有可解析的 SHOT-* 分镜字段。` });
      continue;
    }
    if (!shots.has(motion.shotId)) add({ severity: "error", code: "unknown_motion_shot", path: motion.path, offset: motion.offset, targetId: motion.id, message: `${motion.id} 指向不存在的 ${motion.shotId}。` });
    motionsByShot.set(motion.shotId, [...(motionsByShot.get(motion.shotId) ?? []), motion]);
  }
  for (const [shotId, motions] of motionsByShot) {
    if (motions.length < 2) continue;
    for (const motion of motions) add({ severity: "error", code: "multiple_motions", path: motion.path, offset: motion.offset, targetId: motion.id, message: `${shotId} 同时绑定了多个 MOTION，画布只能确定一个。` });
  }

  const parsedOffsets = new Set([...input.shots, ...input.assets, ...input.motions, ...input.groups, ...input.music].map((item) => `${item.path}:${String(item.offset)}`));
  for (const [path, prefixes] of [
    [`${input.episodeDirectory}/分镜.md`, ["SHOT"]],
    [`${input.episodeDirectory}/图片提示词.md`, ["IMG"]],
    [`${input.episodeDirectory}/视频提示词.md`, ["MOTION", "GROUP", "MUSIC"]]
  ] as const) {
    for (const section of levelTwoSections(input.documents[path] ?? "")) {
      const heading = section.heading.trim();
      const upper = heading.toLocaleUpperCase();
      for (const prefix of prefixes) {
        if (upper.startsWith(prefix) && !parsedOffsets.has(`${path}:${String(section.offset)}`)) {
          add({ severity: "error", code: "malformed_heading", path, offset: section.offset, message: `无法解析标题 “${heading}”，需要稳定的 ${prefix}-* ID。` });
          break;
        }
      }
    }
  }
  return diagnostics.sort((left, right) => left.path.localeCompare(right.path, "zh-Hans-CN") || left.offset - right.offset || left.code.localeCompare(right.code));
}

export function productionCompleteness(shot: DramaShot): {
  readonly keyframe: boolean;
  readonly motion: boolean;
  readonly references: boolean;
  readonly complete: boolean;
} {
  const keyframe = Boolean(shot.keyframePrompt?.trim());
  const motion = Boolean(shot.motion?.prompt?.trim() ?? shot.group?.prompt?.trim());
  const references = shot.references.length > 0;
  return { keyframe, motion, references, complete: keyframe && motion };
}

function levelTwoSections(content: string): MarkdownSection[] {
  const matches = [...content.matchAll(/^##\s+(.+)\s*$/gmu)];
  return matches.map((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[index + 1]?.index ?? content.length;
    return { heading: match[1] ?? "", body: content.slice(start, end), offset: match.index ?? 0 };
  });
}

function bulletFields(body: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const match of body.matchAll(/^[^\S\r\n]*[-*][^\S\r\n]+([^：:\r\n]+)[：:](.*)$/gmu)) {
    const rawKey = match[1]?.trim() ?? "";
    let rawValue = match[2]?.trim() ?? "";
    const wrappedColon = (rawKey.startsWith("**") && !rawKey.endsWith("**") && rawValue.startsWith("**"))
      || (rawKey.startsWith("__") && !rawKey.endsWith("__") && rawValue.startsWith("__"));
    if (wrappedColon) rawValue = rawValue.slice(2).trim();
    const key = rawKey.replace(/^(?:\*\*|__)+|(?:\*\*|__)+$/gu, "").trim();
    if (key !== "" && rawValue !== "") fields.set(key, rawValue);
  }
  return fields;
}

function firstField(fields: ReadonlyMap<string, string>, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = fields.get(name);
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
}

function quoteUnderHeading(body: string, heading: string): string | undefined {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = new RegExp(`^###\\s+${escaped}\\s*$([\\s\\S]*?)(?=^###\\s+|(?![\\s\\S]))`, "imu").exec(body);
  if (match?.[1] === undefined) return undefined;
  const lines = match[1].split(/\r?\n/u)
    .filter((line) => /^\s*>/u.test(line))
    .map((line) => line.replace(/^\s*>\s?/u, "").trimEnd());
  const value = lines.join("\n").trim();
  return value === "" ? undefined : value;
}

function seconds(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const match = /([0-9]+(?:\.[0-9]+)?)\s*(?:s|秒)/iu.exec(value);
  if (match?.[1] === undefined) return undefined;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function splitReferences(value: string | undefined): string[] {
  if (value === undefined || value.trim() === "") return [];
  const ids: string[] = [];
  for (const segment of value.split(/[;；]/u)) {
    const known = segment.match(/(?:IMG|SHOT|MOTION|GROUP|MUSIC)-[A-Z0-9-]+/giu);
    if (known !== null && known.length > 0) {
      ids.push(...known.map((id) => id.toLocaleUpperCase()));
      continue;
    }
    const refs = segment.match(/REF-[A-Z0-9-]+/giu);
    if (refs !== null && refs.length > 0) {
      ids.push(...refs.map((id) => id.toLocaleUpperCase()));
    }
  }
  return [...new Set(ids)];
}

function inferAssetKind(value: string): DramaAssetKind {
  if (/(人物|角色|外貌|造型(?!状态)|character|portrait|sheet)/iu.test(value)) return "character";
  if (/(地点|场景|环境|空间布局|空镜|外景|内景|礼堂|草坪|宴会|布局|走廊|房间|大厅|scene|location|corridor|room|plate)/iu.test(value)) return "scene";
  if (/(道具|物件|主体|prop|object)/iu.test(value)) return "prop";
  if (/(造型状态|状态|state|look)/iu.test(value)) return "state";
  return "unknown";
}

function slug(value: string): string {
  return value.trim().toLocaleUpperCase().replace(/[^\p{Letter}\p{Number}]+/gu, "-").replace(/^-|-$/gu, "") || "ITEM";
}

function lineAt(content: string, offset: number): number {
  return content.slice(0, Math.max(0, offset)).split(/\r?\n/u).length;
}

// Drama Skills 0.6.5 (#100): 来源 starts with a screenplay scene ID and may
// continue with a short quote or further IDs joined by 、. The ID shape is the
// one creator_markdown_check.py uses; the checker additionally requires the
// field to *start* with an ID, which the workbench leaves to it — here an ID
// anywhere in the field still navigates.
export function sourceSceneIds(source: string | undefined): string[] {
  if (source === undefined) return [];
  return [...new Set([...source.matchAll(/(?:[A-Za-z0-9]+-)+SC[0-9]+/gu)].map((match) => match[0]))];
}

/** Scene IDs to resolve; a 来源 naming no ID falls back to matching the whole field. */
function sourceKeys(shot: DramaShot): readonly string[] {
  if (shot.sceneIds.length > 0) return shot.sceneIds;
  return shot.source === undefined ? [] : [shot.source];
}

function sectionTarget(path: string, content: string, id: string): DramaDocumentTarget | undefined {
  const offset = content.search(new RegExp(`^##\\s+${id.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:\\s|$)`, "imu"));
  return offset < 0 ? undefined : { path, offset, id };
}

function creatorDocumentOrder(path: string): number {
  const name = path.split("/").at(-1);
  return ["剧本.md", "视觉设定.md", "分镜.md", "图片提示词.md", "视频提示词.md"].indexOf(name ?? "");
}

export interface DramaScreenplayScene {
  readonly id: string;
  readonly shortId: string;
  readonly heading: string;
  readonly place: string;
  readonly space?: string | undefined;
  readonly time?: string | undefined;
  readonly dialogueCount: number;
  readonly path: string;
  readonly offset: number;
}

export interface DramaCutSubtitle {
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly text: string;
}

export interface DramaCutScreenText {
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly text: string;
}

export interface DramaCutAudioCue {
  readonly kind: "sfx" | "voice" | "bgm";
  readonly startSeconds: number;
  readonly endSeconds?: number | undefined;
  readonly label: string;
}

export interface DramaCutItem {
  readonly id: string;
  readonly index: number;
  readonly label: string;
  readonly title: string;
  readonly sourceId?: string | undefined;
  readonly sourcePath?: string | undefined;
  readonly inSeconds: number;
  readonly outSeconds: number;
  readonly startSeconds: number;
  readonly durationSeconds: number;
  readonly sound?: string | undefined;
  readonly subtitles: readonly DramaCutSubtitle[];
  readonly screenTexts: readonly DramaCutScreenText[];
  readonly audioCues: readonly DramaCutAudioCue[];
}

export interface DramaCutList {
  readonly path: string;
  readonly targetSeconds?: number | undefined;
  readonly aspectSpec?: string | undefined;
  readonly loudness?: string | undefined;
  readonly totalSeconds: number;
  readonly cuts: readonly DramaCutItem[];
}

export type EpisodeAssetEntry =
  | { readonly kind: "prompt"; readonly asset: DramaAsset; readonly visual?: DramaVisualAsset | undefined }
  | { readonly kind: "visual"; readonly asset: DramaVisualAsset };

const ASSET_TITLE_SUFFIX_RE = /(?:角色板|场景板|道具板|设定板|造型板|定妆板|参考板|三视图|设定图|道具图|参考图|角色图|场景图|定妆图|造型图|状态图|空镜|立绘|视角|\s*(?:sheet|plate|reference|ref))$/iu;

export function normalizeAssetTitle(title: string): string {
  let value = title.trim()
    .replace(/（[^）]*）|\([^)]*\)|《[^》]*》/gu, "")
    .replace(/[·｜|\-_\s]+/gu, "")
    .toLocaleLowerCase();
  for (;;) {
    const stripped = value.replace(ASSET_TITLE_SUFFIX_RE, "");
    if (stripped === value || stripped === "") break;
    value = stripped;
  }
  return value;
}

/** Whole IDs only: `IMG-XUTANG` is not a mention of `IMG-XUTANG-02`. */
function visualNamesAssetId(visual: DramaVisualAsset, id: string): boolean {
  return new RegExp(`(?<![A-Z0-9-])${id}(?!-?[A-Z0-9])`, "u").test(visual.description.toLocaleUpperCase());
}

function visualMatchesPromptAsset(visual: DramaVisualAsset, asset: DramaAsset, visuals: readonly DramaVisualAsset[]): boolean {
  if (asset.title === visual.title) return true;
  if (visualNamesAssetId(visual, asset.id)) return true;
  const assetStem = normalizeAssetTitle(asset.title);
  const visualStem = normalizeAssetTitle(visual.title);
  if (assetStem === "" || visualStem === "") return false;
  if (assetStem === visualStem) return true;
  if (visualStem.length >= 2 && assetStem.startsWith(visualStem)) {
    // `林夏宁角色板` belongs to 林夏宁, not to 林夏, when the settings name both.
    const claimedByLongerName = visuals.some((other) => {
      const stem = normalizeAssetTitle(other.title);
      return other.kind === visual.kind && stem.length > visualStem.length && stem.startsWith(visualStem) && assetStem.startsWith(stem);
    });
    if (claimedByLongerName) return false;
    return asset.kind === visual.kind
      || (visual.kind === "character" && (asset.kind === "state" || asset.kind === "unknown"))
      || (asset.kind === "character" && visual.kind === "state");
  }
  return false;
}

/** Of the settings a prompt covers, the one it depicts: named by title, then by ID, then by the longest shared name. */
function primaryVisualFor(asset: DramaAsset, covered: readonly DramaVisualAsset[]): DramaVisualAsset | undefined {
  const stem = normalizeAssetTitle(asset.title);
  return covered.find((visual) => visual.title === asset.title)
    ?? covered.find((visual) => normalizeAssetTitle(visual.title) === stem)
    ?? covered.find((visual) => visualNamesAssetId(visual, asset.id))
    ?? [...covered].sort((left, right) => normalizeAssetTitle(right.title).length - normalizeAssetTitle(left.title).length)[0];
}

/** The character an outfit (`造型 · 顾仲衡—酒红立领外套`) belongs to. */
function wearerOf(outfit: DramaVisualAsset, visuals: readonly DramaVisualAsset[]): DramaVisualAsset | undefined {
  if (outfit.outfit !== true) return undefined;
  return visuals
    .filter((other) => other.kind === "character" && other.outfit !== true && outfit.title.startsWith(other.title))
    .sort((left, right) => right.title.length - left.title.length)[0];
}

/**
 * Merge IMG-* image prompt entries with VISUAL-* setting entries without duplicating
 * the same character, location, or prop (e.g. `江晨角色板` + `江晨`). A character's sheet shows them
 * dressed, so an outfit needs no picture of its own when the sheet's 用途 names it, or when it is the
 * only one they have and no IMG-* of its own is announced.
 */
export function deduplicateEpisodeAssets(production: DramaEpisodeProduction): EpisodeAssetEntry[] {
  const matchedVisualIds = new Set<string>();
  const promptEntries: EpisodeAssetEntry[] = production.assets.map((asset) => {
    const covered = production.visualAssets.filter((visual) => visualMatchesPromptAsset(visual, asset, production.visualAssets));
    for (const visual of covered) matchedVisualIds.add(visual.id);
    return { kind: "prompt", asset, visual: primaryVisualFor(asset, covered) };
  });
  const wornOnSheet = (visual: DramaVisualAsset): boolean => {
    const wearer = wearerOf(visual, production.visualAssets);
    if (wearer === undefined) return false;
    if (production.assets.some((asset) => asset.purpose?.includes(`「${visual.title}」`) === true)) return true;
    return matchedVisualIds.has(wearer.id)
      && !/IMG-[A-Z0-9]/u.test(visual.description.toLocaleUpperCase())
      && production.visualAssets.filter((other) => wearerOf(other, production.visualAssets) === wearer).length === 1;
  };
  const visualEntries: EpisodeAssetEntry[] = production.visualAssets
    .filter((visual) => !matchedVisualIds.has(visual.id) && !wornOnSheet(visual))
    .map((visual) => ({ kind: "visual", asset: visual }));
  return [...promptEntries, ...visualEntries];
}

export function parseEpisodeTitle(
  documents: Readonly<Record<string, string>> | undefined,
  episodeDirectory: string
): string {
  const episodeCode = episodeDirectory.split("/").at(-1) ?? episodeDirectory;
  const screenplay = documents?.[`${episodeDirectory}/剧本.md`];
  if (screenplay !== undefined) {
    const h1 = /^#\s+(.+)$/mu.exec(screenplay)?.[1]?.trim();
    if (h1 !== undefined && h1 !== "") {
      const stripped = h1.replace(new RegExp(`^${episodeCode.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\s*[·｜|：:-]?\\s*`, "iu"), "").trim();
      if (stripped !== "") return stripped;
      return h1;
    }
  }
  return episodeCode;
}

export function parseEpisodeAspect(
  documents: Readonly<Record<string, string>> | undefined,
  episodeDirectory: string
): "wide" | "tall" {
  const cutList = documents?.[`${episodeDirectory}/剪辑单.md`];
  if (cutList !== undefined) {
    const aspect = firstField(cutListHeaderFields(cutList), "画幅与帧率", "画幅");
    const dimensions = aspect?.match(/([0-9]{2,5})\s*[×xX*]\s*([0-9]{2,5})/u);
    if (dimensions !== undefined && dimensions !== null) {
      const width = Number(dimensions[1]);
      const height = Number(dimensions[2]);
      if (width > 0 && height > 0) return height > width ? "tall" : "wide";
    }
  }
  const sources = [
    cutList,
    documents?.[`${episodeDirectory}/视觉设定.md`],
    documents?.[`${episodeDirectory}/图片提示词.md`]
  ].filter((value): value is string => value !== undefined && value !== "").join("\n");
  if (/(?:9\s*[:：]\s*16|竖屏)/iu.test(sources)) return "tall";
  if (/(?:16\s*[:：]\s*9|横屏)/iu.test(sources)) return "wide";
  return "wide";
}

export function parseScreenplayScenes(path: string, content: string): DramaScreenplayScene[] {
  return levelTwoSections(content).flatMap((section) => {
    const heading = section.heading.trim();
    const idMatch = /^([A-Z][A-Z0-9-]{2,})(?:\s*[·｜|]?\s*(.*))?$/u.exec(heading);
    if (idMatch?.[1] === undefined) return [];
    const id = idMatch[1];
    const shortId = id.replace(/^EP\d+-/iu, "");
    const rest = (idMatch[2] ?? "").trim();
    const parts = rest === "" ? [] : rest.split(/\s*[·｜|]\s*/u).map((part) => part.trim()).filter(Boolean);
    let space: string | undefined;
    let time: string | undefined;
    const placeParts: string[] = [];
    for (const part of parts) {
      if (space === undefined && /^(?:内|外|内\/外|外\/内|室内|室外)$/u.test(part)) {
        space = part;
      } else if (time === undefined && /^(?:日|夜|清晨|早晨|上午|中午|午后|下午|黄昏|傍晚|夜晚|深夜|凌晨|白天|晚)$/u.test(part)) {
        time = part;
      } else {
        placeParts.push(part);
      }
    }
    const place = placeParts.join(" · ") || rest || id;
    const dialogueCount = section.body.split(/\r?\n/u).filter((line) => {
      const trimmed = line.trim();
      if (trimmed === "" || /^[#>*\-[【(（]/u.test(trimmed)) return false;
      return /^[^：:\s]{1,12}(?:（[^）]{1,24}）|\([^)]{1,24}\))?[：:]\s*\S/u.test(trimmed);
    }).length;
    return [{
      id,
      shortId,
      heading: rest || id,
      place,
      space,
      time,
      dialogueCount,
      path,
      offset: section.offset
    }];
  });
}

function parseTimeRange(value: string) {
  const match = /^([0-9]*\.[0-9]+|[0-9]+)\s*[-–—－−~～]\s*([0-9]*\.[0-9]+|[0-9]+)(?:\s+(.+))?$/u.exec(value.trim());
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  const [, from, to, text] = match;
  const start = Number(from);
  const end = Number(to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return undefined;
  return { start, end: Math.max(start, end), text: text?.trim(), decimal: from.includes(".") && to.includes(".") };
}

function parseCutSubtitle(
  value: string,
  numbered: boolean,
  windowValue: string | undefined,
  cursor: number,
  durationSeconds: number
): DramaCutSubtitle | undefined {
  if (value === "无") return undefined;
  const inline = parseTimeRange(value);
  // The renderer treats text starting with a range such as 「3-5 天」 as dialogue.
  // Only numbered cues allow integer seconds.
  const hasInlineTiming = inline?.text !== undefined && (numbered || inline.decimal);
  if (numbered && !hasInlineTiming) return undefined;
  const timing = hasInlineTiming ? inline : windowValue === undefined ? undefined : parseTimeRange(windowValue);
  if (!hasInlineTiming && windowValue !== undefined && (timing === undefined || timing.text !== undefined)) return undefined;
  const text = (hasInlineTiming ? inline.text : value)?.replace(/[（(]重点[：:]\s*.+?\s*[）)]$/u, "").trim();
  if (!text) return undefined;
  return {
    startSeconds: cursor + (timing?.start ?? 0),
    endSeconds: cursor + (timing?.end ?? durationSeconds),
    text
  };
}

function parseNumericSeconds(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const match = /([0-9]*\.[0-9]+|[0-9]+)/u.exec(value);
  if (match?.[1] === undefined) return undefined;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function cutListHeaderFields(content: string): ReadonlyMap<string, string> {
  const firstHeading = content.search(/^##[ \t]+CUT-[A-Z0-9-]+/imu);
  return bulletFields(firstHeading < 0 ? content : content.slice(0, firstHeading));
}

export function parseCutList(path: string, content: string): DramaCutList | undefined {
  if (content.trim() === "") return undefined;
  const headerFields = cutListHeaderFields(content);
  const targetSeconds = parseNumericSeconds(firstField(headerFields, "成片目标时长", "目标时长"));
  const aspectSpec = firstField(headerFields, "画幅与帧率", "画幅");
  const loudness = firstField(headerFields, "交付响度", "响度");

  let cursor = 0;
  const cuts: DramaCutItem[] = [];
  for (const section of levelTwoSections(content)) {
    const match = /^(CUT-[A-Z0-9-]+)\s*(?:[·｜|]\s*)?(.*)$/iu.exec(section.heading.trim());
    if (match?.[1] === undefined) continue;
    const id = match[1].toLocaleUpperCase();
    const title = match[2]?.trim() || id;
    const fields = bulletFields(section.body);
    const rawSource = firstField(fields, "来源");
    const sourceId = rawSource?.match(/(?:GROUP|MOTION|SHOT|IMG)-[A-Z0-9-]+/iu)?.[0]?.toLocaleUpperCase();
    const sourcePath = rawSource?.split(/[·｜|]/u).at(-1)?.trim();
    const inSeconds = parseNumericSeconds(firstField(fields, "入点")) ?? 0;
    const outSeconds = parseNumericSeconds(firstField(fields, "出点"));
    const explicitDuration = parseNumericSeconds(firstField(fields, "时长"));
    const durationSeconds = explicitDuration !== undefined && explicitDuration > 0
      ? explicitDuration
      : outSeconds !== undefined && outSeconds > inSeconds
        ? outSeconds - inSeconds
        : 4;
    const resolvedOut = outSeconds ?? inSeconds + durationSeconds;
    const sound = firstField(fields, "声音");

    const subtitles: DramaCutSubtitle[] = [];
    const screenTexts: DramaCutScreenText[] = [];
    const audioCues: DramaCutAudioCue[] = [];

    for (const [key, val] of fields) {
      if (/^字幕(?:\s*\d+)?$/u.test(key)) {
        const numbered = key !== "字幕";
        const subtitle = parseCutSubtitle(val, numbered, numbered ? undefined : fields.get("字幕时间"), cursor, durationSeconds);
        if (subtitle !== undefined) subtitles.push(subtitle);
      } else if (/^画面文字(?:\s*\d+)?$/u.test(key)) {
        const range = parseTimeRange(val);
        if (range?.text !== undefined) {
          screenTexts.push({
            startSeconds: cursor + range.start,
            endSeconds: cursor + Math.max(range.end, range.start + 0.1),
            text: range.text
          });
        }
      } else if (/^(?:音效|配音|配乐|环境声|BGM)(?:\s*\d+)?$/iu.test(key)) {
        const kind: DramaCutAudioCue["kind"] = key.startsWith("配音")
          ? "voice"
          : /^(?:配乐|环境声|BGM)/iu.test(key) ? "bgm" : "sfx";
        const range = parseTimeRange(val);
        if (range?.text !== undefined) {
          audioCues.push({
            kind,
            startSeconds: cursor + range.start,
            endSeconds: cursor + range.end,
            label: range.text
          });
        } else {
          const voiceStart = kind === "voice" ? /^(-?(?:[0-9]*\.[0-9]+|[0-9]+))\s/u.exec(val)?.[1] : undefined;
          const at = voiceStart !== undefined ? Number(voiceStart) : parseNumericSeconds(val) ?? 0;
          audioCues.push({ kind, startSeconds: cursor + at, label: val });
        }
      }
    }

    const index = cuts.length + 1;
    const numMatch = /(\d+)$/u.exec(id);
    const label = numMatch?.[1] ? numMatch[1].slice(-2) : String(index).padStart(2, "0");
    cuts.push({
      id,
      index,
      label,
      title,
      sourceId,
      sourcePath,
      inSeconds,
      outSeconds: resolvedOut,
      startSeconds: cursor,
      durationSeconds,
      sound,
      subtitles,
      screenTexts,
      audioCues
    });
    cursor += durationSeconds;
  }

  if (cuts.length === 0) return undefined;
  return {
    path,
    targetSeconds,
    aspectSpec,
    loudness,
    totalSeconds: cursor > 0 ? cursor : targetSeconds ?? 0,
    cuts
  };
}

export function targetDisplayName(
  production: DramaEpisodeProduction | undefined,
  id: string,
  documents?: Readonly<Record<string, string>>
): string {
  if (id === "BATCH-KEYFRAMES") return "批量关键帧";
  if (id === "BATCH-VIDEOS") return "批量镜头视频";
  if (production === undefined) return id;
  if (id === production.episodeDirectory) return "本集成片";
  const matched = production.shots.find((item) => item.id === id)?.title
    ?? production.assets.find((item) => item.id === id)?.title
    ?? production.visualAssets.find((item) => item.id === id)?.title
    ?? production.motions.find((item) => item.id === id)?.title
    ?? production.groups.find((item) => item.id === id)?.title
    ?? production.music.find((item) => item.id === id)?.title;
  if (matched !== undefined) return matched;
  const screenplay = documents?.[`${production.episodeDirectory}/剧本.md`];
  if (screenplay !== undefined) {
    const heading = new RegExp(`^##\\s+${id.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:\\s*[·｜|]?\\s*(.*))?$`, "imu").exec(screenplay)?.[1]?.trim();
    if (heading) return heading;
  }
  return id;
}
