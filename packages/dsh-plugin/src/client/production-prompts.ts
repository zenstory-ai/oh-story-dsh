/**
 * What the 短剧 buttons send to Chat: short messages in the creator's voice. The rules a paid run and an
 * assembly must follow are in the Skill text these messages load (`../drama-generation-rules.ts`).
 * Every paid message still says to show parameters and cost first and wait, so it holds even when the
 * creator's own copy of the Skill replaces the bundled one.
 */
import { targetDisplayName, type DramaEpisodeProduction } from "./drama-production.js";
import type { ProductionJob, ProductionMediaVersion } from "./production-runtime.js";

const CONFIRM_FIRST = "先给我看参数和费用，我确认后再开始。";
const TITLE_LIMIT = 18;

function resolveSourceEntry(production: DramaEpisodeProduction, targetId: string, kind: ProductionJob["kind"]): string {
  if (kind !== "video") return targetId;
  if (targetId.startsWith("GROUP-") || targetId.startsWith("MOTION-")) return targetId;
  const shot = production.shots.find((item) => item.id === targetId);
  return shot?.group?.id ?? shot?.motion?.id ?? targetId;
}

function episodeName(production: DramaEpisodeProduction): string {
  const directory = production.episodeDirectory.split("/").at(-1) ?? production.episodeDirectory;
  const number = /^EP0*(\d+)$/iu.exec(directory)?.[1];
  return number === undefined ? directory : `第 ${number} 集`;
}

function quoted(title: string): string {
  const characters = [...title];
  return `「${characters.length > TITLE_LIMIT ? `${characters.slice(0, TITLE_LIMIT - 1).join("")}…` : title}」`;
}

/** The entry as the creator knows it: its shot numbers and title, or the setting's name. */
function entryName(production: DramaEpisodeProduction, id: string): string {
  const members = production.shots.flatMap((shot, index) => (
    shot.id === id || shot.motion?.id === id || shot.group?.id === id ? [String(index + 1).padStart(2, "0")] : []
  ));
  const numbers = members.length > 2 ? `${members[0]!}–${members.at(-1)!}` : members.join("、");
  const title = quoted(targetDisplayName(production, id));
  return members.length === 0 ? `设定${title}` : `镜头 ${numbers}${title}`;
}

/** @param chosenReferences - pictures the creator picked; the entry's own references need no mention. */
export function nativeProductionPrompt(
  production: DramaEpisodeProduction,
  job: ProductionJob,
  chosenReferences: readonly ProductionMediaVersion[]
): string {
  const sourceEntry = resolveSourceEntry(production, job.targetId, job.kind);
  const name = entryName(production, sourceEntry);
  const output = job.kind === "video" ? "视频" : name.startsWith("镜头") ? "关键帧" : "图片";
  return `/short-drama-produce

准备生成：${episodeName(production)} · ${name}的${output}。${CONFIRM_FIRST}
对象：${sourceEntry}
放到：${production.episodeDirectory}/制作成果/${sourceEntry}
任务 ID：${job.id}${chosenReferences.length === 0 ? "" : `\n我选的参考图：\n${chosenReferences.map((item) => item.path ?? item.url).join("\n")}`}`;
}

export function nativeBatchPrompt(
  production: DramaEpisodeProduction,
  job: ProductionJob,
  candidates: readonly { readonly id: string }[]
): string {
  const entries = [...new Set(candidates.map((item) => resolveSourceEntry(production, item.id, job.kind)))];
  return `/short-drama-produce

准备生成：${episodeName(production)} · ${String(entries.length)} 个${job.kind === "image" ? "镜头的关键帧" : "视频"}。${CONFIRM_FIRST}
放到：${production.episodeDirectory}/制作成果
任务 ID：${job.id}
镜头：
${entries.map((id) => `${id} · ${entryName(production, id)}`).join("\n")}`;
}

export function nativeVisualImagePromptRequest(
  production: DramaEpisodeProduction,
  visual: { readonly id: string; readonly title: string; readonly path?: string | undefined }
): string {
  return `/short-drama-image-prompts

给${episodeName(production)}的设定${quoted(visual.title)}写一条图片提示词（IMG-*），之后要用它生成图片。
对象：${visual.id}${visual.path === undefined ? "" : `\n来源：${visual.path}`}
写到：${production.episodeDirectory}/图片提示词.md`;
}

export function nativeMusicProductionPrompt(
  production: DramaEpisodeProduction,
  music: { readonly id: string; readonly title: string }
): string {
  return `/short-drama-produce

准备生成：${episodeName(production)} · 配乐${quoted(music.title)}。${CONFIRM_FIRST}
对象：${music.id}
放到：${production.episodeDirectory}/制作成果/${music.id}`;
}

export function nativeCompositionPrompt(
  production: DramaEpisodeProduction,
  job: ProductionJob,
  orderedSources: readonly {
    readonly shotId: string;
    readonly sourceId: string;
    readonly kind: ProductionMediaVersion["kind"];
    readonly path: string;
    readonly durationSeconds?: number | undefined;
  }[]
): string {
  return `/short-drama-edit

合成${episodeName(production)}的成片。镜头顺序和每个镜头用的素材按我排好的来，不要换。
剪辑单：${production.episodeDirectory}/剪辑单.md
放到：${production.episodeDirectory}/制作成果/成片
任务 ID：${job.id}
镜头：
${orderedSources.map((source, index) => `${String(index + 1)}. ${source.shotId} → ${source.sourceId} · ${source.kind === "video" ? "视频" : "静帧"} · ${source.path}${source.kind === "image" ? ` · 分镜时长 ${source.durationSeconds === undefined ? "未填写" : `${String(source.durationSeconds)} 秒`}` : ""}`).join("\n")}`;
}
