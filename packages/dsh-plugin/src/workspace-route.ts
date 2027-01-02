import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath as nodeRealpath, stat as nodeStat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, isAbsolute, relative } from "node:path";
import { Readable } from "node:stream";
import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import { FsError, type FileSystem, type FsDirEntry, type FsInfo, type FsTarget, type FsVersion } from "@deepseek-ai/dsh-fs";
import type { ConnectionFetchRoute } from "@deepseek-ai/dsh-client-connection";
import type {} from "@deepseek-ai/dsh-host-webserver";
import type { SandboxPolicyService } from "@deepseek-ai/dsh-sandbox-policy";
import { SessionId } from "@deepseek-ai/dsh-session";
import type {} from "@deepseek-ai/dsh-typert-registry";
import {
  CREATIVE_DIRECTORIES,
  creativeRootDirectory,
  DRAMA_DIRECTORIES,
  DRAMA_PROJECT_FILE,
  dramaPath,
  editableCreativePath,
  GAME_DIRECTORY,
  isCreativeRootPath,
  isDeliveryDocument,
  isDramaProjectFolder,
  isPublishRootFile,
  MAX_BOOK_PREFIX_DEPTH,
  pathExtension,
  ROOT_FILES,
  safeRelativePath,
  SHORT_STORY_FILES,
  SKIPPED_SCAN_DIRECTORIES,
  STORY_DIRECTORIES,
  storyBook,
  unprovenDramaProject,
  VIDEO_DIRECTORY
} from "./creative-paths.js";
import { DRAMA_ADAPTER_CREDENTIALS, dramaAdapterConfigPath, dramaAdapterStatuses, ensureDramaAdapterConfig, type DramaAdapterStatus } from "./drama-adapters.js";
import { createIfAbsent, replaceIfVersion, type VersionedTextWriter } from "./dsh-compat.js";
import { countLooseChapters, countWords, createPathOrder, isChapterPath, storyTitle } from "./manuscript.js";
import { isChildSessionHeader } from "./session-origin.js";
import type { HostText } from "./host-text.js";
import { DRAMA_PYTHON, hostCommandLookup, hostCommandProbe, hostPython, mediaPython, VIDEO_PYTHON, type CommandLookup, type CommandProbe, type PythonProbe } from "./host-python.js";
import {
  MEDIA_SETTING_NAMES, MediaSettingError, projectAdapterConfig, readMediaSettings, removeMediaSetting, saveMediaSetting,
  VIDEO_RECAP_SETTINGS, type MediaSettingState
} from "./media-credentials.js";
import { defaultDramaSkillRoot } from "./skill-provider.js";
import type { SkillShadowReport } from "./skill-shadowing.js";
import { compareVideoNames, videoRecordName } from "./video-files.js";
import { skipVideoDirectory, summarizeVideoProject, videoProjectRoot, visibleVideoPath, type VideoProjectSummary, type VideoRecord } from "./video-project.js";
import { detectWorkspaceStoryGenre, queryArchetypeAtlas } from "./archetype-atlas.js";
import { sessionWorkingDirectory } from "./working-directory.js";
import {
  isBoundPreviewAssetRequest,
  isLoopbackAliasRequest,
  normalizePreviewAuthority
} from "./workspace-request-trust.js";

const MEDIA_TYPES: ReadonlyMap<string, string> = new Map([
  [".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".webp", "image/webp"], [".gif", "image/gif"],
  [".mp4", "video/mp4"], [".webm", "video/webm"], [".mov", "video/quicktime"], [".mkv", "video/x-matroska"],
  [".mp3", "audio/mpeg"], [".wav", "audio/wav"], [".m4a", "audio/mp4"], [".aac", "audio/aac"], [".flac", "audio/flac"]
]);
/** Listed only: the workbench opens them in DSH's viewer, so the media route does not serve them. */
const DELIVERY_DOCUMENT_TYPES: ReadonlyMap<string, string> = new Map([
  [".pdf", "application/pdf"], [".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]
]);
const MEDIA_MAX_BYTES = 256 * 1_024 * 1_024;
const MAX_WALK_DEPTH = 20;
const PREVIEW_FILE_LIMIT = 32 * 1024 * 1024;
const PREVIEW_TOKEN_TTL_SECONDS = 24 * 3_600;
const PREVIEW_TOKEN_BUCKET_SECONDS = 12 * 3_600;

interface MediaPreflight {
  readonly writable: boolean;
  readonly readOnly?: readonly string[];
  readonly settings: Readonly<Record<string, MediaSettingState>>;
}

export interface WorkspaceRouteOptions {
  /** Read once per request, so a changed setting applies to the next one and never splits a request. */
  readonly maxBytes: () => number;
  readonly fileLimit: () => number;
  /** The `dramaAdapterConfig` setting. */
  readonly dramaAdapterConfig?: () => string | undefined;
  /** Optional override for signed game-preview tokens (defaults to a per-mount random 32-byte key). */
  readonly previewTokenSecret?: Uint8Array;
  /** Plugin-published Skills a nearer DSH skill layer shadows for the Session's Agent (`skill-shadowing.ts`). */
  readonly skillShadows?: (agent: Agent, cwd: string, signal?: AbortSignal) => Promise<SkillShadowReport>;
  /** Optional Story Archetype Atlas endpoint and cache overrides for hermetic tests. */
  readonly archetypesBaseUrl?: string | undefined;
  readonly archetypesCacheDir?: string | undefined;
  readonly archetypesFetch?: typeof fetch | undefined;
}

/** Host-process capability probe for Video Recap 0.8.0 (local-first; zero MiMo dependencies). */
export interface VideoPreflightStatus extends MediaPreflight {
  readonly python: PythonProbe;
  readonly ffmpeg: { readonly ok: boolean; readonly subtitles: boolean };
  readonly ffprobe: { readonly ok: boolean };
  readonly tts: {
    readonly local: { readonly ok: boolean; readonly engine?: "say" | "espeak-ng" | "espeak" | undefined };
    readonly fish: boolean;
    /** Matches upstream `tts.py --engine auto`: true when both `OPENAI_API_KEY` and `TTS_API_URL` are set. */
    readonly openai: boolean;
    /** True when `OPENAI_API_KEY` is set (usable via explicit `--engine openai`). */
    readonly openaiApiKey?: boolean | undefined;
    /** Matches upstream `tts.py`: true when `INDEX_TTS_ENDPOINT` is a valid `http(s)` URL without `@`. */
    readonly indexTts: boolean;
    /** True when `INDEX_TTS_VOICE` is also configured in host env (optional when passed via `--voice`). */
    readonly indexTtsVoice?: boolean | undefined;
  };
  readonly asr: {
    readonly localWhisper: { readonly ok: boolean; readonly cli?: "whisper" | "faster-whisper" | "mlx_whisper" | "whisper-cli" | undefined };
    readonly remote: boolean;
  };
  /** Credentials set on the Host that DSH scrubs from the Agent's shell; only `oh_story_media_run` forwards them. */
  readonly hostOnlyKeys: readonly string[];
}

/**
 * Host-process view of short-drama production: which bundled media adapters
 * have their environment set, and where the adapter config the Agent passes to
 * `production_tool.py run` lives. Values never leave the process.
 */
export interface DramaPreflightSummary extends MediaPreflight {
  readonly python: PythonProbe;
  readonly adapterConfig: { readonly path: string; readonly generated: boolean; readonly ok: boolean };
  readonly adapters: readonly DramaAdapterStatus[];
}

export interface WorkspaceFile {
  readonly path: string;
  readonly bytes: number;
  readonly version: string;
  readonly kind: "text" | "media";
  readonly mimeType?: string | undefined;
}

export interface GameProjectSummary {
  readonly id: string;
  readonly root: string;
  readonly title: string;
  readonly previewReady: boolean;
  /** `index.html` is there, but not every stylesheet and script it loads. */
  readonly previewUnfinished: boolean;
  readonly previewUrl?: string | undefined;
  readonly previewVersion: string;
}

export interface WorkspacePayload {
  readonly cwd: string;
  readonly files: readonly WorkspaceFile[];
  readonly truncated: boolean;
  readonly fileLimit: number;
  readonly games: readonly GameProjectSummary[];
  readonly videos: readonly VideoProjectSummary[];
  /** Videos directly in the workspace folder, which a creator may have put there to be recapped. */
  readonly footage: readonly string[];
  readonly metadataErrors: readonly HostText[];
  /** Files named like chapters that lie in the workspace root, where no workbench lists them. They never make the workspace creative. */
  readonly looseChapters: number;
  /** What the short story in the workspace root calls itself. */
  readonly shortStoryTitle?: string | undefined;
}

/** The length of one book's saved chapters, by the rule of `countWords`. */
export interface BookWords {
  readonly chapters: number;
  readonly words: number;
  /** Chapters left out because they could not be read. */
  readonly unread: number;
}

export interface PreviewTokenPayload {
  readonly sessionId: string;
  readonly root: string;
  /**
   * Normalized `Host` (`host[:port]`) of the authenticated workbench request that minted the token.
   * DSH's own Connection admitted that request, so a preview request addressed to this authority
   * (or its loopback alias) inherits DSH's Host decision instead of re-deciding it.
   */
  readonly host: string;
  /** Path under which the browser reaches DSH, `/` unless a proxy serves it below a prefix. */
  readonly base: string;
  /** Expiry unix timestamp in seconds. */
  readonly exp: number;
}

/** Shape posted by the injected game preview HTML bridge via `window.parent.postMessage`. */
export interface GamePreviewErrorMessage {
  readonly type: "oh-story:game-preview-error";
  readonly message: string;
  readonly filename?: string | undefined;
  readonly lineno?: number | undefined;
  readonly colno?: number | undefined;
}

interface WorkspaceRealm {
  readonly sessionId: string;
  readonly agent: Agent;
  readonly fs: FileSystem;
  readonly sandboxPolicy: SandboxPolicyService;
  readonly cwd: string;
  readonly root: FsTarget;
}

interface ReadFileResult {
  readonly content: string;
  readonly bytes: number;
  readonly version: FsVersion;
}

/**
 * A refusal the workbench can act on. Every JSON error body is `{ code: "oh-story/<reason>", message }`:
 * `code` is stable for programs, `message` is what the workbench shows. The thrown error's own message is
 * the Chinese text, for logs.
 */
export class WorkspaceHttpError extends Error {
  readonly code: string;
  constructor(readonly status: number, reason: string, readonly text: HostText) {
    super(text.zh);
    this.code = `oh-story/${reason}`;
  }
}

// Refusals that several places give.
const INVALID_TOKEN: HostText = { en: "The game preview token is not valid.", zh: "游戏预览令牌无效。" };
const MALFORMED_TOKEN: HostText = { en: "The format of the game preview token is not valid.", zh: "游戏预览令牌格式无效。" };
const REQUEST_TOO_LARGE: HostText = { en: "The request is too large.", zh: "请求内容过大。" };
const OUTSIDE_WORKBENCH: HostText = { en: "The file path is not part of the workbench.", zh: "文件路径不在创作工作台中。" };
const NO_SESSION: HostText = { en: "The DSH session does not exist.", zh: "DSH 会话不存在。" };
const NO_SESSION_ID: HostText = { en: "The DSH sessionId is missing.", zh: "缺少 DSH sessionId。" };
const NO_FILE: HostText = { en: "The file does not exist.", zh: "文件不存在。" };
const FILE_TOO_LARGE: HostText = { en: "The file is larger than the workbench can open.", zh: "文件超过工作台大小限制。" };
const INVALID_PREVIEW_ADDRESS: HostText = { en: "The game preview address is not valid.", zh: "游戏预览地址无效。" };
const NO_FILE_PATH: HostText = { en: "The file path is missing.", zh: "缺少文件路径。" };
const NO_ROUTE: HostText = { en: "This Oh Story route does not exist.", zh: "Oh Story 路由不存在。" };

/** The JSON body of every error response of the plugin's routes. */
export interface WorkspaceErrorBody {
  readonly code: string;
  readonly message: HostText;
}

function errorBody(error: WorkspaceHttpError | undefined): WorkspaceErrorBody {
  return error === undefined
    ? { code: "oh-story/internal", message: { en: "The Oh Story workspace operation failed.", zh: "Oh Story 工作区操作失败。" } }
    : { code: error.code, message: error.text };
}

export function createPreviewTokenSecret(): Buffer {
  return randomBytes(32);
}

/**
 * The path prefix the workbench reports for this browser. It reaches a Content-Security-Policy, so
 * only plain path characters pass; anything else means no prefix.
 */
function previewBase(value: unknown): string {
  return typeof value === "string" && value.length <= 512 && /^\/(?:[A-Za-z0-9._~%-]+\/)*$/u.test(value) ? value : "/";
}

/**
 * Mint an HMAC-SHA256 signed capability token bound to `{ sessionId, root, host, base, exp }`. A token is
 * always bound to the minting Host; without a usable Host there is no preview URL.
 * By default `exp` is quantized to 12-hour buckets (yielding 12–24 hour validity) so periodic
 * workspace polls keep a stable `previewUrl` and active game iframes never rotate or 401 mid-play.
 */
export function mintPreviewToken(
  secret: Uint8Array,
  input: {
    readonly sessionId: string;
    readonly root: string;
    readonly host: string;
    readonly base?: string | undefined;
    readonly exp?: number | undefined;
  },
  nowMs = Date.now()
): string {
  const boundHost = normalizePreviewAuthority(input.host);
  if (input.sessionId === "" || !gameRoot(input.root) || boundHost === undefined) {
    throw new WorkspaceHttpError(400, "preview-target-invalid", { en: "The game preview ID is not valid.", zh: "游戏预览标识无效。" });
  }
  const nowSec = Math.floor(nowMs / 1_000);
  const exp = input.exp ?? (Math.floor(nowSec / PREVIEW_TOKEN_BUCKET_SECONDS) + 2) * PREVIEW_TOKEN_BUCKET_SECONDS;
  const claims: Record<string, unknown> = { s: input.sessionId, r: input.root, h: boundHost, b: previewBase(input.base), exp };
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest().toString("base64url");
  return `${payload}.${signature}`;
}

/** Verify a signed preview capability token with constant-time HMAC comparison and expiry check. */
export function verifyPreviewToken(tokenValue: string, secret: Uint8Array, nowMs = Date.now()): PreviewTokenPayload {
  const parts = tokenValue.split(".");
  if (parts.length !== 2) throw new WorkspaceHttpError(403, "preview-token-invalid", INVALID_TOKEN);
  const [payloadB64, sigB64] = parts;
  if (
    payloadB64 === undefined || sigB64 === undefined
    || !/^[A-Za-z0-9_-]+$/u.test(payloadB64)
    || !/^[A-Za-z0-9_-]+$/u.test(sigB64)
  ) {
    throw new WorkspaceHttpError(403, "preview-token-invalid", INVALID_TOKEN);
  }
  const expected = createHmac("sha256", secret).update(payloadB64).digest();
  const actual = Buffer.from(sigB64, "base64url");
  if (actual.byteLength !== expected.byteLength || !timingSafeEqual(actual, expected)) {
    throw new WorkspaceHttpError(403, "preview-token-invalid", { en: "The signature of the game preview token is not valid.", zh: "游戏预览令牌签名无效。" });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as unknown;
  } catch {
    throw new WorkspaceHttpError(403, "preview-token-invalid", MALFORMED_TOKEN);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new WorkspaceHttpError(403, "preview-token-invalid", MALFORMED_TOKEN);
  }
  const record = parsed as Record<string, unknown>;
  const sessionId = record.s;
  const root = record.r;
  const host = record.h;
  const exp = record.exp;
  if (
    typeof sessionId !== "string" || sessionId === ""
    || typeof root !== "string" || !gameRoot(root)
    // A token without a bound Host (minted before 0.1.33) is refused: it would need a trust
    // decision of the plugin's own instead of DSH's.
    || typeof host !== "string" || normalizePreviewAuthority(host) === undefined
    || typeof exp !== "number" || !Number.isSafeInteger(exp)
  ) {
    throw new WorkspaceHttpError(403, "preview-token-invalid", { en: "The content of the game preview token is not valid.", zh: "游戏预览令牌内容无效。" });
  }
  if (exp * 1_000 <= nowMs) {
    throw new WorkspaceHttpError(401, "preview-token-expired", { en: "The game preview token has expired. Refresh the workspace.", zh: "游戏预览令牌已过期，请刷新工作区。" });
  }
  if (exp - Math.floor(nowMs / 1_000) > PREVIEW_TOKEN_TTL_SECONDS * 2) {
    throw new WorkspaceHttpError(403, "preview-token-invalid", { en: "The expiry of the game preview token is not valid.", zh: "游戏预览令牌有效期异常。" });
  }
  return { sessionId, root, host, base: previewBase(record.b), exp };
}

// Each mount owns its cache. Dropping a pending promise also prevents an older probe from
// repopulating the cache after a credential change.
function cachedPreflight<T>(probe: () => Promise<T>) {
  let entry: { expires: number; result: Promise<T> } | undefined;
  return {
    read() {
      if (entry !== undefined && entry.expires > Date.now()) return entry.result;
      const result = probe();
      entry = { expires: Date.now() + 30_000, result };
      void result.catch(() => { if (entry?.result === result) entry = undefined; });
      return result;
    },
    reset() { entry = undefined; }
  };
}

async function dramaPreflight(context: Context, configured: string | undefined): Promise<DramaPreflightSummary> {
  const python = await mediaPython(DRAMA_PYTHON, hostCommandProbe(context.get("subprocess")));
  const adapterConfig = configured === undefined && await projectAdapterConfig(context, process.env)
    ? { path: "OH_STORY_DRAMA_ADAPTER_CONFIG", generated: false, ok: false }
    : python.command === undefined ? { ...dramaAdapterConfigPath(defaultDramaSkillRoot(), { configured }), ok: false }
      : await ensureDramaAdapterConfig(defaultDramaSkillRoot(), { python: python.command, configured });
  const { writable, states, readOnly } = await readMediaSettings(context, DRAMA_ADAPTER_CREDENTIALS);
  return { python: python.probe, adapterConfig, adapters: dramaAdapterStatuses(states), writable, ...(readOnly ? { readOnly } : {}), settings: states };
}

async function isRegularFile(path: string): Promise<boolean> {
  return nodeStat(path).then((info) => info.isFile(), () => false);
}

/**
 * Pure, testable Video Recap 0.8.0 host capability probe.
 * Probes local必需 tools (Python 3.10+, ffmpeg+libass, ffprobe) plus optional
 * offline/cloud TTS and local Whisper / remote ASR backends.
 */
export async function probeVideoPreflight(options: {
  readonly context?: Context;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly probeCommand?: CommandProbe;
  readonly hasCommand?: CommandLookup;
  readonly isFile?: (path: string) => Promise<boolean>;
} = {}): Promise<VideoPreflightStatus> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const probeCommand = options.probeCommand ?? hostCommandProbe(undefined);
  const checkFile = options.isFile ?? isRegularFile;
  const has = options.hasCommand ?? hostCommandLookup(undefined);
  const whisperModelPath = (env.WHISPER_MODEL_PATH ?? "").trim();

  const [
    pythonResult,
    ffmpegOutput,
    ffmpegFilters,
    ffprobeOutput,
    hasSay,
    hasEspeakNg,
    hasEspeak,
    hasWhisper,
    hasFasterWhisper,
    hasMlxWhisper,
    hasWhisperCli,
    whisperModelExists
  ] = await Promise.all([
    options.context ? mediaPython(VIDEO_PYTHON, probeCommand) : hostPython(VIDEO_PYTHON, probeCommand, platform),
    probeCommand("ffmpeg", ["-version"]),
    probeCommand("ffmpeg", ["-hide_banner", "-filters"]),
    probeCommand("ffprobe", ["-version"]),
    platform === "darwin" ? has("say") : Promise.resolve(false),
    has("espeak-ng"),
    has("espeak"),
    has("whisper"),
    has("faster-whisper"),
    has("mlx_whisper"),
    has("whisper-cli"),
    whisperModelPath !== "" ? checkFile(whisperModelPath) : Promise.resolve(false)
  ]);

  const localTtsEngine: "say" | "espeak-ng" | "espeak" | undefined = hasSay ? "say"
    : hasEspeakNg ? "espeak-ng"
      : hasEspeak ? "espeak"
        : undefined;
  const whisperCliReady = hasWhisperCli && whisperModelExists;
  const localWhisperCli: "whisper" | "faster-whisper" | "mlx_whisper" | "whisper-cli" | undefined = hasWhisper ? "whisper"
    : hasFasterWhisper ? "faster-whisper"
      : hasMlxWhisper ? "mlx_whisper"
        : whisperCliReady ? "whisper-cli"
          : undefined;
  const { writable, states, readOnly } = await readMediaSettings(options.context, VIDEO_RECAP_SETTINGS, env);
  const configured = (name: string) => states[name]?.configured === true;
  const openaiApiKey = configured("OPENAI_API_KEY");
  const openaiAuto = openaiApiKey && configured("TTS_API_URL");

  return {
    python: pythonResult.probe,
    ffmpeg: { ok: ffmpegOutput !== undefined, subtitles: /\bsubtitles\b/u.test(ffmpegFilters ?? "") },
    ffprobe: { ok: ffprobeOutput !== undefined },
    tts: {
      local: { ok: localTtsEngine !== undefined, engine: localTtsEngine },
      fish: (configured("FISH_API_KEY") || configured("FISH_AUDIO_API_KEY")) && (states.FISH_TTS_URL?.source === undefined || configured("FISH_TTS_URL")),
      openai: openaiAuto,
      openaiApiKey,
      indexTts: configured("INDEX_TTS_ENDPOINT"),
      indexTtsVoice: configured("INDEX_TTS_VOICE")
    },
    asr: {
      localWhisper: { ok: localWhisperCli !== undefined, cli: localWhisperCli },
      remote: configured("ASR_API_URL") && configured("ASR_API_KEY")
    },
    writable,
    ...(readOnly ? { readOnly } : {}),
    settings: states,
    hostOnlyKeys: VIDEO_RECAP_SETTINGS.filter((name) => configured(name) && states[name]?.secret)
  };
}

function createMediaPreflights(context: Context, dramaAdapterConfig?: () => string | undefined) {
  const drama = cachedPreflight(() => dramaPreflight(context, dramaAdapterConfig?.()));
  const video = cachedPreflight(() => {
    const subprocess = context.get("subprocess");
    return probeVideoPreflight({ context, probeCommand: hostCommandProbe(subprocess), hasCommand: hostCommandLookup(subprocess) });
  });
  const reset = () => { drama.reset(); video.reset(); };
  context.on("credentials/reference-updated", (ref) => { if (MEDIA_SETTING_NAMES.includes(ref)) reset(); });
  return { drama, video, reset };
}

async function updateMediaSetting(context: Context, request: Request, reset: () => void): Promise<Response> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    throw new WorkspaceHttpError(415, "bad-request", { en: "Send media settings as JSON.", zh: "请使用 JSON 提交媒体配置。" });
  }
  const { action, name, value } = await fetchJsonBody(request, 4096 * 6 + 1024);
  if (typeof name !== "string" || (action !== "save" && action !== "remove")) {
    throw new WorkspaceHttpError(400, "bad-request", { en: "Name a media setting and whether to save or remove it.", zh: "请指定媒体配置项和保存或移除操作。" });
  }
  try {
    if (action === "save") await saveMediaSetting(context, name, value);
    else await removeMediaSetting(context, name);
    reset();
    const { writable, states } = await readMediaSettings(context, [name]);
    return jsonResponse(200, { writable, settings: states });
  } catch (error) {
    // Provider errors may contain values. Never pass them to the generic route logger.
    if (error instanceof MediaSettingError) throw error;
    throw new WorkspaceHttpError(500, "media-setting-failed", { en: "Could not update DSH's media settings. Check the credential store.", zh: "无法更新 DSH 媒体配置，请检查凭据存储。" });
  }
}

function send(response: ServerResponse, status: number, value: unknown): void {
  const body = `${JSON.stringify(value)}\n`;
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(body);
}

export interface ByteRange { readonly start: number; readonly end: number }

/**
 * RFC 9110 14.2: a Range this server cannot parse or does not support is ignored (`undefined`, full
 * 200 response); only a well-formed but unsatisfiable range earns a 416 (`null`).
 */
export function parseByteRange(value: string | undefined, size: number): ByteRange | undefined | null {
  const match = value === undefined ? null : /^bytes=(\d*)-(\d*)$/u.exec(value.trim());
  if (match === null) return undefined;
  const left = match[1] ?? "";
  const right = match[2] ?? "";
  if (left === "") {
    const suffix = Number(right);
    if (right === "" || !Number.isSafeInteger(suffix)) return undefined;
    return suffix === 0 || size <= 0 ? null : { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(left);
  const requestedEnd = right === "" ? Number.MAX_SAFE_INTEGER : Number(right);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || requestedEnd < start) return undefined;
  return start >= size ? null : { start, end: Math.min(requestedEnd, size - 1) };
}

function mediaHeaders(
  mimeType: string,
  size: number,
  range: ByteRange | undefined,
  extraHeaders: Readonly<Record<string, string | number>> = {}
): Record<string, string | number> {
  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  return {
    "content-type": mimeType,
    "content-length": Math.max(0, end - start + 1),
    "cache-control": "private, max-age=60",
    "accept-ranges": "bytes",
    ...(range === undefined ? {} : { "content-range": `bytes ${String(start)}-${String(end)}/${String(size)}` }),
    "x-content-type-options": "nosniff",
    ...extraHeaders
  };
}

function stringifyHeaders(headers: Readonly<Record<string, string | number>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) out[key] = String(value);
  return out;
}

function jsonResponse(status: number, value: unknown): Response {
  const body = `${JSON.stringify(value)}\n`;
  return new Response(body, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-length": String(Buffer.byteLength(body)),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

function mediaBytesResponse(
  method: string,
  rangeHeader: string | undefined,
  bytes: Uint8Array,
  mimeType: string,
  extraHeaders: Readonly<Record<string, string | number>> = {}
): Response {
  const range = parseByteRange(rangeHeader, bytes.byteLength);
  if (range === null) {
    return new Response(null, {
      status: 416,
      headers: stringifyHeaders({ "content-range": `bytes */${String(bytes.byteLength)}`, "cache-control": "no-store", ...extraHeaders })
    });
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? bytes.byteLength - 1;
  const body = bytes.subarray(start, end + 1);
  return new Response(method === "HEAD" ? null : new Uint8Array(body), {
    status: range === undefined ? 200 : 206,
    headers: stringifyHeaders(mediaHeaders(mimeType, bytes.byteLength, range, extraHeaders))
  });
}

/**
 * Resolve the target to a path this web host may open directly, or `undefined` when it may not.
 * `processPath` is canonical in the backend's execution world, which is not necessarily this
 * process's: a remote project can be mirrored here at the same path. Only the filesystem knows
 * whether the two are one file, so it must map the host path back to this target. Containment is
 * checked again on the host's real paths.
 */
async function hostWorkspaceFile(realm: WorkspaceRealm, target: FsTarget, expectedSize: number): Promise<string | undefined> {
  const [root, path] = await Promise.all([
    nodeRealpath(realm.fs.processPath(realm.root)),
    nodeRealpath(realm.fs.processPath(target))
  ]);
  const inside = relative(root, path);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) return undefined;
  const shared = realm.fs.processPathFromHostPath(path);
  if (shared === undefined || realm.fs.processPath(await realm.fs.resolve(shared)) !== path) return undefined;
  const local = await nodeStat(path);
  return local.isFile() && local.size === expectedSize ? path : undefined;
}

async function workspaceMediaResponse(
  method: string,
  rangeHeader: string | undefined,
  realm: WorkspaceRealm,
  target: FsTarget,
  info: FsInfo,
  mimeType: string,
  signal: AbortSignal,
  extraHeaders: Readonly<Record<string, string | number>> = {},
  maxBytes = MEDIA_MAX_BYTES
): Promise<Response> {
  const expectedSize = info.size;
  if (expectedSize !== undefined) {
    const range = parseByteRange(rangeHeader, expectedSize);
    if (range === null) {
      return new Response(null, {
        status: 416,
        headers: stringifyHeaders({ "content-range": `bytes */${String(expectedSize)}`, "cache-control": "no-store", ...extraHeaders })
      });
    }
    // A remote filesystem may expose a process path this web host cannot read; stream locally when
    // host-visible, otherwise fall back to DSH's bounded byte-range / binary API.
    const processPath = await hostWorkspaceFile(realm, target, expectedSize).catch(() => undefined);
    if (processPath !== undefined) {
      const headers = stringifyHeaders(mediaHeaders(mimeType, expectedSize, range, extraHeaders));
      if (method === "HEAD") {
        return new Response(null, { status: range === undefined ? 200 : 206, headers });
      }
      const stream = createReadStream(processPath, range === undefined ? undefined : { start: range.start, end: range.end });
      const onAbort = (): void => { stream.destroy(); };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
      stream.once("close", () => { signal.removeEventListener("abort", onAbort); });
      return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
        status: range === undefined ? 200 : 206,
        headers
      });
    }
    if (method === "HEAD") {
      return new Response(null, {
        status: range === undefined ? 200 : 206,
        headers: stringifyHeaders(mediaHeaders(mimeType, expectedSize, range, extraHeaders))
      });
    }
    if (range !== undefined && typeof realm.fs.readByteRange === "function") {
      const length = range.end - range.start + 1;
      if (length > maxBytes) throw new WorkspaceHttpError(413, "too-large", { en: "This part of the remote media file is larger than the workbench can preview.", zh: "远程媒体分段超过工作台预览大小限制。" });
      const rawChunk = await realm.fs.readByteRange(target, { offset: range.start, length }, signal);
      const chunk = rawChunk.byteLength > length ? rawChunk.subarray(0, length) : rawChunk;
      if (chunk.byteLength === 0) {
        return new Response(null, {
          status: 416,
          headers: stringifyHeaders({ "content-range": "bytes */*", "cache-control": "no-store", ...extraHeaders })
        });
      }
      const actualRange: ByteRange = { start: range.start, end: range.start + chunk.byteLength - 1 };
      const totalSize = chunk.byteLength < length ? actualRange.end + 1 : expectedSize;
      return new Response(new Uint8Array(chunk), {
        status: 206,
        headers: stringifyHeaders(mediaHeaders(mimeType, totalSize, actualRange, extraHeaders))
      });
    }
    if (expectedSize > maxBytes) throw new WorkspaceHttpError(413, "too-large", { en: "The remote media file is larger than the workbench can preview.", zh: "远程媒体超过工作台回退预览大小限制。" });
  }
  return mediaBytesResponse(method, rangeHeader, await realm.fs.readBytes(target, signal, maxBytes), mimeType, extraHeaders);
}

async function fetchJsonBody(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) {
    throw new WorkspaceHttpError(413, "request-too-large", REQUEST_TOO_LARGE);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  if (request.body !== null) {
    const reader = request.body.getReader();
    try {
      for (let item = await reader.read(); !item.done; item = await reader.read()) {
        const value = Buffer.from(item.value);
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new WorkspaceHttpError(413, "request-too-large", REQUEST_TOO_LARGE);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new WorkspaceHttpError(400, "bad-request", { en: "The request must be a JSON object.", zh: "请求必须是 JSON 对象。" });
  }
}

async function writeFetchResponseToNode(
  request: IncomingMessage,
  response: ServerResponse,
  fetchResponse: Response,
  signal: AbortSignal
): Promise<void> {
  const headers: Record<string, string> = {};
  fetchResponse.headers.forEach((value, key) => { headers[key] = value; });
  response.writeHead(fetchResponse.status, headers);
  if (request.method === "HEAD" || fetchResponse.body === null) {
    await fetchResponse.body?.cancel().catch(() => undefined);
    response.end();
    return;
  }
  const reader = fetchResponse.body.getReader();
  const cancel = (): void => { void reader.cancel().catch(() => undefined); };
  if (signal.aborted) cancel();
  else signal.addEventListener("abort", cancel, { once: true });
  let cancelled = false;
  try {
    for (let item = await reader.read(); !item.done; item = await reader.read()) {
      if (signal.aborted || response.destroyed) {
        cancelled = true;
        break;
      }
      if (!response.write(Buffer.from(item.value)) && !response.destroyed && !signal.aborted) {
        await new Promise<void>((accept) => {
          const done = (): void => {
            response.off("drain", done);
            response.off("close", done);
            accept();
          };
          response.once("drain", done);
          response.once("close", done);
        });
        if (signal.aborted || response.destroyed) {
          cancelled = true;
          break;
        }
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    if (cancelled || response.destroyed || signal.aborted) {
      await reader.cancel().catch(() => undefined);
    }
    reader.releaseLock();
  }
  if (!response.writableEnded && !response.destroyed) response.end();
}

export function assertCreativePath(path: string, kind: "text" | "media"): void {
  if (kind === "text" ? !editableCreativePath(path) : !MEDIA_TYPES.has(pathExtension(path))) {
    throw new WorkspaceHttpError(415, "unsupported-file", kind === "text" ? { en: "The workbench cannot edit this type of file.", zh: "工作台不支持编辑该文件类型。" } : { en: "This is not a supported short drama media file.", zh: "目标不是受支持的短剧媒体文件。" });
  }
  if (!safeRelativePath(path) || !isCreativeRootPath(path)) {
    throw new WorkspaceHttpError(403, "path-outside-workbench", OUTSIDE_WORKBENCH);
  }
}

export function mediaMimeTypeForPath(path: string): string | undefined {
  return MEDIA_TYPES.get(pathExtension(path));
}

/**
 * The HTTP status for a failed `agent` lookup. DSH Web's session controller rejects with a
 * `RemoteError` whose `code` names the cause (`packages/api/session-controller/src/agent.ts`, the
 * same codes on 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.1); the class is recognised by its
 * `isDSHRemoteError` brand, so the plugin needs no value import of DSH's protocol package.
 */
export function lookupFailure(error: unknown): WorkspaceHttpError {
  const code = typeof error === "object" && error !== null && (error as { isDSHRemoteError?: unknown }).isDSHRemoteError === true
    ? (error as { code?: unknown }).code
    : undefined;
  switch (code) {
    case "session/not-found": return new WorkspaceHttpError(404, "session-not-found", NO_SESSION);
    case "session/agent-busy": return new WorkspaceHttpError(409, "session-busy", { en: "A subagent is using this session, so its files cannot be edited here.", zh: "该会话由子 Agent 占用，不开放创作编辑器。" });
    case "session/writer-held": return new WorkspaceHttpError(409, "session-writer-held", { en: "Another DSH process is writing to this session.", zh: "该会话正由另一个 DSH 进程写入。" });
    default: return new WorkspaceHttpError(503, "session-unavailable", { en: "The DSH session cannot be opened right now.", zh: "DSH 会话暂时无法打开。" });
  }
}

async function realmForAgent(rawId: string, agent: Agent, signal?: AbortSignal): Promise<WorkspaceRealm> {
  // Subagent and side children never get the editor, with or without a recorded parent. A rewind
  // child left by DSH 0.3.0-alpha.1 names its source as parentSession but is an ordinary Session.
  if (isChildSessionHeader(agent.session.header)) {
    throw new WorkspaceHttpError(403, "child-session", { en: "Files cannot be edited here in a subagent session.", zh: "子 Agent 会话不开放创作编辑器。" });
  }
  // The files are on the remote machine then; the local directory would show another copy as the project.
  if (agent.ctx.get("workingDirectory")?.host(agent.session) !== undefined) {
    throw new WorkspaceHttpError(409, "session-remote-host", { en: "This session runs its commands on a remote host. The workbench cannot open remote projects yet.", zh: "该会话的命令在远程主机上运行，创作工作台暂不支持打开远程项目。" });
  }
  const cwd = sessionWorkingDirectory(agent.ctx, agent);
  if (cwd === undefined) throw new WorkspaceHttpError(409, "no-working-directory", { en: "This DSH session has no working directory.", zh: "当前 DSH 会话没有工作目录。" });
  const fs = agent.ctx.get("fs");
  const sandboxPolicy = agent.ctx.get("sandboxPolicy");
  if (fs === undefined || sandboxPolicy === undefined) throw new WorkspaceHttpError(503, "filesystem-unavailable", { en: "DSH's file system is not available right now.", zh: "DSH 文件系统当前不可用。" });
  return { sessionId: rawId, agent, fs, sandboxPolicy, cwd, root: await fs.resolve(cwd, signal === undefined ? undefined : { signal }) };
}

/**
 * The realm for an authenticated workbench request. DSH Web configures the `agent` lookup to resume
 * a cold Session, which is what opening a Session in the workbench means.
 */
async function workspaceRealmForSession(context: Context, rawId: string, signal?: AbortSignal): Promise<WorkspaceRealm> {
  if (rawId === "") throw new WorkspaceHttpError(400, "bad-request", NO_SESSION_ID);
  const lookup = context.typert.lookups.get("agent");
  if (lookup === undefined) throw new WorkspaceHttpError(503, "session-lookup-unavailable", { en: "DSH's Agent lookup is not available right now.", zh: "DSH Agent lookup 当前不可用。" });
  let agent: Agent | undefined;
  try {
    // `typert.lookups.get(key)` is untyped on every supported line; the `agent` key resolves an Agent.
    agent = await lookup.resolve(SessionId(rawId)) as Agent | undefined;
  } catch (error) {
    throw lookupFailure(error);
  }
  if (agent === undefined) throw new WorkspaceHttpError(404, "session-not-found", NO_SESSION);
  return realmForAgent(rawId, agent, signal);
}

/**
 * The realm for an anonymous game-preview request, which carries only a capability token. It never
 * starts an Agent: DSH Web's `agent` lookup resumes a cold Session, so a preview URL alone could
 * otherwise wake one with no Peer and no access decision. Only an Agent already live in
 * `ctx.agents` (the registry the lookup itself consults first, on 0.2.2-rc.5, 0.2.3-alpha.4 and
 * 0.3.0-rc.1) serves; a Session that is not live answers 409 until the workbench opens it again.
 */
async function liveWorkspaceRealm(context: Context, rawId: string, signal?: AbortSignal): Promise<WorkspaceRealm> {
  if (rawId === "") throw new WorkspaceHttpError(400, "bad-request", NO_SESSION_ID);
  const agent = context.get("agents")?.get(SessionId(rawId));
  if (agent === undefined) throw new WorkspaceHttpError(409, "session-not-live", { en: "This session is not open. Open it in DSH, then playtest again.", zh: "该会话当前未打开，请在 DSH 中打开它后再试玩。" });
  return realmForAgent(rawId, agent, signal);
}

async function workspaceRealm(context: Context, url: URL, signal?: AbortSignal): Promise<WorkspaceRealm> {
  const rawId = url.searchParams.get("sessionId");
  if (rawId === null) throw new WorkspaceHttpError(400, "bad-request", NO_SESSION_ID);
  return workspaceRealmForSession(context, rawId, signal);
}

/** Reject any symlink component along `relativePath` before resolving it. */
async function assertNoSymlinkSegments(realm: WorkspaceRealm, relativePath: string, signal?: AbortSignal): Promise<void> {
  if (typeof realm.fs.lstat !== "function") return;
  const parts = relativePath.split("/");
  const prefixes: string[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    prefixes.push(parts.slice(0, index + 1).join("/"));
  }
  const results = await Promise.all(prefixes.map((prefix) => realm.fs.lstat(prefix, { cwd: realm.cwd }, signal)));
  if (results.some((info) => info?.type === "symlink")) {
    throw new WorkspaceHttpError(403, "symlink-path", { en: "The workbench does not follow symbolic links.", zh: "工作台不允许访问符号链接路径。" });
  }
}

/** `create` is for writing back a file that is gone, whose project may be gone with it. */
async function creativeTarget(realm: WorkspaceRealm, path: string, kind: "text" | "media" = "text", signal?: AbortSignal, create = false): Promise<FsTarget> {
  assertCreativePath(path, kind);
  await assertNoSymlinkSegments(realm, path, signal);
  const creativeRootPath = creativeRootDirectory(path);
  if (creativeRootPath === undefined) throw new WorkspaceHttpError(403, "path-outside-workbench", OUTSIDE_WORKBENCH);
  const resolveOpts = signal === undefined ? { cwd: realm.cwd } : { cwd: realm.cwd, signal };
  const [creativeRoot, target] = await Promise.all([
    creativeRootPath === "" ? Promise.resolve(realm.root) : realm.fs.resolve(creativeRootPath, resolveOpts),
    realm.fs.resolve(path, resolveOpts)
  ]);
  if (!realm.fs.contains(realm.root, creativeRoot) || !realm.fs.contains(creativeRoot, target)) {
    throw new WorkspaceHttpError(403, "path-outside-workbench", { en: "The file path leaves the workbench's folders.", zh: "文件路径离开了创作工作台目录。" });
  }
  // The listing leaves out 我的小说/设定集/, so its files are not open to a request either.
  const folder = unprovenDramaProject(path);
  if (folder !== undefined && !isDramaProject(await realm.fs.listDir(await realm.fs.resolve(folder, resolveOpts), signal).catch(() => []))) {
    // Written back all the same, the file would be in no listing.
    if (create) throw new WorkspaceHttpError(409, "drama-project-gone", { en: `The short drama project "${folder}" this file was in is gone, so it cannot be put back. Click "Copy draft" first to keep your text.`, zh: `原来的短剧项目「${folder}」已经不在了，没法放回原来的位置。请先点「复制草稿」，把文字留下来。` });
    throw new WorkspaceHttpError(403, "path-outside-workbench", OUTSIDE_WORKBENCH);
  }
  return target;
}

function requireRegularFile(info: FsInfo | undefined): FsInfo {
  if (info === undefined) throw new WorkspaceHttpError(404, "not-found", NO_FILE);
  if (info.type !== "file") throw new WorkspaceHttpError(415, "unsupported-file", { en: "This is not a regular file that can be edited.", zh: "目标不是可编辑的普通文件。" });
  return info;
}

const BYTE_ORDER_MARK = "\uFEFF";

/** The mark reads leave out, so a save keeps it. The version guard on the write covers a file that changed since. */
async function byteOrderMark(fs: FileSystem, target: FsTarget, maxBytes: number, signal?: AbortSignal): Promise<string> {
  const info = await fs.stat(target, signal);
  if (info?.type !== "file" || (info.size !== undefined && info.size > maxBytes)) return "";
  const bytes = await fs.readBytes(target, signal, maxBytes);
  return bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF ? BYTE_ORDER_MARK : "";
}

/** Read bytes and a matching opaque version, retrying if a writer wins the read window. */
async function readVersionedFile(fs: FileSystem, target: FsTarget, maxBytes: number, signal?: AbortSignal): Promise<ReadFileResult> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const before = requireRegularFile(await fs.stat(target, signal));
    if (before.size !== undefined && before.size > maxBytes) throw new WorkspaceHttpError(413, "too-large", FILE_TOO_LARGE);
    const bytes = await fs.readBytes(target, signal, maxBytes);
    const after = requireRegularFile(await fs.stat(target, signal));
    if (before.version !== after.version) continue;
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new WorkspaceHttpError(415, "unsupported-file", { en: "The file is not valid UTF-8 text.", zh: "文件不是有效的 UTF-8 文本。" });
    }
    return { content, bytes: bytes.byteLength, version: after.version };
  }
  throw new WorkspaceHttpError(409, "file-busy", { en: "The file is being changed. Try again.", zh: "文件正在被修改，请重试。" });
}

async function isNovelBook(realm: WorkspaceRealm, entries: readonly FsDirEntry[], signal?: AbortSignal): Promise<boolean> {
  const dirs = new Set(entries.filter((entry) => entry.type === "directory").map((entry) => entry.name));
  const files = new Set(entries.filter((entry) => entry.type === "file").map((entry) => entry.name));
  if (dirs.has("正文") || dirs.has("追踪") || dirs.has("大纲") || files.has("正文.md")) return true;
  if (files.has("设定.md") && files.has("小节大纲.md")) return true;
  if (dirs.has("设定")) {
    const settingTarget = entries.find((entry) => entry.type === "directory" && entry.name === "设定")?.target;
    if (settingTarget !== undefined) {
      const settingEntries = await realm.fs.listDir(settingTarget, signal).catch(() => []);
      if (settingEntries.some((entry) => entry.type === "file" && entry.name === "题材定位.md")) return true;
    }
  }
  return false;
}

/** Enough to find one's own file again; the empty video page is not a file browser. */
const MAX_FOOTAGE = 6;

/** A folder with upstream's settings file, or with episodes when the project was started without one. */
function isDramaProject(entries: readonly FsDirEntry[]): boolean {
  return entries.some((entry) => entry.type === "file" ? entry.name === DRAMA_PROJECT_FILE : entry.type === "directory" && entry.name === "剧集");
}

async function listFiles(realm: WorkspaceRealm, limit: number, signal?: AbortSignal): Promise<{ readonly files: WorkspaceFile[]; readonly footage: string[]; readonly truncated: boolean; readonly looseChapters: number }> {
  const files: WorkspaceFile[] = [];
  const seenFiles = new Set<string>();
  const visitedDirs = new Set<string>([realm.root.targetKey]);
  let truncated = false;

  const pushFile = (entry: WorkspaceFile): boolean => {
    if (seenFiles.has(entry.path)) return true;
    if (files.length >= limit) {
      truncated = true;
      return false;
    }
    seenFiles.add(entry.path);
    files.push(entry);
    return true;
  };

  const walk = async (path: string, directory: FsTarget, depth: number): Promise<void> => {
    if (truncated || depth > MAX_WALK_DEPTH || visitedDirs.has(directory.targetKey)) return;
    visitedDirs.add(directory.targetKey);
    const entries = await realm.fs.listDir(directory, signal);
    for (const entry of entries) {
      if (truncated) return;
      if (entry.name.startsWith(".") || SKIPPED_SCAN_DIRECTORIES.has(entry.name) || !realm.fs.contains(realm.root, entry.target)) continue;
      const childPath = `${path}/${entry.name}`;
      if (entry.type === "directory") {
        if (!skipVideoDirectory(childPath)) await walk(childPath, entry.target, depth + 1);
      } else if (entry.type === "file" && (editableCreativePath(childPath) || isDeliveryDocument(childPath) || MEDIA_TYPES.has(pathExtension(entry.name)))) {
        const info = entry.version === undefined || entry.size === undefined ? await realm.fs.stat(entry.target, signal) : undefined;
        const version = entry.version ?? info?.version;
        const mimeType = MEDIA_TYPES.get(pathExtension(entry.name)) ?? DELIVERY_DOCUMENT_TYPES.get(pathExtension(childPath));
        if (version !== undefined && (!childPath.startsWith(`${VIDEO_DIRECTORY}/`) || visibleVideoPath(childPath))) {
          if (!pushFile({ path: childPath, bytes: entry.size ?? info?.size ?? 0, version, kind: mimeType === undefined ? "text" : "media", mimeType })) {
            return;
          }
        }
      }
    }
  };

  const resolveOpts = signal === undefined ? { cwd: realm.cwd } : { cwd: realm.cwd, signal };
  for (const directory of CREATIVE_DIRECTORIES) {
    if (truncated) break;
    const target = await realm.fs.resolve(directory, resolveOpts);
    if (!realm.fs.contains(realm.root, target)) continue;
    const info = await realm.fs.stat(target, signal);
    if (info?.type === "directory") await walk(directory, target, 1);
  }

  // Discover multi-book novel subdirectories (2nd-level `{书名}/正文/` etc., plus `.active-book` up to depth 4).
  const bookRoots = new Set<string>();
  const creativeDirSet = new Set<string>(CREATIVE_DIRECTORIES);
  const activeBookRaw = await workspaceText(realm, ".active-book", 4_096, signal).catch(() => undefined);
  const activeBookLine = activeBookRaw?.split(/\r?\n/u).map((line) => line.trim()).find((line) => line !== "");
  const activeBook = activeBookLine?.replaceAll("\\", "/").replace(/^(?:\.\/)+/u, "").replace(/\/+$/u, "");
  if (activeBook !== undefined && activeBook !== "" && safeRelativePath(activeBook)) {
    const parts = activeBook.split("/");
    if (
      parts.length <= MAX_BOOK_PREFIX_DEPTH
      && !parts.some((segment) => SKIPPED_SCAN_DIRECTORIES.has(segment) || creativeDirSet.has(segment))
    ) {
      bookRoots.add(activeBook);
    }
  }
  const rootEntries = await realm.fs.listDir(realm.root, signal).catch(() => []);
  const dramaRoots: { readonly folder: FsDirEntry; readonly entries: readonly FsDirEntry[] }[] = [];
  const footage = rootEntries
    .filter((entry) => entry.type === "file" && !entry.name.startsWith(".") && MEDIA_TYPES.get(pathExtension(entry.name))?.startsWith("video/") === true)
    .map((entry) => entry.name).sort(compareVideoNames).slice(0, MAX_FOOTAGE);
  for (const entry of rootEntries) {
    if (truncated) break;
    if (entry.name.startsWith(".") || SKIPPED_SCAN_DIRECTORIES.has(entry.name) || !realm.fs.contains(realm.root, entry.target)) continue;
    if (entry.type === "file" && isPublishRootFile(entry.name)) {
      const info = entry.version === undefined || entry.size === undefined ? await realm.fs.stat(entry.target, signal) : undefined;
      const version = entry.version ?? info?.version;
      if (version !== undefined) pushFile({ path: entry.name, bytes: entry.size ?? info?.size ?? 0, version, kind: "text" });
    } else if (entry.type === "directory" && !creativeDirSet.has(entry.name)) {
      // Read once for both questions: an ordinary folder beside the work can hold thousands of files.
      const entries = await realm.fs.listDir(entry.target, signal).catch(() => []);
      if (await isNovelBook(realm, entries, signal)) bookRoots.add(entry.name);
      if (isDramaProjectFolder(entry.name) && isDramaProject(entries)) dramaRoots.push({ folder: entry, entries });
    }
  }

  const looseChapters = countLooseChapters(rootEntries.flatMap((entry) => entry.type === "file" ? [entry.name] : []));
  const inOrder = createPathOrder();

  for (const book of [...bookRoots].sort(inOrder)) {
    if (truncated) break;
    const bookTarget = await realm.fs.resolve(book, resolveOpts).catch(() => undefined);
    if (bookTarget === undefined || !realm.fs.contains(realm.root, bookTarget)) continue;
    const bookEntries = await realm.fs.listDir(bookTarget, signal).catch(() => []);
    const storyDirSet = new Set<string>(STORY_DIRECTORIES);
    const shortFileSet = new Set<string>(SHORT_STORY_FILES);
    for (const entry of bookEntries) {
      if (truncated) break;
      if (entry.name.startsWith(".") || SKIPPED_SCAN_DIRECTORIES.has(entry.name) || !realm.fs.contains(bookTarget, entry.target)) continue;
      const childPath = `${book}/${entry.name}`;
      if (entry.type === "directory" && storyDirSet.has(entry.name)) {
        await walk(childPath, entry.target, 2);
      } else if (entry.type === "file" && (shortFileSet.has(entry.name) || isPublishRootFile(entry.name))) {
        const info = entry.version === undefined || entry.size === undefined ? await realm.fs.stat(entry.target, signal) : undefined;
        const version = entry.version ?? info?.version;
        if (version !== undefined) pushFile({ path: childPath, bytes: entry.size ?? info?.size ?? 0, version, kind: "text" });
      }
    }
  }

  const pushTextFile = async (path: string): Promise<void> => {
    const target = await creativeTarget(realm, path, "text", signal).catch(() => undefined);
    if (target === undefined) return;
    const info = await realm.fs.stat(target, signal);
    if (info?.type === "file") pushFile({ path, bytes: info.size ?? 0, version: info.version, kind: "text" });
  };
  for (const path of ROOT_FILES) {
    if (truncated) break;
    await pushTextFile(path);
  }

  const dramaDirSet = new Set<string>(DRAMA_DIRECTORIES);
  for (const { folder, entries } of dramaRoots) {
    if (truncated) break;
    await pushTextFile(`${folder.name}/${DRAMA_PROJECT_FILE}`);
    for (const entry of entries) {
      if (truncated) break;
      if (entry.type === "directory" && dramaDirSet.has(entry.name) && realm.fs.contains(folder.target, entry.target)) {
        await walk(`${folder.name}/${entry.name}`, entry.target, 2);
      }
    }
  }
  return {
    files: files.sort((left, right) => inOrder(left.path, right.path)),
    footage,
    truncated,
    looseChapters
  };
}

/** Chapters read at the same time while a book is counted. */
const COUNT_CONCURRENCY = 16;

/** Counts books, reading again only the chapters that changed since the last count. */
function createBookCounter(): (realm: WorkspaceRealm, book: string, options: WorkspaceRouteOptions, signal?: AbortSignal) => Promise<BookWords> {
  const counted = new Map<string, ReadonlyMap<string, { readonly version: string; readonly words: number }>>();
  return async (realm, book, options, signal) => {
    const { files } = await listFiles(realm, options.fileLimit(), signal);
    const chapters = files.filter((file) => isChapterPath(file.path) && storyBook(file.path) === book);
    const key = `${realm.root.targetKey}\0${book}`;
    const before = counted.get(key);
    const now = new Map<string, { readonly version: string; readonly words: number }>();
    const maxBytes = options.maxBytes();
    for (let start = 0; start < chapters.length; start += COUNT_CONCURRENCY) {
      await Promise.all(chapters.slice(start, start + COUNT_CONCURRENCY).map(async ({ path, version }) => {
        const known = before?.get(path);
        if (known?.version === version) {
          now.set(path, known);
          return;
        }
        // One chapter that is too large, not UTF-8 or just being written must not hide the rest.
        const content = await workspaceText(realm, path, maxBytes, signal).catch(() => undefined);
        if (content !== undefined) now.set(path, { version, words: countWords(content, path) });
      }));
      signal?.throwIfAborted();
    }
    counted.set(key, now);
    let words = 0;
    for (const chapter of now.values()) words += chapter.words;
    return { chapters: chapters.length, words, unread: chapters.length - now.size };
  };
}

async function metadataError(realm: WorkspaceRealm, files: readonly WorkspaceFile[], path: string, maxBytes: number, signal?: AbortSignal): Promise<HostText | undefined> {
  if (!files.some((file) => file.path === path)) return undefined;
  try {
    const target = await creativeTarget(realm, path, "text", signal);
    JSON.parse((await readVersionedFile(realm.fs, target, maxBytes, signal)).content);
    return undefined;
  } catch (error) {
    return error instanceof SyntaxError
      ? { en: `${path} is not valid JSON.`, zh: `${path} 不是有效的 JSON。` }
      : { en: `${path} cannot be read right now.`, zh: `${path} 暂时无法读取。` };
  }
}

export function gameRoot(path: string): boolean {
  // Reject only what is actually unsafe; fs.resolve + fs.contains remain the real boundary.
  // A stricter slug allowlist silently hid legitimate project names (spaces, ·, leading _, NFD).
  const parts = path.split("/");
  const name = parts[1];
  return parts.length === 2 && parts[0] === GAME_DIRECTORY && name !== undefined
    && name !== "" && name !== "." && name !== ".." && name.length <= 128
    && !name.startsWith(".") && !name.includes("\\");
}

async function workspaceText(realm: WorkspaceRealm, path: string, maxBytes: number, signal?: AbortSignal): Promise<string | undefined> {
  const target = await realm.fs.resolve(path, signal === undefined ? { cwd: realm.cwd } : { cwd: realm.cwd, signal });
  if (!realm.fs.contains(realm.root, target) || (await realm.fs.stat(target, signal))?.type !== "file") return undefined;
  return (await readVersionedFile(realm.fs, target, maxBytes, signal)).content;
}

/** Stylesheets and scripts of the build that an `index.html` loads, by their path in it; `undefined` for one the preview cannot reach. */
function linkedBuildFiles(html: string): readonly (string | undefined)[] {
  const page = new URL("http://build.invalid/app/index.html");
  const attribute = (tag: string, name: string): string | undefined => {
    const value = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "iu").exec(tag);
    return value?.[1] ?? value?.[2] ?? value?.[3];
  };
  // Comments and script bodies are matched whole, so a tag written inside one does not count.
  return [...html.matchAll(/<!--[\s\S]*?-->|<script(\s[^>]*)?>[\s\S]*?<\/script\s*>|<link(\s[^>]*)>/giu)].flatMap(([, script, link]) => {
    const address = script !== undefined ? attribute(script, "src")
      : link !== undefined && /(?:^|\s)stylesheet(?:\s|$)/iu.test(attribute(link, "rel") ?? "") ? attribute(link, "href") : undefined;
    if (address === undefined || !URL.canParse(address, page)) return [];
    const url = new URL(address, page);
    if (url.origin !== page.origin) return [];
    // The preview serves the build from a folder of its own: `/main.js` is not in it.
    return [url.pathname.startsWith("/app/") ? decodeURIComponent(url.pathname.slice("/app/".length)) : undefined];
  });
}

async function missesLinkedFiles(realm: WorkspaceRealm, appPath: string, app: FsTarget, maxBytes: number, signal?: AbortSignal): Promise<boolean> {
  const html = await workspaceText(realm, `${appPath}/index.html`, maxBytes, signal);
  const present = await Promise.all([...new Set(linkedBuildFiles(html ?? ""))].map(async (path) => {
    if (path === undefined) return false;
    const target = await realm.fs.resolve(`${appPath}/${path}`, signal === undefined ? { cwd: realm.cwd } : { cwd: realm.cwd, signal });
    return realm.fs.contains(app, target) && (await realm.fs.stat(target, signal))?.type === "file";
  }));
  return present.includes(false);
}

interface PreviewDigest {
  readonly ready: boolean;
  readonly unfinished: boolean;
  readonly version: string;
}

async function previewDigest(realm: WorkspaceRealm, projectRoot: string, maxBytes: number, signal?: AbortSignal): Promise<PreviewDigest> {
  const appPath = `${projectRoot}/build/app`;
  const app = await realm.fs.resolve(appPath, signal === undefined ? { cwd: realm.cwd } : { cwd: realm.cwd, signal });
  if (!realm.fs.contains(realm.root, app) || (await realm.fs.stat(app, signal))?.type !== "directory") return { ready: false, unfinished: false, version: "missing" };
  const entries: string[] = [];
  const visited = new Set<string>();
  let ready = false;
  const visit = async (directory: FsTarget, path: string, depth: number): Promise<void> => {
    if (depth > MAX_WALK_DEPTH || visited.has(directory.targetKey)) return;
    visited.add(directory.targetKey);
    for (const entry of await realm.fs.listDir(directory, signal)) {
      if (entry.name.startsWith(".") || SKIPPED_SCAN_DIRECTORIES.has(entry.name) || !realm.fs.contains(app, entry.target)) continue;
      const childPath = path === "" ? entry.name : `${path}/${entry.name}`;
      if (entry.type === "directory") await visit(entry.target, childPath, depth + 1);
      else if (entry.type === "file") {
        const info = entry.version === undefined ? await realm.fs.stat(entry.target, signal) : undefined;
        const version = entry.version ?? info?.version;
        if (version !== undefined) entries.push(`${childPath}\0${version}`);
        if (childPath === "index.html") ready = true;
      }
      if (entries.length >= 5_000) return;
    }
  };
  await visit(app, "", 0);
  // A page that cannot be read here, such as one too large, may still play.
  const unfinished = ready && await missesLinkedFiles(realm, appPath, app, maxBytes, signal).catch(() => false);
  return { ready, unfinished, version: createHash("sha256").update(entries.sort().join("\n")).digest("hex").slice(0, 16) };
}

/**
 * The game's name from its brief's first heading, e.g. `# PRODUCT_BRIEF — 《雪夜渡》` → `雪夜渡`.
 * The Studio adds its own 书名号 and separators, so neither the file label nor the work's
 * 书名号 belong in the name.
 */
export function gameProjectTitle(content: string | undefined, fallback: string): string {
  const heading = content?.split(/\r?\n/u).find((line) => /^#\s+/u.test(line));
  const title = heading?.replace(/^#\s+/u, "")
    .replace(/^(?:PRODUCT[_ ]BRIEF|产品简报)/iu, "")
    .replace(/^[\s·・:：|｜—–-]+/u, "")
    .trim()
    .replace(/^《([^《》]+)》$/u, "$1")
    .trim();
  return title || fallback;
}

async function workspaceGameProjects(
  realm: WorkspaceRealm,
  files: readonly WorkspaceFile[],
  maxBytes: number,
  previewSecret: Uint8Array,
  requestHost: string | undefined,
  base: string | undefined,
  signal?: AbortSignal
): Promise<GameProjectSummary[]> {
  const roots = [...new Set(files.flatMap((file) => {
    const parts = file.path.split("/");
    return parts[0] === GAME_DIRECTORY && parts[1] !== undefined ? [`${GAME_DIRECTORY}/${parts[1]}`] : [];
  }))].filter(gameRoot).sort();
  return Promise.all(roots.map(async (root) => {
    const id = root.slice(`${GAME_DIRECTORY}/`.length);
    // Isolate per-project metadata failures: an unreadable brief or a build/app subtree removed
    // mid-rebuild must degrade this one card, never abort the shared workspace listing.
    const [brief, preview] = await Promise.all([
      workspaceText(realm, `${root}/PRODUCT_BRIEF.md`, maxBytes, signal).catch(() => undefined),
      previewDigest(realm, root, maxBytes, signal).catch((): PreviewDigest => ({ ready: false, unfinished: false, version: "unavailable" }))
    ]);
    return {
      id,
      root,
      title: gameProjectTitle(brief, id),
      previewReady: preview.ready,
      previewUnfinished: preview.unfinished,
      previewUrl: preview.ready && requestHost !== undefined && normalizePreviewAuthority(requestHost) !== undefined
        ? `/oh-story/game-preview/${mintPreviewToken(previewSecret, { sessionId: realm.sessionId, root, host: requestHost, base })}/index.html`
        : undefined,
      previewVersion: preview.version
    };
  }));
}

/** Files whose age decides, with that of films and `.srt` files, what belongs together. */
const recordNames: ReadonlySet<string> = new Set(["timeline.json", "check.json", "assembly_manifest.json"]);
/** How many `timeline*.json` and `check*.json` one project gets read; a pass writes one of each. */
const MAX_VIDEO_RECORDS = 12;

function fileName(path: string): string {
  return path.split("/").at(-1) ?? "";
}

/** When this host sees the same file DSH does; its filesystem API reports no time. */
async function hostModified(realm: WorkspaceRealm, file: WorkspaceFile, signal?: AbortSignal): Promise<number | undefined> {
  try {
    const target = await realm.fs.resolve(file.path, signal === undefined ? { cwd: realm.cwd } : { cwd: realm.cwd, signal });
    const path = await hostWorkspaceFile(realm, target, file.bytes);
    return path === undefined ? undefined : (await nodeStat(path)).mtimeMs;
  } catch {
    return undefined;
  }
}

async function workspaceVideoProjects(realm: WorkspaceRealm, files: readonly WorkspaceFile[], maxBytes: number, signal?: AbortSignal): Promise<VideoProjectSummary[]> {
  const roots = [...new Set(files.flatMap((file) => {
    const root = videoProjectRoot(file.path);
    return root === undefined ? [] : [root];
  }))].sort((left, right) => left.localeCompare(right, "zh-Hans-CN"));
  return Promise.all(roots.map(async (root) => {
    const projectFiles = files.filter((file) => file.path.startsWith(`${root}/`));
    const findPath = (name: string): string | undefined => {
      const matches = projectFiles.filter((file) => fileName(file.path) === name);
      return matches.length === 1 ? matches[0]?.path : undefined;
    };
    const readTextFile = async (name: string): Promise<string | undefined> => {
      const path = findPath(name);
      if (path === undefined) return undefined;
      return workspaceText(realm, path, maxBytes, signal).catch(() => undefined);
    };
    const readJson = async (name: string): Promise<unknown> => {
      const content = await readTextFile(name);
      if (content === undefined) return undefined;
      try { return JSON.parse(content) as unknown; }
      catch { return undefined; }
    };
    // A second pass numbers its files (`timeline_v2.json`), so every one is read and the film picks its own.
    const readRecords = async (name: string): Promise<VideoRecord[]> => {
      const paths = projectFiles.map((file) => file.path).filter((path) => videoRecordName(fileName(path)) === name)
        .sort((left, right) => compareVideoNames(right, left)).slice(0, MAX_VIDEO_RECORDS);
      const records = await Promise.all(paths.map(async (path): Promise<VideoRecord[]> => {
        const content = await workspaceText(realm, path, maxBytes, signal).catch(() => undefined);
        if (content === undefined) return [];
        try { return [{ path, value: JSON.parse(content) as unknown }]; }
        catch { return []; }
      }));
      return records.flat();
    };
    const readSubtitles = async (): Promise<VideoRecord[]> => {
      const stem = (path: string): string => fileName(path).replace(/\.[^.]+$/u, "");
      const films = new Set(projectFiles.filter((file) => file.mimeType?.startsWith("video/") === true).map((file) => stem(file.path)));
      const named = projectFiles.filter((file) => pathExtension(file.path) === ".srt" && films.has(stem(file.path))).slice(0, MAX_VIDEO_RECORDS);
      return Promise.all(named.map(async ({ path }) => ({ path, value: await workspaceText(realm, path, maxBytes, signal).catch(() => undefined) })));
    };
    const [
      project,
      runManifest,
      assembly,
      narration,
      validatedClips,
      visualAudioBoard,
      storyPlan,
      timelines,
      qualityChecks,
      subtitles,
      storyboard,
      script,
      brief,
      editPlan,
      timedFiles
    ] = await Promise.all([
      readJson("project.json"),
      readJson("recap_run_manifest.json"),
      readJson("assembly_manifest.json"),
      readJson("narration.json"),
      readJson("clip_plan_validated.json"),
      readJson("visual_audio_board.json"),
      readJson("recap_story_plan.json"),
      readRecords("timeline.json"),
      readRecords("check.json"),
      readSubtitles(),
      readTextFile("STORYBOARD.md"),
      readTextFile("SCRIPT.md"),
      readTextFile("BRIEF.md"),
      readTextFile("EDIT_PLAN.md"),
      Promise.all(projectFiles.map(async (file) => {
        const timed = file.mimeType?.startsWith("video/") === true || pathExtension(file.path) === ".srt" || recordNames.has(videoRecordName(fileName(file.path)));
        const modified = timed ? await hostModified(realm, file, signal) : undefined;
        return modified === undefined ? file : { ...file, modified };
      }))
    ]);
    return summarizeVideoProject(root, timedFiles, {
      workspaceRoot: realm.cwd,
      project,
      runManifest,
      assembly,
      narration,
      validatedClips,
      visualAudioBoard,
      storyPlan,
      timelines,
      qualityChecks,
      subtitles,
      storyboard,
      script,
      brief,
      editPlan
    });
  }));
}

export function previewContentType(path: string): string {
  switch (extname(path).toLocaleLowerCase()) {
    case ".html":
    case ".htm": return "text/html; charset=utf-8";
    case ".css": return "text/css; charset=utf-8";
    case ".js":
    case ".mjs": return "text/javascript; charset=utf-8";
    case ".json": return "application/json; charset=utf-8";
    case ".webmanifest": return "application/manifest+json; charset=utf-8";
    case ".txt": return "text/plain; charset=utf-8";
    case ".xml": return "application/xml; charset=utf-8";
    case ".svg": return "image/svg+xml";
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".webp": return "image/webp";
    case ".gif": return "image/gif";
    case ".ico": return "image/x-icon";
    case ".avif": return "image/avif";
    case ".woff": return "font/woff";
    case ".woff2": return "font/woff2";
    case ".ttf": return "font/ttf";
    case ".otf": return "font/otf";
    case ".wasm": return "application/wasm";
    case ".mp3": return "audio/mpeg";
    case ".ogg": return "audio/ogg";
    case ".wav": return "audio/wav";
    case ".m4a": return "audio/mp4";
    case ".aac": return "audio/aac";
    case ".flac": return "audio/flac";
    case ".mp4": return "video/mp4";
    case ".webm": return "video/webm";
    case ".mov": return "video/quicktime";
    case ".mkv": return "video/x-matroska";
    case ".glb": return "model/gltf-binary";
    case ".gltf": return "model/gltf+json";
    default: return "application/octet-stream";
  }
}

/**
 * Answers 讨论试玩 with the words on screen: what the game announces to screen readers, else its
 * visible heading. A canvas game has neither, and the creator names the scene.
 */
const GAME_PREVIEW_SCENE = `var said=function(q){var found="";try{document.querySelectorAll(q).forEach(function(n){var t=(n.textContent||"").replace(/\\s+/g," ").trim();if(t&&n.getClientRects().length>0)found=found||t;});}catch(_){}return found;};window.addEventListener("message",function(e){if(!e||e.source!==window.parent||window.parent===window||!e.data||e.data.type!=="oh-story:game-preview-scene-request")return;window.parent.postMessage({type:"oh-story:game-preview-scene",scene:(said("[aria-live],[role=status]")||said("h1,h2,h3")).slice(0,120)},"*");});`;

const GAME_PREVIEW_ERROR_BRIDGE = `<script>(function(){if(window.__ohStoryErrorBridge)return;window.__ohStoryErrorBridge=true;var post=function(m,f,l,c){try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:"oh-story:game-preview-error",message:String(m||"Unknown error").slice(0,500),filename:typeof f==="string"?f.slice(0,300):undefined,lineno:typeof l==="number"&&isFinite(l)?l:undefined,colno:typeof c==="number"&&isFinite(c)?c:undefined},"*");}}catch(_){}};window.addEventListener("error",function(e){if(!e)return;var t=e.target;if(t&&t!==window&&(t.src||t.href)){post("Resource failed to load: "+(t.src||t.href),t.src||t.href);return;}post(e.message||(e.error&&e.error.message)||"Script error",e.filename,e.lineno,e.colno);},true);window.addEventListener("unhandledrejection",function(e){var r=e&&e.reason;post(r&&typeof r==="object"&&"message"in r?r.message:String(r||"Unhandled promise rejection"));});${GAME_PREVIEW_SCENE}})();</script>`;

/**
 * Inject a tiny read-only runtime error bridge immediately after the opening `<head>`
 * tag (falling back to after `<!doctype ...>` or start of HTML) so even synchronous
 * `<head>` module script and stylesheet failures are captured by the parent Game Studio.
 */
export function injectGamePreviewErrorBridge(html: string): string {
  if (html.includes("__ohStoryErrorBridge")) return html;
  const openHead = /<head(?:\s[^>]*)?>/iu.exec(html);
  if (openHead !== null) {
    const at = openHead.index + openHead[0].length;
    return `${html.slice(0, at)}${GAME_PREVIEW_ERROR_BRIDGE}${html.slice(at)}`;
  }
  const doctype = /^<!doctype[^>]*>\s*/iu.exec(html);
  if (doctype !== null) {
    return `${doctype[0]}${GAME_PREVIEW_ERROR_BRIDGE}${html.slice(doctype[0].length)}`;
  }
  return `${GAME_PREVIEW_ERROR_BRIDGE}${html}`;
}

function previewAssetSources(request: IncomingMessage, base: string, protocol: "http:" | "https:"): string {
  const authority = normalizePreviewAuthority(request.headers.host, protocol);
  if (authority === undefined) return "'none'";
  const prefix = `${authority}${base}oh-story/game-preview/`;
  return `http://${prefix} https://${prefix}`;
}

/**
 * Emitted for EVERY preview response, not just HTML. previewContentType serves .svg as
 * image/svg+xml — an active document type — so a game that self-navigates its frame to a scripted
 * SVG would otherwise land in a document with no policy at all, while the iframe sandbox flags
 * (which do persist across that navigation) still grant it script execution. The `sandbox`
 * directive makes each response self-confining regardless of the iframe attribute.
 */
export function previewContentSecurityPolicy(assets: string, isolated: boolean): string {
  return [
    `sandbox allow-scripts allow-forms allow-modals allow-downloads${isolated ? " allow-same-origin" : ""}`,
    "default-src 'none'",
    `script-src 'unsafe-inline' 'wasm-unsafe-eval' blob: ${assets}`,
    `style-src 'unsafe-inline' ${assets}`,
    `img-src data: blob: ${assets}`,
    `media-src data: blob: ${assets}`,
    `font-src data: ${assets}`,
    `connect-src ${assets}`,
    `worker-src blob: ${assets}`,
    `manifest-src ${assets}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    // CSP host-sources cannot name an IPv6 literal: Chrome rejects `[::1]` with a console error
    // and ignores it, so listing it never admitted an IPv6 parent anyway.
    "frame-ancestors 'self' http://127.0.0.1:* http://localhost:* https://127.0.0.1:* https://localhost:*"
  ].join("; ");
}

/**
 * `isolated`: the request addresses a loopback alias of the minting Host, a different origin from
 * the DSH page, so the document may keep its own origin (and its `localStorage`). Anywhere else —
 * the DSH page's own authority, and every remote deployment, where no alias exists — the response
 * confines itself to an opaque origin, so game script can never act as the DSH page.
 *
 * `Access-Control-Allow-Origin` is sent only to an opaque-origin requester (`Origin: null`), whose
 * module scripts and `fetch` are CORS requests; an isolated document loads its own origin and needs
 * none.
 */
function previewSecurityHeaders(request: IncomingMessage, base: string, isolated: boolean, protocol: "http:" | "https:"): Record<string, string> {
  const assets = previewAssetSources(request, base, protocol);
  return {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "cross-origin",
    vary: "Origin",
    ...(request.headers.origin === "null" ? { "access-control-allow-origin": "null" } : {}),
    "content-security-policy": previewContentSecurityPolicy(assets, isolated)
  };
}

interface ResolvedPreviewAsset {
  readonly realm: WorkspaceRealm;
  readonly target: FsTarget;
  readonly info: FsInfo;
  readonly path: string;
  readonly mimeType: string;
}

interface ParsedPreviewTarget {
  readonly verified: PreviewTokenPayload;
  readonly path: string;
}

function parsePreviewTarget(pathname: string, previewSecret: Uint8Array): ParsedPreviewTarget {
  let segments: string[];
  try {
    segments = pathname.split("/").slice(3).map((segment) => decodeURIComponent(segment));
  } catch {
    throw new WorkspaceHttpError(400, "preview-target-invalid", INVALID_PREVIEW_ADDRESS);
  }
  const signedToken = segments.shift();
  const path = segments.join("/") || "index.html";
  if (signedToken === undefined || signedToken === "" || !safeRelativePath(path)) {
    throw new WorkspaceHttpError(400, "preview-target-invalid", INVALID_PREVIEW_ADDRESS);
  }
  const verified = verifyPreviewToken(signedToken, previewSecret);
  return { verified, path };
}

async function resolvePreviewAsset(
  context: Context,
  parsed: ParsedPreviewTarget,
  signal: AbortSignal
): Promise<ResolvedPreviewAsset> {
  const { verified, path } = parsed;
  const realm = await liveWorkspaceRealm(context, verified.sessionId, signal);
  const root = verified.root;
  const fullRelative = `${root}/build/app/${path}`;
  await assertNoSymlinkSegments(realm, fullRelative, signal);
  const resolveOpts = { cwd: realm.cwd, signal };
  const [appRoot, target] = await Promise.all([
    realm.fs.resolve(`${root}/build/app`, resolveOpts),
    realm.fs.resolve(fullRelative, resolveOpts)
  ]);
  if (!realm.fs.contains(realm.root, appRoot) || !realm.fs.contains(appRoot, target)) {
    throw new WorkspaceHttpError(403, "path-outside-workbench", { en: "The preview file is outside the game's folder.", zh: "预览资源离开了游戏目录。" });
  }
  const info = requireRegularFile(await realm.fs.stat(target, signal));
  const mimeType = previewContentType(path);
  return { realm, target, info, path, mimeType };
}

async function sendPreviewAsset(
  request: IncomingMessage,
  response: ServerResponse,
  asset: ResolvedPreviewAsset,
  signal: AbortSignal,
  base: string,
  isolated: boolean,
  protocol: "http:" | "https:"
): Promise<void> {
  const security = previewSecurityHeaders(request, base, isolated, protocol);
  if (asset.mimeType.startsWith("audio/") || asset.mimeType.startsWith("video/")) {
    const fetchResponse = await workspaceMediaResponse(
      request.method ?? "GET",
      typeof request.headers.range === "string" ? request.headers.range : undefined,
      asset.realm,
      asset.target,
      asset.info,
      asset.mimeType,
      signal,
      security,
      PREVIEW_FILE_LIMIT
    );
    await writeFetchResponseToNode(request, response, fetchResponse, signal);
    return;
  }
  if (asset.info.size !== undefined && asset.info.size > PREVIEW_FILE_LIMIT) {
    throw new WorkspaceHttpError(413, "too-large", { en: "The preview file is too large.", zh: "预览资源过大。" });
  }
  if (request.method === "HEAD" && !asset.mimeType.startsWith("text/html") && asset.info.size !== undefined) {
    response.writeHead(200, {
      "content-type": asset.mimeType,
      "content-length": asset.info.size,
      ...security
    });
    response.end();
    return;
  }
  const rawBytes = await asset.realm.fs.readBytes(asset.target, signal, PREVIEW_FILE_LIMIT);
  let body: Uint8Array = rawBytes;
  if (asset.mimeType.startsWith("text/html")) {
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
      body = Buffer.from(injectGamePreviewErrorBridge(decoded), "utf8");
    } catch {
      body = rawBytes;
    }
  }
  response.writeHead(200, {
    "content-type": asset.mimeType,
    "content-length": body.byteLength,
    ...security
  });
  response.end(request.method === "HEAD" ? undefined : body);
}

function mapFsError(error: unknown): WorkspaceHttpError | undefined {
  if (!(error instanceof FsError)) return undefined;
  switch (error.code) {
    case "FS_NOT_FOUND": return new WorkspaceHttpError(404, "not-found", NO_FILE);
    case "FS_TOO_LARGE": return new WorkspaceHttpError(413, "too-large", FILE_TOO_LARGE);
    case "FS_NOT_TEXT":
    case "FS_NOT_REGULAR_FILE": return new WorkspaceHttpError(415, "unsupported-file", { en: "This is not a text file that can be edited.", zh: "目标不是可编辑的文本文件。" });
    case "FS_PERMISSION_DENIED": return new WorkspaceHttpError(403, "permission-denied", { en: "The system did not allow access to this file. Check the permissions of the file and its folder.", zh: "系统没有允许读写这个文件，请检查文件和所在文件夹的访问权限。" });
    case "FS_SANDBOX_DENIED": return new WorkspaceHttpError(403, "sandbox-denied", { en: "This session's permission mode does not allow writing this file. Switch the permission mode and try again.", zh: "这个会话的权限模式不允许写入这个文件，切换权限模式后可以再试。" });
    case "FS_STALE_VERSION":
    case "FS_NOT_OBSERVED": return new WorkspaceHttpError(412, "stale-version", { en: "The file has changed on disk. Resolve the conflict before you save.", zh: "文件已在磁盘上更新。请处理冲突后再保存。" });
    case "FS_ABORTED": return new WorkspaceHttpError(409, "aborted", { en: "The file operation was cancelled.", zh: "文件操作已取消。" });
    default: return new WorkspaceHttpError(500, "filesystem-failed", { en: "The DSH file system operation failed.", zh: "DSH 文件系统操作失败。" });
  }
}

function errorToFetchResponse(context: Context, error: unknown): Response {
  const mapped = error instanceof MediaSettingError ? new WorkspaceHttpError(error.status, error.code, error.text)
    : error instanceof WorkspaceHttpError ? error : mapFsError(error);
  if (mapped === undefined) context.logger("oh-story").error("workspace route failed", error);
  return jsonResponse(mapped?.status ?? 500, errorBody(mapped));
}

/** What the routes keep between requests. */
interface RouteState {
  readonly preflights: ReturnType<typeof createMediaPreflights>;
  readonly countBook: ReturnType<typeof createBookCounter>;
}

async function handleApiFetch(
  context: Context,
  { preflights, countBook }: RouteState,
  routeName: string,
  request: Request,
  options: WorkspaceRouteOptions,
  previewSecret: Uint8Array
): Promise<Response> {
  const signal = request.signal;
  const url = new URL(request.url);
  const maxBytes = options.maxBytes();
  try {
    if (routeName === "workspace" && request.method === "GET") {
      const realm = await workspaceRealm(context, url, signal);
      const fileLimit = options.fileLimit();
      const { files, footage, truncated, looseChapters } = await listFiles(realm, fileLimit, signal);
      const trackingPaths = files
        .map((file) => file.path)
        .filter((path) => path === "追踪/_tracking-state.json" || path.endsWith("/追踪/_tracking-state.json"));
      const dramaPaths = files.map((file) => file.path).filter((path) => dramaPath(path)?.inProject === DRAMA_PROJECT_FILE);
      const requestHost = request.headers.get("host") ?? undefined;
      const [trackingErrors, dramaErrors, games, videos, shortStory] = await Promise.all([
        Promise.all(trackingPaths.map((path) => metadataError(realm, files, path, maxBytes, signal))),
        Promise.all(dramaPaths.map((path) => metadataError(realm, files, path, maxBytes, signal))),
        workspaceGameProjects(realm, files, maxBytes, previewSecret, requestHost, url.searchParams.get("base") ?? undefined, signal),
        workspaceVideoProjects(realm, files, maxBytes, signal),
        files.some((file) => file.path === "正文.md") ? workspaceText(realm, "正文.md", maxBytes, signal).catch(() => undefined) : undefined
      ]);
      const metadataErrors = [...trackingErrors, ...dramaErrors].filter((value) => value !== undefined);
      const payload: WorkspacePayload = {
        cwd: realm.cwd,
        files,
        truncated,
        fileLimit,
        games,
        videos,
        footage,
        metadataErrors,
        looseChapters,
        shortStoryTitle: shortStory === undefined ? undefined : storyTitle(shortStory)
      };
      return jsonResponse(200, payload);
    }
    if (routeName === "book-words" && request.method === "GET") {
      const realm = await workspaceRealm(context, url, signal);
      return jsonResponse(200, await countBook(realm, url.searchParams.get("book") ?? "", options, signal));
    }
    if (routeName === "skill-shadows" && request.method === "GET") {
      const realm = await workspaceRealm(context, url, signal);
      const report: SkillShadowReport = await options.skillShadows?.(realm.agent, realm.cwd, signal) ?? { shadows: [], complete: true };
      return jsonResponse(200, report);
    }
    if (routeName === "archetypes" && request.method === "GET") {
      const realm = await workspaceRealm(context, url, signal);
      const { files } = await listFiles(realm, options.fileLimit(), signal);
      const selectedPath = url.searchParams.get("selectedPath") ?? undefined;
      const detected = await detectWorkspaceStoryGenre(
        files.filter((file) => file.kind === "text").map((file) => file.path),
        selectedPath,
        async (relPath) => workspaceText(realm, relPath, maxBytes, signal).catch(() => undefined)
      );
      const rawLimit = url.searchParams.get("limit");
      const parsedLimit = rawLimit !== null && rawLimit !== "" ? Number(rawLimit) : undefined;
      const payload = await queryArchetypeAtlas(
        {
          track: url.searchParams.get("track") ?? undefined,
          genre: url.searchParams.get("genre") ?? undefined,
          mode: url.searchParams.get("mode") ?? undefined,
          world: url.searchParams.get("world") ?? undefined,
          stage: url.searchParams.get("stage") ?? undefined,
          band: url.searchParams.get("band") ?? undefined,
          query: url.searchParams.get("query") ?? undefined,
          limit: parsedLimit !== undefined && Number.isFinite(parsedLimit) ? parsedLimit : undefined,
          refresh: url.searchParams.get("refresh") === "1",
          detectedGenre: detected.genre,
          detectedMode: detected.mode
        },
        {
          baseUrl: options.archetypesBaseUrl,
          cacheDir: options.archetypesCacheDir,
          fetchImpl: options.archetypesFetch
        },
        signal
      );
      return jsonResponse(200, payload);
    }
    if (routeName === "media-settings" && request.method === "POST") {
      return await updateMediaSetting(context, request, preflights.reset);
    }
    // Host probes spawn through DSH's subprocess seam when the Host composes it (every DSH Web
    // line does), so they see the environment DSH gives its children.
    if (routeName === "video-preflight" && request.method === "GET") {
      return jsonResponse(200, await preflights.video.read());
    }
    if (routeName === "drama-preflight" && request.method === "GET") {
      return jsonResponse(200, await preflights.drama.read());
    }
    if (routeName === "file" && request.method === "GET") {
      const realm = await workspaceRealm(context, url, signal);
      const path = url.searchParams.get("path");
      if (path === null) throw new WorkspaceHttpError(400, "bad-request", NO_FILE_PATH);
      const file = await readVersionedFile(realm.fs, await creativeTarget(realm, path, "text", signal), maxBytes, signal);
      return jsonResponse(200, { path, ...file });
    }
    if (routeName === "media" && (request.method === "GET" || request.method === "HEAD")) {
      const realm = await workspaceRealm(context, url, signal);
      const path = url.searchParams.get("path");
      if (path === null) throw new WorkspaceHttpError(400, "bad-request", { en: "The media file path is missing.", zh: "缺少媒体文件路径。" });
      const target = await creativeTarget(realm, path, "media", signal);
      const info = requireRegularFile(await realm.fs.stat(target, signal));
      return await workspaceMediaResponse(
        request.method,
        request.headers.get("range") ?? undefined,
        realm,
        target,
        info,
        mediaMimeTypeForPath(path)!,
        signal
      );
    }
    if (routeName === "file" && (request.method === "PUT" || request.method === "POST")) {
      const realm = await workspaceRealm(context, url, signal);
      const path = url.searchParams.get("path");
      if (path === null) throw new WorkspaceHttpError(400, "bad-request", NO_FILE_PATH);
      const input = await fetchJsonBody(request, maxBytes * 6 + 1_024);
      if (typeof input.content !== "string") throw new WorkspaceHttpError(400, "bad-request", { en: "content must be a string.", zh: "content 必须是字符串。" });
      // `create` writes back a file that is gone; one that came back meanwhile answers as a changed file does.
      const create = input.create === true;
      if (!create && (typeof input.baseVersion !== "string" || input.baseVersion === "")) throw new WorkspaceHttpError(400, "bad-request", { en: "baseVersion must be a valid version.", zh: "baseVersion 必须是有效版本。" });
      const target = await creativeTarget(realm, path, "text", signal, create);
      const content = input.content.startsWith(BYTE_ORDER_MARK) ? input.content.slice(1) : input.content;
      const text = (create ? "" : await byteOrderMark(realm.fs, target, maxBytes, signal)) + content;
      const bytes = Buffer.byteLength(text);
      if (bytes > maxBytes) throw new WorkspaceHttpError(413, "too-large", FILE_TOO_LARGE);
      const writer: VersionedTextWriter = realm.fs;
      const outcome = await writer.writeText(
        target,
        text,
        create ? createIfAbsent() : replaceIfVersion(input.baseVersion as FsVersion),
        signal,
        realm.sandboxPolicy.resolve({ session: realm.agent.session })
      );
      // Not `outcome.after`: DSH normalizes its line endings, and the editor restores them from this text.
      return jsonResponse(200, { path, content, bytes, version: outcome.version });
    }
    return jsonResponse(404, errorBody(new WorkspaceHttpError(404, "route-not-found", NO_ROUTE)));
  } catch (error) {
    return errorToFetchResponse(context, error);
  }
}

async function handleGamePreview(
  context: Context,
  request: IncomingMessage,
  response: ServerResponse,
  previewSecret: Uint8Array
): Promise<void> {
  const abortController = new AbortController();
  response.once("close", () => { if (!response.writableEnded) abortController.abort(); });
  const { signal } = abortController;
  try {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (!url.pathname.startsWith("/oh-story/game-preview/")) {
      send(response, 404, errorBody(new WorkspaceHttpError(404, "route-not-found", NO_ROUTE)));
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      send(response, 405, errorBody(new WorkspaceHttpError(405, "method-not-allowed", { en: "The game preview accepts only GET and HEAD.", zh: "游戏预览只接受 GET 与 HEAD。" })));
      return;
    }
    const parsed = parsePreviewTarget(url.pathname, previewSecret);
    const { protocol } = context.webServer;
    if (!isBoundPreviewAssetRequest(request, parsed.verified.host, protocol)) {
      throw new WorkspaceHttpError(403, "untrusted-origin", { en: "The request comes from an untrusted origin.", zh: "请求来源不受信任。" });
    }
    const asset = await resolvePreviewAsset(context, parsed, signal);
    await sendPreviewAsset(request, response, asset, signal, parsed.verified.base, isLoopbackAliasRequest(request, parsed.verified.host, protocol), protocol);
  } catch (error) {
    if (response.writableEnded || response.destroyed) return;
    const mapped = error instanceof WorkspaceHttpError ? error : mapFsError(error);
    if (mapped === undefined) context.logger("oh-story").error("game preview route failed", error);
    send(response, mapped?.status ?? 500, errorBody(mapped));
  }
}

function buildConnectionFetchRoutes(
  context: Context,
  options: WorkspaceRouteOptions,
  previewSecret: Uint8Array
): readonly ConnectionFetchRoute[] {
  const state: RouteState = { preflights: createMediaPreflights(context, options.dramaAdapterConfig), countBook: createBookCounter() };
  return [
    {
      path: "/api/oh-story/workspace",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: (request) => handleApiFetch(context, state, "workspace", request, options, previewSecret)
    },
    {
      path: "/api/oh-story/book-words",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: (request) => handleApiFetch(context, state, "book-words", request, options, previewSecret)
    },
    {
      path: "/api/oh-story/file",
      methods: ["GET", "POST"],
      requestBody: "buffered",
      fetch: (request) => handleApiFetch(context, state, "file", request, options, previewSecret)
    },
    {
      path: "/api/oh-story/media",
      methods: ["GET", "HEAD"],
      requestBody: "buffered",
      fetch: (request) => handleApiFetch(context, state, "media", request, options, previewSecret)
    },
    {
      path: "/api/oh-story/media-settings",
      methods: ["POST"],
      requestBody: "buffered",
      fetch: (request) => handleApiFetch(context, state, "media-settings", request, options, previewSecret)
    },
    {
      path: "/api/oh-story/drama-preflight",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: (request) => handleApiFetch(context, state, "drama-preflight", request, options, previewSecret)
    },
    {
      path: "/api/oh-story/skill-shadows",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: (request) => handleApiFetch(context, state, "skill-shadows", request, options, previewSecret)
    },
    {
      path: "/api/oh-story/archetypes",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: (request) => handleApiFetch(context, state, "archetypes", request, options, previewSecret)
    },
    {
      path: "/api/oh-story/video-preflight",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: (request) => handleApiFetch(context, state, "video-preflight", request, options, previewSecret)
    }
  ];
}

/**
 * Mount the Oh Story editor API:
 * - All non-game JSON/media endpoints register on DSH `connection.fetch.register`
 *   under `/api/oh-story/*` (inheriting DSH's connection auth, remote login, reverse proxies,
 *   Electron IPC, and `client-connection.trustedHosts` natively).
 * - `/oh-story/game-preview/<token>/<path>` stays on `webServer.register` because
 *   opaque-origin sandboxed game iframes cannot send auth cookies and instead carry a
 *   short-lived Host-bound HMAC token.
 */
export function registerWorkspaceRoute(context: Context, options: WorkspaceRouteOptions): void {
  const previewSecret = options.previewTokenSecret ?? createPreviewTokenSecret();
  const fetchRoutes = buildConnectionFetchRoutes(context, options, previewSecret);

  // `connection` is optional: the plugin still loads on a Host without it, and the routes follow
  // the service across restarts. The type-only import above types it; nothing loads at runtime.
  void context.inject(["connection"], (connCtx) => {
    connCtx.effect(() => {
      const disposers = fetchRoutes.map((route) => connCtx.connection.fetch.register(route));
      return async () => {
        await Promise.all(disposers.map((dispose) => dispose().catch(() => undefined)));
      };
    }, "oh-story: DSH connection.fetch API");
  });

  // DSH rejects `Sec-Fetch-Site: cross-site` in `webserver/authorize` before named
  // routes run, even when `auth: "anonymous"`. Sandboxed game previews intentionally load on
  // the loopback alias origin (127.0.0.1 ↔ localhost) to isolate `localStorage` from DSH and
  // enforce their own Host-bound HMAC capability token + Origin fence in `handleGamePreview`.
  context.on("webserver/request", async (request, response, next) => {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (!pathname.startsWith("/oh-story/game-preview/")) {
      await next();
      return;
    }
    await handleGamePreview(context, request, response, previewSecret);
  });

  context.effect(() => {
    const disposeWeb = context.webServer.register({
      kind: "prefix",
      path: "/oh-story/game-preview",
      auth: "anonymous",
      handler: (request, response) => handleGamePreview(context, request, response, previewSecret)
    });
    return disposeWeb;
  }, "oh-story: DSH-session workspace API");
}
