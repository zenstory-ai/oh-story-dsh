import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { HostText } from "./host-text.js";

export type ArchetypeMode = "long" | "short";

export interface ArchetypeTrackMeta {
  readonly trackId: string;
  readonly mode: ArchetypeMode;
  readonly slug: string;
  readonly name: string;
  readonly title: HostText;
}

export interface ArchetypeCard {
  readonly id: string;
  readonly title: string;
  readonly world: string;
  readonly stage: string;
  readonly stageIndex: number;
  readonly leaf: string;
  readonly chapterBandLabel: string;
  readonly chapterBands: readonly string[];
  readonly story: string;
  readonly variants: readonly string[];
  readonly coOccursWith: readonly string[];
  readonly bookCount: number;
  readonly trackId?: string | undefined;
  readonly trackName?: string | undefined;
}

export interface ArchetypeQueryInput {
  readonly track?: string | undefined;
  readonly genre?: string | undefined;
  readonly mode?: string | undefined;
  readonly world?: string | undefined;
  readonly stage?: string | undefined;
  readonly band?: string | undefined;
  readonly query?: string | undefined;
  readonly limit?: number | undefined;
  readonly refresh?: boolean | undefined;
  readonly detectedGenre?: string | undefined;
  readonly detectedMode?: ArchetypeMode | undefined;
}

export interface ArchetypeAtlasOptions {
  readonly baseUrl?: string | undefined;
  readonly cacheDir?: string | undefined;
  readonly ttlMs?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export interface ArchetypeQueryPayload {
  readonly ok: boolean;
  readonly offline: boolean;
  readonly degraded: boolean;
  readonly source: "network" | "cache" | "cache-offline" | "offline-degraded" | "catalog-only";
  readonly catalog: readonly ArchetypeTrackMeta[];
  readonly detectedGenre?: string | undefined;
  readonly detectedMode?: ArchetypeMode | undefined;
  readonly track?: ArchetypeTrackMeta | undefined;
  readonly updatedAt?: string | undefined;
  readonly worlds: readonly string[];
  readonly stagesByWorld: Readonly<Record<string, readonly string[]>>;
  readonly combosByWorld: Readonly<Record<string, readonly string[]>>;
  readonly totalMatched: number;
  readonly cards: readonly ArchetypeCard[];
  readonly message?: HostText | undefined;
}

interface SearchIndexPayload {
  readonly v?: number;
  readonly t?: ReadonlyArray<readonly [string, string, string]>;
  readonly w?: readonly string[];
  readonly st?: readonly string[];
  readonly k?: readonly string[];
  readonly r?: ReadonlyArray<readonly unknown[]>;
}

interface ParsedTrackData {
  readonly track: ArchetypeTrackMeta;
  readonly updatedAt: string;
  readonly worlds: readonly string[];
  readonly stagesByWorld: Readonly<Record<string, readonly string[]>>;
  readonly combosByWorld: Readonly<Record<string, readonly string[]>>;
  readonly cards: readonly ArchetypeCard[];
}

const DEFAULT_BASE_URL = "https://zenstory.ai";
const DEFAULT_TTL_MS = 24 * 3_600 * 1_000;
const DEFAULT_TIMEOUT_MS = 4_500;
const DEFAULT_LIMIT = 18;
const MAX_LIMIT = 60;

export const BUILTIN_ARCHETYPE_TRACKS: ReadonlyArray<{
  readonly mode: ArchetypeMode;
  readonly slug: string;
  readonly title: HostText;
}> = [
  { mode: "long", slug: "chuantong-xuanhuan", title: { zh: "传统玄幻仙侠", en: "Traditional Xianxia & Fantasy" } },
  { mode: "long", slug: "xingzhen-tanan", title: { zh: "刑侦探案悬疑", en: "Crime & Detective Mystery" } },
  { mode: "long", slug: "dongman-yansheng", title: { zh: "动漫男频衍生", en: "Anime & Derivative Fiction" } },
  { mode: "long", slug: "lishi-quanmou", title: { zh: "历史架空权谋", en: "Historical Court Intrigue" } },
  { mode: "long", slug: "lishi-tianmu", title: { zh: "历史脑洞天幕", en: "Historical Sky-Screen" } },
  { mode: "long", slug: "gudai-zhongtian", title: { zh: "古代种田经商", en: "Ancient Farming & Commerce" } },
  { mode: "long", slug: "guyan-zhaidou", title: { zh: "古言宅斗重生", en: "Ancient Household Intrigue & Rebirth" } },
  { mode: "long", slug: "guyan-chuanshu", title: { zh: "古言脑洞穿书", en: "Ancient Book-Transmigration" } },
  { mode: "long", slug: "nvpin-niandai-junhun", title: { zh: "女频年代军婚", en: "Period Military Marriage" } },
  { mode: "long", slug: "nvpin-moshi-tunhuo", title: { zh: "女频末世天灾囤货", en: "Disaster Stockpiling Survival" } },
  { mode: "long", slug: "nvpin-majia", title: { zh: "女频马甲星光", en: "Secret-Identity Prodigy" } },
  { mode: "long", slug: "guanchang-shangzhan", title: { zh: "官场商战职场", en: "Civil Service & Corporate Rivalry" } },
  { mode: "long", slug: "jiazu-zongmen", title: { zh: "家族宗门修仙", en: "Clan & Sect Cultivation" } },
  { mode: "long", slug: "huanxiang-yanqing", title: { zh: "幻想言情仙侠", en: "Xianxia Fantasy Romance" } },
  { mode: "long", slug: "yushou-zhuanzhi", title: { zh: "御兽全民转职", en: "Beast-Taming & Class Awakening" } },
  { mode: "long", slug: "kuaichuan-wuxian", title: { zh: "快穿无限流", en: "World-Hopping & Infinite Realms" } },
  { mode: "long", slug: "xuanyi-lingyi", title: { zh: "悬疑灵异", en: "Supernatural & Occult Suspense" } },
  { mode: "long", slug: "kangzhan-diezhan", title: { zh: "抗战谍战军事", en: "Wartime Espionage & Military" } },
  { mode: "long", slug: "moshi-kehuan", title: { zh: "末世规则科幻", en: "Post-Apocalyptic & Rule Sci-Fi" } },
  { mode: "long", slug: "youxi-dianjing", title: { zh: "游戏电竞体育", en: "Gaming, Esports & Sports" } },
  { mode: "long", slug: "keyan-heikeji", title: { zh: "爱国科研黑科技", en: "Frontier Tech & R&D" } },
  { mode: "long", slug: "xuanhuan-fantaolu", title: { zh: "玄幻脑洞反套路", en: "Subversive High-Concept Fantasy" } },
  { mode: "long", slug: "xianyan-chigua", title: { zh: "现言脑洞吃瓜", en: "Modern Mind-Reading & Gossip" } },
  { mode: "long", slug: "nanpin-niandai-xiangcun", title: { zh: "男频年代乡村", en: "Period Rural Entrepreneurship" } },
  { mode: "long", slug: "nanpin-wenyu", title: { zh: "男频文娱华娱", en: "Showbiz & Entertainment" } },
  { mode: "long", slug: "nanpin-chongsheng-qingchun", title: { zh: "男频重生青春", en: "Youth Rebirth & Startups" } },
  { mode: "long", slug: "meishi-jingying", title: { zh: "美食日常经营", en: "Culinary & Shop Management" } },
  { mode: "long", slug: "zhichang-hunlian", title: { zh: "职场婚恋现实", en: "Workplace & Modern Marriage" } },
  { mode: "long", slug: "xifang-qihuan", title: { zh: "西方奇幻领主", en: "Western Fantasy Territory Lord" } },
  { mode: "long", slug: "zhutian-chuansuo", title: { zh: "诸天万界穿梭", en: "Multiverse & Dimensional Travel" } },
  { mode: "long", slug: "haomen-nuelian", title: { zh: "豪门虐恋追妻", en: "Chaebol Angst & Second-Chance" } },
  { mode: "long", slug: "dushi-shenhao", title: { zh: "都市日常神豪", en: "Urban Tycoon" } },
  { mode: "long", slug: "dushi-naodong-xitong", title: { zh: "都市脑洞系统", en: "Urban High-Concept System" } },
  { mode: "long", slug: "dushi-xiuzhen", title: { zh: "都市高手修真", en: "Urban Cultivation Master" } },
  { mode: "long", slug: "dushi-gaowu", title: { zh: "都市高武异能", en: "Urban Martial Arts & Esper" } },
  { mode: "long", slug: "xiaoyuan-tianchong", title: { zh: "青春校园甜宠", en: "Campus Sweet Romance" } },
  { mode: "short", slug: "zhuiqi-huozangchang", title: { zh: "追妻火葬场", en: "Regret & Groveling Romance" } },
  { mode: "short", slug: "shiqing-dalian", title: { zh: "世情打脸", en: "Family Drama & Comeuppance" } },
  { mode: "short", slug: "qinqing-jiushu", title: { zh: "亲情温情救赎", en: "Family Bonds & Redemption" } },
  { mode: "short", slug: "xianxia-qihuan", title: { zh: "仙侠奇幻", en: "Xianxia & Short Fantasy" } },
  { mode: "short", slug: "guyan-qingyuan", title: { zh: "古言情缘", en: "Ancient Romance" } },
  { mode: "short", slug: "fuchou-dalian", title: { zh: "复仇打脸", en: "Revenge & Reckoning" } },
  { mode: "short", slug: "yulequan-mingxing", title: { zh: "娱乐圈明星", en: "Celebrity & Showbiz" } },
  { mode: "short", slug: "zhaidou-gongdou", title: { zh: "宅斗宫斗", en: "Manor & Palace Intrigue" } },
  { mode: "short", slug: "niandai-chongsheng-dalian", title: { zh: "年代重生打脸", en: "Period Rebirth & Comeuppance" } },
  { mode: "short", slug: "zongcai-haomen", title: { zh: "总裁豪门", en: "CEO & Wealthy Family" } },
  { mode: "short", slug: "xuanyi", title: { zh: "悬疑", en: "Short Mystery & Suspense" } },
  { mode: "short", slug: "moshi-qiusheng", title: { zh: "末世重生求生", en: "Apocalypse Rebirth Survival" } },
  { mode: "short", slug: "xiaoyuan-anlian", title: { zh: "校园青春暗恋", en: "Campus Crush & Youth" } },
  { mode: "short", slug: "tianchong", title: { zh: "甜宠", en: "Sweet Romance" } },
  { mode: "short", slug: "nanpin-lishi-jiakong", title: { zh: "男频历史架空", en: "Alternate History (Short)" } },
  { mode: "short", slug: "nanpin-xuanhuan-gaowu", title: { zh: "男频玄幻高武", en: "High-Martial Fantasy (Short)" } },
  { mode: "short", slug: "nanpin-dushi-fansha", title: { zh: "男频都市反杀", en: "Urban Counterstrike" } },
  { mode: "short", slug: "nanpin-chongsheng-xiaoyuan", title: { zh: "男频重生校园", en: "Campus Rebirth (Short)" } },
  { mode: "short", slug: "zhichang-fansha", title: { zh: "职场行业反杀", en: "Workplace Counterstrike" } },
  { mode: "short", slug: "naodong-sheding", title: { zh: "脑洞设定流", en: "High-Concept Premise" } },
  { mode: "short", slug: "guize-guaitan", title: { zh: "规则民俗怪谈", en: "Folklore & Rule Horror" } },
  { mode: "short", slug: "dushi-xuanxue", title: { zh: "都市玄学奇幻", en: "Urban Occult & Metaphysics" } }
];

const OFFLINE_UNCACHED_MESSAGE: HostText = {
  zh: "当前处于离线状态且本地暂无该题材缓存，联网后即可加载故事原型图谱。",
  en: "Offline with no local cache for this genre track yet. Connect to the internet to load the Story Archetype Atlas."
};

export function defaultArchetypeCacheDir(): string {
  const envDir = process.env.ZENSTORY_ARCHETYPES_CACHE_DIR;
  if (envDir !== undefined && envDir.trim() !== "") return resolve(envDir);
  const home = homedir();
  if (process.platform === "darwin" && home !== "") {
    return join(home, "Library", "Caches", "oh-story", "archetypes");
  }
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA ?? (home !== "" ? join(home, "AppData", "Local") : tmpdir());
    return join(base, "oh-story", "archetypes");
  }
  const xdg = process.env.XDG_CACHE_HOME ?? (home !== "" ? join(home, ".cache") : tmpdir());
  return join(xdg, "oh-story", "archetypes");
}

function cleanGenreToken(raw: string | undefined): string {
  if (raw === undefined) return "";
  let val = (raw.replace(/`+/gu, "").replace(/\*\*/gu, "").split(/[（(｜|#]/u)[0] ?? "").trim();
  if (val === "" || /^\[.*\]$/u.test(val) || /^\{.*\}$/u.test(val) || val === "待定" || val === "无") {
    return "";
  }
  if (val.includes("/") || val.endsWith(".md")) {
    val = basename(val, ".md");
  }
  return val.trim();
}

/* not-ui: Markdown field names in project setting files (设定/题材定位.md and 设定.md) */
const LONG_GENRE_FIELDS = ["题材参考包", "主选流派包", "流派包", "辅题材包", "题材"] as const;
/* not-ui: Markdown field names in short-story setting files (设定.md) */
const SHORT_GENRE_FIELDS = ["题材参考包", "流派包", "题材", "流派"] as const;

export function extractGenreFromSettingText(text: string, modeHint: ArchetypeMode): string {
  const labels = modeHint === "long" ? LONG_GENRE_FIELDS : SHORT_GENRE_FIELDS;
  for (const label of labels) {
    const lineRe = new RegExp(`(?:^|\\n)[ \\t]*[-*+]?[ \\t]*\\*{0,2}${label}\\*{0,2}[ \\t]*[：:][ \\t]*([^\\n|]+)`, "u");
    const lineMatch = lineRe.exec(text);
    if (lineMatch?.[1] !== undefined) {
      const cleaned = cleanGenreToken(lineMatch[1]);
      if (cleaned !== "") return cleaned;
    }
    const tableRe = new RegExp(`\\|[ \\t]*\\*{0,2}${label}\\*{0,2}[ \\t]*\\|[ \\t]*([^|\\n]+)\\|`, "u");
    const tableMatch = tableRe.exec(text);
    if (tableMatch?.[1] !== undefined) {
      const cleaned = cleanGenreToken(tableMatch[1]);
      if (cleaned !== "") return cleaned;
    }
  }
  return "";
}

/**
 * Inspect workspace file paths (prioritizing any currently open book prefix from `selectedPath`)
 * to identify the active story project's mode (`long` vs `short`) and declared genre pack.
 */
export async function detectWorkspaceStoryGenre(
  filePaths: readonly string[],
  selectedPath: string | undefined,
  readText: (relativePath: string) => Promise<string | undefined>
): Promise<{ readonly mode?: ArchetypeMode | undefined; readonly genre?: string | undefined }> {
  const prefix = selectedPath !== undefined && selectedPath.includes("/")
    ? selectedPath.split("/", 1)[0]
    : undefined;

  /* not-ui: project setting filenames defined by Oh Story skills */
  const longCandidates = filePaths.filter((p) => p === "设定/题材定位.md" || p.endsWith("/设定/题材定位.md"));
  /* not-ui: short-story setting filenames defined by Oh Story skills */
  const shortCandidates = filePaths.filter((p) =>
    p === "设定.md" || p.endsWith("/设定.md") || p === "题材与大纲.md" || p.endsWith("/题材与大纲.md")
  );

  const prioritize = (paths: readonly string[]): readonly string[] => {
    if (prefix === undefined || prefix === "") return paths;
    return [
      ...paths.filter((p) => p.startsWith(`${prefix}/`)),
      ...paths.filter((p) => !p.startsWith(`${prefix}/`))
    ];
  };

  const preferShort = selectedPath !== undefined && (
    selectedPath === "设定.md" || selectedPath === "小节大纲.md" || selectedPath === "正文.md"
    || selectedPath.endsWith("/设定.md") || selectedPath.endsWith("/小节大纲.md")
  );

  const orderedGroups: ReadonlyArray<{ readonly mode: ArchetypeMode; readonly paths: readonly string[] }> = preferShort
    ? [{ mode: "short", paths: prioritize(shortCandidates) }, { mode: "long", paths: prioritize(longCandidates) }]
    : [{ mode: "long", paths: prioritize(longCandidates) }, { mode: "short", paths: prioritize(shortCandidates) }];

  let fallbackMode: ArchetypeMode | undefined;
  for (const group of orderedGroups) {
    for (const candidate of group.paths) {
      fallbackMode ??= group.mode;
      const content = await readText(candidate);
      if (content === undefined) continue;
      const genre = extractGenreFromSettingText(content, group.mode);
      if (genre !== "") return { mode: group.mode, genre };
    }
  }

  if (fallbackMode !== undefined) return { mode: fallbackMode };
  if (filePaths.some((p) => p.startsWith("大纲/") || p.includes("/大纲/") || p.startsWith("追踪/") || p.includes("/追踪/"))) {
    return { mode: "long" };
  }
  if (filePaths.some((p) => p === "小节大纲.md" || p === "正文.md" || p.endsWith("/小节大纲.md"))) {
    return { mode: "short" };
  }
  return {};
}

export function buildArchetypeCatalog(searchIndex?: SearchIndexPayload): readonly ArchetypeTrackMeta[] {
  const map = new Map<string, ArchetypeTrackMeta>();
  for (const entry of BUILTIN_ARCHETYPE_TRACKS) {
    const trackId = `${entry.mode}/${entry.slug}`;
    map.set(trackId, {
      trackId,
      mode: entry.mode,
      slug: entry.slug,
      name: entry.title.zh,
      title: entry.title
    });
  }
  for (const item of searchIndex?.t ?? []) {
    const [rawMode, slug, name] = item;
    if ((rawMode === "long" || rawMode === "short") && slug !== "" && name !== "") {
      const trackId = `${rawMode}/${slug}`;
      const existing = map.get(trackId);
      if (existing === undefined) {
        map.set(trackId, { trackId, mode: rawMode, slug, name, title: { zh: name, en: slug } });
      }
    }
  }
  return [...map.values()];
}

export function resolveArchetypeTrack(
  catalog: readonly ArchetypeTrackMeta[],
  input: { readonly track?: string | undefined; readonly genre?: string | undefined; readonly mode?: string | undefined }
): ArchetypeTrackMeta | undefined {
  const modeFilter = input.mode === "long" || input.mode === "short" ? input.mode : undefined;
  if (input.track !== undefined && input.track.trim() !== "") {
    const norm = input.track.trim().replace(/^\/+|\/+$/gu, "");
    const exactId = catalog.find((t) => t.trackId === norm);
    if (exactId !== undefined) return exactId;
    const bySlug = catalog.filter((t) => t.slug === norm && (modeFilter === undefined || t.mode === modeFilter));
    if (bySlug.length > 0) return bySlug.find((t) => t.mode === "long") ?? bySlug[0];
    const byName = catalog.filter((t) => t.name === norm && (modeFilter === undefined || t.mode === modeFilter));
    if (byName.length > 0) return byName[0];
  }
  if (input.genre !== undefined && input.genre.trim() !== "") {
    const cleaned = cleanGenreToken(input.genre) || input.genre.trim();
    const pool = modeFilter !== undefined ? catalog.filter((t) => t.mode === modeFilter) : catalog;
    const exact = pool.find((t) => t.name === cleaned || t.slug === cleaned || t.trackId === cleaned);
    if (exact !== undefined) return exact;
    const partial = pool.filter((t) => t.name.includes(cleaned) || cleaned.includes(t.name));
    if (partial.length > 0) {
      return [...partial].sort((a, b) => Math.abs(a.name.length - cleaned.length) - Math.abs(b.name.length - cleaned.length))[0];
    }
  }
  return undefined;
}

function parseBandsFromLabel(label: string): readonly string[] {
  if (label === "") return [];
  const bands: string[] = [];
  if (/黄金三章|1[–-]3/u.test(label)) bands.push("1-3");
  if (/4[–-]15/u.test(label)) bands.push("4-15");
  if (/16[–-]50/u.test(label)) bands.push("16-50");
  if (/51[–-]100/u.test(label)) bands.push("51-100");
  if (/51[–-]150/u.test(label)) bands.push("51-150");
  if (/151\+|150\s*章后/u.test(label)) bands.push("151+");
  return bands;
}

function splitVariantsLine(raw: string): readonly string[] {
  const trimmed = raw.trim();
  if (trimmed === "") return [];
  return trimmed
    .split(/(?<=。)；|；/u)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

interface SearchRowMeta {
  readonly id: string;
  readonly bookCount: number;
  readonly motifs: readonly string[];
}

function buildSearchMetaForTrack(
  searchIndex: SearchIndexPayload | undefined,
  trackMeta: ArchetypeTrackMeta
): ReadonlyMap<string, SearchRowMeta> | undefined {
  if (searchIndex?.t === undefined || searchIndex.r === undefined) return undefined;
  const ti = searchIndex.t.findIndex((item) => item[0] === trackMeta.mode && item[1] === trackMeta.slug);
  if (ti < 0) return undefined;
  const worlds = searchIndex.w ?? [];
  const motifsDict = searchIndex.k ?? [];
  const lookup = new Map<string, SearchRowMeta>();
  for (const row of searchIndex.r) {
    if (row[0] !== ti) continue;
    const rawId = row[1];
    const id = typeof rawId === "number" ? `P${String(rawId).padStart(5, "0")}` : typeof rawId === "string" ? rawId : "";
    const worldIdx = typeof row[2] === "number" ? row[2] : -1;
    const world = (worldIdx >= 0 ? worlds[worldIdx] : undefined) ?? "";
    const title = typeof row[4] === "string" ? row[4] : "";
    const bookCount = typeof row[6] === "number" ? row[6] : 1;
    const rawMotifs = Array.isArray(row[7]) ? row[7] : [];
    const motifs = rawMotifs
      .map((idx) => (typeof idx === "number" ? motifsDict[idx] : undefined))
      .filter((val): val is string => val !== undefined && val !== "");
    const meta: SearchRowMeta = { id, bookCount, motifs };
    lookup.set(`${world}::${title}`, meta);
    if (!lookup.has(`*::${title}`)) lookup.set(`*::${title}`, meta);
  }
  return lookup;
}

/* not-ui: structural field prefixes inside upstream /zh/research/<mode>/<slug>.md Markdown mirrors */
const MD_PREFIX = {
  total: "- 桥段总数：",
  stages: "**剧情推进节奏**",
  leaf: "- 桥段分类：",
  story: "- 桥段写法：",
  variants: "- 不同写法：",
  paired: "- 常搭着写：",
  defaultWorld: "默认"
} as const;

export function parseTrackMarkdown(
  markdown: string,
  trackMeta: ArchetypeTrackMeta,
  searchMeta?: ReadonlyMap<string, SearchRowMeta>
): ParsedTrackData {
  const lines = markdown.split(/\r?\n/u);
  let updatedAt = "";
  const worlds: string[] = [];
  const stagesByWorld: Record<string, string[]> = {};
  const combosByWorld: Record<string, string[]> = {};
  const cards: Array<ArchetypeCard & { readonly motifs?: readonly string[] | undefined }> = [];

  let currentWorld = "";
  let currentStage = "";
  let currentStageIndex = 0;
  let inCombos = false;

  interface MutableCard {
    title: string;
    world: string;
    stage: string;
    stageIndex: number;
    leaf: string;
    chapterBandLabel: string;
    chapterBands: readonly string[];
    story: string;
    variants: readonly string[];
    coOccursWith: readonly string[];
  }
  let currentCard: MutableCard | undefined;

  const flushCard = (): void => {
    if (currentCard === undefined) return;
    const meta = searchMeta?.get(`${currentCard.world}::${currentCard.title}`)
      ?? searchMeta?.get(`*::${currentCard.title}`);
    const id = meta?.id ?? `M${String(cards.length + 1).padStart(4, "0")}`;
    const bookCount = meta?.bookCount ?? 1;
    cards.push({
      id,
      title: currentCard.title,
      world: currentCard.world,
      stage: currentCard.stage,
      stageIndex: currentCard.stageIndex,
      leaf: currentCard.leaf,
      chapterBandLabel: currentCard.chapterBandLabel,
      chapterBands: currentCard.chapterBands,
      story: currentCard.story,
      variants: currentCard.variants,
      coOccursWith: currentCard.coOccursWith,
      bookCount,
      ...(meta?.motifs !== undefined && meta.motifs.length > 0 ? { motifs: meta.motifs } : {})
    });
    currentCard = undefined;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "") continue;

    if (line.startsWith(MD_PREFIX.total)) {
      const mDate = /更新日期[：:]\s*([0-9-]+)/u.exec(line);
      if (mDate?.[1] !== undefined) updatedAt = mDate[1];
      continue;
    }

    const mWorld = /^##\s+故事背景[：:]\s*([^（(\n]+?)(?:[（(]\d+\s*个桥段[）)])?$/u.exec(line);
    if (mWorld?.[1] !== undefined) {
      flushCard();
      currentWorld = mWorld[1].trim();
      if (!worlds.includes(currentWorld)) worlds.push(currentWorld);
      stagesByWorld[currentWorld] ??= [];
      combosByWorld[currentWorld] ??= [];
      currentStage = "";
      currentStageIndex = 0;
      inCombos = false;
      continue;
    }

    if (line.startsWith(MD_PREFIX.stages)) {
      const after = line.replace(/^\*\*剧情推进节奏\*\*[：:]\s*/u, "");
      const stages = after
        .split(/\s*→\s*/u)
        .map((s) => s.replace(/^\d+\.\s*/u, "").trim())
        .filter((s) => s !== "");
      if (currentWorld !== "" && stages.length > 0) {
        stagesByWorld[currentWorld] = stages;
      }
      continue;
    }

    if (/^###\s+热书常用的连环套路$/u.test(line)) {
      flushCard();
      inCombos = true;
      continue;
    }

    const mStage = /^###\s+(.+)$/u.exec(line);
    if (mStage?.[1] !== undefined) {
      flushCard();
      inCombos = false;
      currentStage = mStage[1].trim();
      if (currentWorld === "") {
        currentWorld = MD_PREFIX.defaultWorld;
        if (!worlds.includes(currentWorld)) worlds.push(currentWorld);
        stagesByWorld[currentWorld] = [];
        combosByWorld[currentWorld] = [];
      }
      const list = stagesByWorld[currentWorld] ?? [];
      stagesByWorld[currentWorld] = list;
      let idx = list.indexOf(currentStage);
      if (idx < 0) {
        list.push(currentStage);
        idx = list.length - 1;
      }
      currentStageIndex = idx + 1;
      continue;
    }

    if (inCombos) {
      const mCombo = /^\d+\.\s+(.+)$/u.exec(line);
      if (mCombo?.[1] !== undefined && currentWorld !== "") {
        combosByWorld[currentWorld] ??= [];
        combosByWorld[currentWorld]?.push(mCombo[1].trim());
      }
      continue;
    }

    const mCard = /^####\s+(.+)$/u.exec(line);
    if (mCard?.[1] !== undefined) {
      flushCard();
      currentCard = {
        title: mCard[1].trim(),
        world: currentWorld !== "" ? currentWorld : MD_PREFIX.defaultWorld,
        stage: currentStage,
        stageIndex: currentStageIndex > 0 ? currentStageIndex : 1,
        leaf: "",
        chapterBandLabel: "",
        chapterBands: [],
        story: "",
        variants: [],
        coOccursWith: []
      };
      continue;
    }

    if (currentCard !== undefined && line.startsWith("- ")) {
      if (line.startsWith(MD_PREFIX.leaf)) {
        const rest = line.slice(MD_PREFIX.leaf.length).trim();
        const mBand = /^(.*?)（(常(?:放|在)[^）]+)）$/u.exec(rest);
        if (mBand?.[1] !== undefined && mBand[2] !== undefined) {
          currentCard.leaf = mBand[1].trim();
          currentCard.chapterBandLabel = mBand[2].trim();
          currentCard.chapterBands = parseBandsFromLabel(currentCard.chapterBandLabel);
        } else {
          currentCard.leaf = rest;
        }
      } else if (line.startsWith(MD_PREFIX.story)) {
        currentCard.story = line.slice(MD_PREFIX.story.length).trim();
      } else if (line.startsWith(MD_PREFIX.variants)) {
        currentCard.variants = splitVariantsLine(line.slice(MD_PREFIX.variants.length));
      } else if (line.startsWith(MD_PREFIX.paired)) {
        currentCard.coOccursWith = line
          .slice(MD_PREFIX.paired.length)
          .split(/\s+\/\s+/u)
          .map((s) => s.trim())
          .filter((s) => s !== "");
      }
    }
  }
  flushCard();

  return {
    track: trackMeta,
    updatedAt,
    worlds,
    stagesByWorld,
    combosByWorld,
    cards
  };
}

function tokenizeQuery(query: string | undefined): readonly string[] {
  if (query === undefined) return [];
  const cleaned = query
    .trim()
    .replace(/[，。！？、；：,.!?;:/\\|（）()【】[\]《》“”‘’"'+]+/gu, " ")
    .trim();
  if (cleaned === "") return [];
  const tokens: string[] = [];
  for (const rawTok of cleaned.split(/\s+/u)) {
    if (rawTok === "") continue;
    /* not-ui: strip trailing Chinese trope suffix "流" (e.g. 退婚流 -> 退婚) for recall */
    const stripped = rawTok.length >= 3 && rawTok.endsWith("流") ? rawTok.slice(0, -1) : rawTok;
    tokens.push(stripped);
    if (/^[\u4E00-\u9FFF]{4,8}$/u.test(stripped)) {
      for (let i = 0; i <= stripped.length - 2; i += 2) {
        tokens.push(stripped.slice(i, i + 2));
      }
    }
  }
  return [...new Set(tokens)];
}

function scoreCard(
  card: ArchetypeCard & { readonly motifs?: readonly string[] | undefined },
  tokens: readonly string[],
  rawQuery: string | undefined
): number {
  if (tokens.length === 0) return 1;
  let score = 0;
  let hits = 0;
  const phrase = (rawQuery ?? "").trim();
  if (phrase.length >= 2) {
    if (card.title.includes(phrase)) score += 18;
    else if (card.story.includes(phrase)) score += 8;
  }
  const variantsText = card.variants.join(" ");
  const coText = card.coOccursWith.join(" ");
  const motifsText = (card.motifs ?? []).join(" ");
  const metaText = `${card.stage} ${card.leaf}`;

  for (const tok of tokens) {
    let hit = false;
    if (card.title.includes(tok)) { score += 10; hit = true; }
    if (metaText.includes(tok)) { score += 6; hit = true; }
    if (variantsText.includes(tok)) { score += 5; hit = true; }
    if (card.story.includes(tok)) { score += 4; hit = true; }
    if (coText.includes(tok) || motifsText.includes(tok)) { score += 3; hit = true; }
    if (hit) hits += 1;
  }
  if (hits === 0) return 0;
  return score + hits * 4 + Math.min(6, Math.log2(card.bookCount + 1) * 1.5);
}

function filterTrackCards(
  parsed: ParsedTrackData,
  filters: {
    readonly world?: string | undefined;
    readonly stage?: string | undefined;
    readonly band?: string | undefined;
    readonly query?: string | undefined;
    readonly limit: number;
  }
): { readonly totalMatched: number; readonly cards: readonly ArchetypeCard[] } {
  const tokens = tokenizeQuery(filters.query);
  const scored: Array<{ readonly card: ArchetypeCard; readonly score: number }> = [];

  for (const card of parsed.cards) {
    if (filters.world !== undefined && filters.world !== "" && card.world !== filters.world && !card.world.includes(filters.world)) {
      continue;
    }
    if (filters.stage !== undefined && filters.stage !== "") {
      const sf = filters.stage.trim();
      if (/^\d+$/u.test(sf)) {
        if (card.stageIndex !== Number(sf)) continue;
      } else if (card.stage !== sf && !card.stage.includes(sf) && !card.leaf.includes(sf)) {
        continue;
      }
    }
    if (filters.band !== undefined && filters.band !== "" && card.chapterBands.length > 0) {
      const band = filters.band.trim();
      const matched = card.chapterBands.includes(band)
        || (band === "51-100" && card.chapterBands.includes("51-150"))
        || (band === "51-150" && card.chapterBands.includes("51-100"));
      if (!matched) continue;
    }
    const sc = scoreCard(card, tokens, filters.query);
    if (tokens.length > 0 && sc <= 0) continue;
    scored.push({ card, score: sc });
  }

  if (tokens.length > 0) {
    scored.sort((a, b) => b.score - a.score || b.card.bookCount - a.card.bookCount);
    return {
      totalMatched: scored.length,
      cards: scored.slice(0, filters.limit).map((item) => item.card)
    };
  }

  const byStage = new Map<string, Array<{ readonly card: ArchetypeCard; readonly score: number }>>();
  for (const item of scored) {
    const key = `${item.card.world}::${String(item.card.stageIndex)}`;
    const list = byStage.get(key) ?? [];
    list.push(item);
    byStage.set(key, list);
  }
  for (const bucket of byStage.values()) {
    bucket.sort((a, b) => b.card.bookCount - a.card.bookCount);
  }
  const buckets = [...byStage.values()];
  const interleaved: ArchetypeCard[] = [];
  let idx = 0;
  while (interleaved.length < scored.length) {
    let progressed = false;
    for (const bucket of buckets) {
      const entry = bucket[idx];
      if (entry !== undefined) {
        interleaved.push(entry.card);
        progressed = true;
      }
    }
    if (!progressed) break;
    idx += 1;
  }

  return {
    totalMatched: scored.length,
    cards: interleaved.slice(0, filters.limit)
  };
}

async function readDiskCache(
  cacheDir: string,
  relPath: string,
  ttlMs: number,
  allowStale: boolean
): Promise<{ readonly content: string; readonly stale: boolean } | undefined> {
  const target = join(cacheDir, relPath);
  try {
    const info = await stat(target);
    if (!info.isFile()) return undefined;
    const age = Math.max(0, Date.now() - info.mtimeMs);
    if (age > ttlMs && !allowStale) return undefined;
    const content = await readFile(target, "utf8");
    return { content, stale: age > ttlMs };
  } catch {
    return undefined;
  }
}

async function writeDiskCache(cacheDir: string, relPath: string, content: string): Promise<void> {
  try {
    const target = join(cacheDir, relPath);
    await mkdir(dirname(target), { recursive: true });
    const tmp = `${target}.${String(process.pid)}.${String(Date.now())}.tmp`;
    await writeFile(tmp, content, "utf8");
    await rename(tmp, target);
  } catch {
    // Non-fatal if cache directory is read-only.
  }
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  outerSignal?: AbortSignal
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(new Error(`Timeout: ${String(timeoutMs)}ms`)); }, timeoutMs);
  const onAbort = (): void => { controller.abort(outerSignal?.reason); };
  outerSignal?.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Accept: "text/markdown, application/json, text/plain;q=0.9, */*;q=0.1"
      },
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`HTTP ${String(response.status)}: ${url}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener("abort", onAbort);
  }
}

async function loadSearchIndex(
  baseUrl: string,
  cacheDir: string,
  ttlMs: number,
  timeoutMs: number,
  refresh: boolean,
  fetchImpl: typeof fetch,
  signal?: AbortSignal
): Promise<{ readonly data?: SearchIndexPayload | undefined; readonly source: "network" | "cache" | "cache-offline" | "offline-degraded" }> {
  const relPath = "search-index.json";
  if (!refresh) {
    const cached = await readDiskCache(cacheDir, relPath, ttlMs, false);
    if (cached !== undefined) {
      try {
        return { data: JSON.parse(cached.content) as SearchIndexPayload, source: "cache" };
      } catch {
        // Refetch corrupt cache below.
      }
    }
  }
  try {
    const text = await fetchWithTimeout(`${baseUrl}/org/archetypes/search-index.json`, timeoutMs, fetchImpl, signal);
    const parsed = JSON.parse(text) as SearchIndexPayload;
    await writeDiskCache(cacheDir, relPath, text);
    return { data: parsed, source: "network" };
  } catch {
    const stale = await readDiskCache(cacheDir, relPath, ttlMs, true);
    if (stale !== undefined) {
      try {
        return { data: JSON.parse(stale.content) as SearchIndexPayload, source: "cache-offline" };
      } catch {
        // Fall through to offline-degraded.
      }
    }
    return { source: "offline-degraded" };
  }
}

async function loadTrackData(
  trackMeta: ArchetypeTrackMeta,
  searchIndex: SearchIndexPayload | undefined,
  baseUrl: string,
  cacheDir: string,
  ttlMs: number,
  timeoutMs: number,
  refresh: boolean,
  fetchImpl: typeof fetch,
  signal?: AbortSignal
): Promise<{ readonly parsed?: ParsedTrackData | undefined; readonly source: "network" | "cache" | "cache-offline" | "offline-degraded" }> {
  const relPath = join("tracks", trackMeta.mode, `${trackMeta.slug}.md`);
  const lookup = buildSearchMetaForTrack(searchIndex, trackMeta);

  if (!refresh) {
    const cached = await readDiskCache(cacheDir, relPath, ttlMs, false);
    if (cached !== undefined) {
      return { parsed: parseTrackMarkdown(cached.content, trackMeta, lookup), source: "cache" };
    }
  }

  try {
    const text = await fetchWithTimeout(`${baseUrl}/zh/research/${trackMeta.mode}/${trackMeta.slug}.md`, timeoutMs, fetchImpl, signal);
    await writeDiskCache(cacheDir, relPath, text);
    return { parsed: parseTrackMarkdown(text, trackMeta, lookup), source: "network" };
  } catch {
    const stale = await readDiskCache(cacheDir, relPath, ttlMs, true);
    if (stale !== undefined) {
      return { parsed: parseTrackMarkdown(stale.content, trackMeta, lookup), source: "cache-offline" };
    }
    return { source: "offline-degraded" };
  }
}

export async function queryArchetypeAtlas(
  input: ArchetypeQueryInput,
  options: ArchetypeAtlasOptions = {},
  signal?: AbortSignal
): Promise<ArchetypeQueryPayload> {
  const baseUrl = (options.baseUrl ?? process.env.ZENSTORY_ARCHETYPES_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/u, "");
  const cacheDir = options.cacheDir ?? defaultArchetypeCacheDir();
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const refresh = input.refresh === true;
  const rawLimit = input.limit ?? DEFAULT_LIMIT;
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number.isFinite(rawLimit) ? rawLimit : DEFAULT_LIMIT)));

  const indexResult = await loadSearchIndex(baseUrl, cacheDir, ttlMs, timeoutMs, refresh, fetchImpl, signal);
  const catalog = buildArchetypeCatalog(indexResult.data);

  const effectiveMode = input.mode === "long" || input.mode === "short"
    ? input.mode
    : input.detectedMode;
  const effectiveGenre = input.genre !== undefined && input.genre.trim() !== ""
    ? input.genre
    : input.detectedGenre;

  let resolvedTrack = resolveArchetypeTrack(catalog, {
    track: input.track,
    genre: effectiveGenre,
    mode: effectiveMode
  });

  if (resolvedTrack === undefined) {
    resolvedTrack = catalog.find((t) => t.mode === (effectiveMode ?? "long")) ?? catalog[0];
  }

  if (resolvedTrack === undefined) {
    return {
      ok: true,
      offline: indexResult.source === "offline-degraded" || indexResult.source === "cache-offline",
      degraded: true,
      source: "catalog-only",
      catalog,
      detectedGenre: input.detectedGenre,
      detectedMode: input.detectedMode,
      worlds: [],
      stagesByWorld: {},
      combosByWorld: {},
      totalMatched: 0,
      cards: []
    };
  }

  const trackResult = await loadTrackData(
    resolvedTrack,
    indexResult.data,
    baseUrl,
    cacheDir,
    ttlMs,
    timeoutMs,
    refresh,
    fetchImpl,
    signal
  );

  if (trackResult.parsed === undefined) {
    return {
      ok: true,
      offline: true,
      degraded: true,
      source: "offline-degraded",
      catalog,
      detectedGenre: input.detectedGenre,
      detectedMode: input.detectedMode,
      track: resolvedTrack,
      worlds: [],
      stagesByWorld: {},
      combosByWorld: {},
      totalMatched: 0,
      cards: [],
      message: OFFLINE_UNCACHED_MESSAGE
    };
  }

  const filtered = filterTrackCards(trackResult.parsed, {
    world: input.world,
    stage: input.stage,
    band: input.band,
    query: input.query,
    limit
  });

  return {
    ok: true,
    offline: trackResult.source === "cache-offline",
    degraded: false,
    source: trackResult.source,
    catalog,
    detectedGenre: input.detectedGenre,
    detectedMode: input.detectedMode,
    track: trackResult.parsed.track,
    updatedAt: trackResult.parsed.updatedAt,
    worlds: trackResult.parsed.worlds,
    stagesByWorld: trackResult.parsed.stagesByWorld,
    combosByWorld: trackResult.parsed.combosByWorld,
    totalMatched: filtered.totalMatched,
    cards: filtered.cards
  };
}
