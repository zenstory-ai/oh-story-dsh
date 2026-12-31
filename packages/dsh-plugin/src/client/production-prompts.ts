/**
 * What the 短剧 buttons send to Chat: short messages in the creator's voice. The rules a paid run and an
 * assembly must follow are in the Skill text these messages load (`../drama-generation-rules.ts`).
 * Every paid message still says to show parameters and cost first and wait, so it holds even when the
 * creator's own copy of the Skill replaces the bundled one.
 */
import { targetDisplayName, type DramaEpisodeProduction } from "./drama-production.js";
import type { UnseenJob } from "./production-media-runs.js";
import type { ProductionJob, ProductionMediaVersion } from "./production-runtime.js";

const CONFIRM_FIRST = "先给我看参数和费用，我确认后再开始。";
/** What the creator calls the services an order may need. */
export const GENERATION_SERVICE_NAME = { image: "图片", video: "视频", music: "配乐" } as const;
const TITLE_LIMIT = 18;

/** The creator goes on without a service: the Agent cannot see that, and must not ask for a confirmation nothing can follow. */
function notConnected(kind: ProductionJob["kind"] | "music", missing: boolean): string {
  return missing && kind !== "composition" ? `\n${GENERATION_SERVICE_NAME[kind]}生成服务还没连接：先说明这一点，连好之前不要请我确认生成。` : "";
}

/**
 * What the workbench needs to follow a job, said in every message that has a 任务 ID, so that it holds even
 * when the creator's own copy of the Skill leaves it out. No colon after 任务 ID here: see `earlierJobs`.
 */
const NAME_THE_JOB = "文件名带上任务 ID；确认后先登记任务再生成。";

/** What a target is generated from: a shot's video comes from its group or motion prompt. */
export function resolveSourceEntry(production: DramaEpisodeProduction, targetId: string, kind: ProductionJob["kind"]): string {
  if (kind !== "video") return targetId;
  if (targetId.startsWith("GROUP-") || targetId.startsWith("MOTION-")) return targetId;
  const shot = production.shots.find((item) => item.id === targetId);
  return shot?.group?.id ?? shot?.motion?.id ?? targetId;
}

/**
 * The episode's documents the Agent reads to carry an order out. A message only names its target, and the
 * Agent reads the text from disk: the entry itself, the entries of its references and voices, and what the
 * bundled scripts check it against.
 */
export function documentsRead(kind: ProductionJob["kind"] | "music" | "prompt", targetId?: string): readonly string[] {
  switch (kind) {
    case "image": return targetId === undefined || targetId.startsWith("SHOT-") ? ["分镜.md", "图片提示词.md"] : ["视觉设定.md", "图片提示词.md"];
    case "video": return ["视觉设定.md", "分镜.md", "图片提示词.md", "视频提示词.md"];
    case "music": return ["视频提示词.md"];
    case "prompt": return ["视觉设定.md", "图片提示词.md"];
    case "composition": return ["剧本.md", "分镜.md", "图片提示词.md", "视频提示词.md", "剪辑单.md"];
  }
}

function episodeName(production: DramaEpisodeProduction): string {
  const directory = production.episodeDirectory.split("/").at(-1) ?? production.episodeDirectory;
  const number = /^EP0*(\d+)$/iu.exec(directory)?.[1];
  return number === undefined ? directory : `第 ${number} 集`;
}

/**
 * Sends the Agent after the earlier jobs first, once the creator has confirmed an order that may repeat
 * them. Their IDs must not follow 「任务 ID：」, by which the workbench finds a job in DSH's queue. It says
 * how to get their results, not only that they come first, for the same reason as `CONFIRM_FIRST`.
 */
function earlierJobs(unseen: readonly UnseenJob[]): string {
  if (unseen.length === 0) return "";
  const lines = new Map(unseen.map(({ id, run }) => [id, `- ${id}（${run.status === "elsewhere" ? "在原来的对话里开始" : "没有结束记录"}${run.label === undefined ? "" : `，命令：${run.label}`}）`]));
  return `先核对以前的任务。下面这些任务可能已经包含这次要生成的内容，也可能还在运行或已经扣费：
${[...lines.values()].join("\n")}
先检查它们的成果文件，并在 shell 里运行 production_tool.py 的 audit；报告 orphaned_provider_job 的，用 collect --job-id 取回成果。已经取回成果的不再准备。把核对结果写在参数和费用前面，由我决定是否继续。

`;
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
  chosenReferences: readonly ProductionMediaVersion[],
  unseen: readonly UnseenJob[] = [],
  missingService = false
): string {
  const sourceEntry = resolveSourceEntry(production, job.targetId, job.kind);
  const name = entryName(production, sourceEntry);
  const output = job.kind === "video" ? "视频" : name.startsWith("镜头") ? "关键帧" : "图片";
  return `/short-drama-produce

${earlierJobs(unseen)}准备生成：${episodeName(production)} · ${name}的${output}。${CONFIRM_FIRST}${notConnected(job.kind, missingService)}
对象：${sourceEntry}
放到：${production.episodeDirectory}/制作成果/${sourceEntry}
任务 ID：${job.id}
${NAME_THE_JOB}${chosenReferences.length === 0 ? "" : `\n我选的参考图：\n${chosenReferences.map((item) => item.path ?? item.url).join("\n")}`}`;
}

export function nativeBatchPrompt(
  production: DramaEpisodeProduction,
  job: ProductionJob,
  candidates: readonly { readonly id: string }[],
  unseen: readonly UnseenJob[] = [],
  missingService = false
): string {
  const entries = [...new Set(candidates.map((item) => resolveSourceEntry(production, item.id, job.kind)))];
  return `/short-drama-produce

${earlierJobs(unseen)}准备生成：${episodeName(production)} · ${String(entries.length)} 个${job.kind === "image" ? "镜头的关键帧" : "视频"}。${CONFIRM_FIRST}${notConnected(job.kind, missingService)}
放到：${production.episodeDirectory}/制作成果
任务 ID：${job.id}
${NAME_THE_JOB}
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
  music: { readonly id: string; readonly title: string },
  missingService = false
): string {
  return `/short-drama-produce

准备生成：${episodeName(production)} · 配乐${quoted(music.title)}。${CONFIRM_FIRST}${notConnected("music", missingService)}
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
