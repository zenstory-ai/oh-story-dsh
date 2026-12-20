import { createHash, randomUUID } from "node:crypto";
import { access, lstat, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { presentOnHost, visibleToAgentShell } from "./credential-env.js";
import type { MediaSettingState } from "./media-credentials.js";

/**
 * Drama Skills generates no media by itself and neither does DeepSeek: every
 * image, video, speech, or music result comes from a provider adapter that
 * `short-drama-produce` runs through `production_tool.py run --adapter-config`.
 * Upstream deliberately leaves that config file and its credentials outside
 * every project. This module names the bundled adapters (five as of Drama
 * Skills 0.7.1, one per `provider_adapters.py` choice), registers them for the
 * current DSH host so the Agent has a file to pass, and reports which host
 * environment variables are present — never their values — and which of them
 * DSH hides from the Agent's shell (`credential-env.ts`).
 */
/** Upstream job modalities with a bundled adapter; `tts` is spoken dialogue (MiniMax Speech). */
export type DramaAdapterModality = "image" | "video" | "tts" | "music";

export interface DramaAdapterSpec {
  /** Adapter id used both in the config file and in a job's `adapter` field. */
  readonly name: string;
  readonly label: string;
  readonly modality: DramaAdapterModality;
  /** Host environment variables the bundled adapter refuses to run without. */
  readonly requiredEnv: readonly string[];
  readonly optionalEnv: readonly string[];
  readonly timeoutSeconds: number;
  /** Provider reference shipped with the Skill, relative to the drama skill root. */
  readonly reference: string;
  /** Section heading in the consolidated `builtin-providers.md` reference. */
  readonly referenceHeading: string;
}

export interface DramaAdapterOptionalEnvStatus {
  readonly name: string;
  readonly label: string;
  readonly configured: boolean;
  readonly note: string;
}

export interface DramaAdapterStatus {
  readonly name: string;
  readonly label: string;
  readonly modality: DramaAdapterModality;
  /** The variables the adapter refuses to run without, in display order. */
  readonly requiredEnv: readonly string[];
  /** Every required variable resolves (DSH credential store or launch environment). */
  readonly configured: boolean;
  readonly missing: readonly string[];
  /**
   * Required variables the Agent's shell never sees — secrets DSH scrubs from it, and anything saved
   * only in DSH's credential store — so only `oh_story_media_run` forwards them.
   */
  readonly hostOnly: readonly string[];
  readonly optionalEnv?: readonly DramaAdapterOptionalEnvStatus[];
}

interface OptionalEnvDescriptor {
  readonly name: string;
  readonly label: string;
  readonly note: string;
}

const ADAPTER_OPTIONAL_ENV_NOTES: Readonly<Record<string, readonly OptionalEnvDescriptor[]>> = {
  "openai-image": [
    {
      name: "OPENAI_IMAGE_MODEL",
      label: "默认图片模型",
      note: "Drama 不硬编码模型版本；未设置时须在任务 parameters.model 中显式指定模型 ID。"
    },
    {
      name: "OPENAI_BASE_URL",
      label: "接口地址覆盖",
      note: "可选 HTTPS 地址覆盖，默认 https://api.openai.com/v1。"
    }
  ],
  seedance: [
    {
      name: "SEEDANCE_BASE_URL",
      label: "接口地址覆盖",
      note: "可选，默认 https://ark.cn-beijing.volces.com/api/v3。"
    }
  ],
  "minimax-h3": [
    {
      name: "MINIMAX_VIDEO_BASE_URL",
      label: "国内/海外站地址",
      note: "默认海外站 https://api.minimax.io/v2；国内站账号请设为 https://api.minimaxi.com/v2。"
    }
  ],
  "minimax-music": [
    {
      name: "MINIMAX_MUSIC_MODEL",
      label: "默认音乐模型",
      note: "Drama 不硬编码模型版本；未设置时须在任务 parameters.model 中显式指定模型 ID。"
    },
    {
      name: "MINIMAX_BASE_URL",
      label: "国内/海外站地址",
      note: "默认海外站 https://api.minimax.io/v1；国内站账号请设为 https://api.minimaxi.com/v1。"
    }
  ],
  "minimax-speech": [
    {
      name: "MINIMAX_BASE_URL",
      label: "国内/海外站地址",
      note: "默认海外站 https://api.minimax.io/v1；国内站账号请设为 https://api.minimaxi.com/v1。"
    }
  ]
};

export interface DramaAdapterConfigLocation {
  readonly path: string;
  /** True when the plugin writes the file; false when the creator points at their own. */
  readonly generated: boolean;
}

/** Point at a creator-owned adapter config instead of the generated one. */
export const DRAMA_ADAPTER_CONFIG_ENV = "OH_STORY_DRAMA_ADAPTER_CONFIG";

const PROVIDER_SCRIPT = "short-drama-produce/scripts/provider_adapters.py";
const BUILTIN_PROVIDERS_REFERENCE = "short-drama-produce/references/builtin-providers.md";

export const DRAMA_ADAPTERS: readonly DramaAdapterSpec[] = [
  {
    name: "openai-image",
    label: "OpenAI Image",
    modality: "image",
    requiredEnv: ["OPENAI_API_KEY"],
    optionalEnv: ["OPENAI_IMAGE_MODEL", "OPENAI_BASE_URL"],
    timeoutSeconds: 600,
    reference: BUILTIN_PROVIDERS_REFERENCE,
    referenceHeading: "OpenAI 图片（GPT Image）"
  },
  {
    name: "seedance",
    label: "Seedance",
    modality: "video",
    requiredEnv: ["ARK_API_KEY", "SEEDANCE_MODEL"],
    optionalEnv: [
      "SEEDANCE_BASE_URL",
      "SEEDANCE_POLL_INTERVAL",
      "SEEDANCE_TIMEOUT_SECONDS",
      "SEEDANCE_ALLOWED_RATIOS",
      "SEEDANCE_MIN_DURATION",
      "SEEDANCE_MAX_DURATION"
    ],
    timeoutSeconds: 3_600,
    reference: BUILTIN_PROVIDERS_REFERENCE,
    referenceHeading: "Seedance"
  },
  {
    name: "minimax-h3",
    label: "MiniMax H3",
    modality: "video",
    requiredEnv: ["MINIMAX_API_KEY", "MINIMAX_VIDEO_MODEL"],
    optionalEnv: [
      "MINIMAX_VIDEO_BASE_URL",
      "MINIMAX_VIDEO_POLL_INTERVAL",
      "MINIMAX_VIDEO_TIMEOUT_SECONDS",
      "MINIMAX_VIDEO_ALLOWED_RESOLUTIONS",
      "MINIMAX_VIDEO_RESOLUTIONS",
      "MINIMAX_VIDEO_ALLOWED_RATIOS",
      "MINIMAX_VIDEO_RATIOS",
      "MINIMAX_VIDEO_MIN_DURATION",
      "MINIMAX_VIDEO_MAX_DURATION"
    ],
    timeoutSeconds: 3_600,
    reference: BUILTIN_PROVIDERS_REFERENCE,
    referenceHeading: "MiniMax H3 视频"
  },
  {
    name: "minimax-music",
    label: "MiniMax Music",
    modality: "music",
    requiredEnv: ["MINIMAX_API_KEY"],
    optionalEnv: ["MINIMAX_MUSIC_MODEL", "MINIMAX_BASE_URL"],
    timeoutSeconds: 600,
    reference: BUILTIN_PROVIDERS_REFERENCE,
    referenceHeading: "MiniMax 音乐"
  },
  {
    name: "minimax-speech",
    label: "MiniMax Speech",
    modality: "tts",
    requiredEnv: ["MINIMAX_API_KEY"],
    optionalEnv: ["MINIMAX_BASE_URL"],
    timeoutSeconds: 600,
    reference: BUILTIN_PROVIDERS_REFERENCE,
    referenceHeading: "MiniMax 语音"
  }
];

/** Backward-compatible upstream provider CLI aliases (Drama Skills 0.13.0 keeps `gpt-image-2` for `openai-image`). */
export const DRAMA_ADAPTER_ALIASES: Readonly<Record<string, string>> = {
  "gpt-image-2": "openai-image"
};

// A project .env may choose TMPDIR/TEMP/TMP. Never take an executable adapter config from there.
// DSH protects HOME, USERPROFILE and XDG_* at launch. The user cache is also visible inside bwrap.
export function defaultAdapterConfigRoot(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const cache = env.XDG_CACHE_HOME ?? "";
  return platform === "linux" && cache.startsWith("/") ? cache : join(homedir(), ".cache");
}

function generatedDirectory(temporaryRoot: string): string {
  const uid = process.getuid?.();
  return join(temporaryRoot, uid === undefined ? "oh-story-dsh" : `oh-story-dsh-${String(uid)}`);
}

/**
 * The generated file is keyed by the skill root so two DSH profiles running
 * different plugin installs never overwrite each other's registration.
 */
export function dramaAdapterConfigPath(skillRoot: string, env: NodeJS.ProcessEnv = process.env, temporaryRoot = defaultAdapterConfigRoot(env)): DramaAdapterConfigLocation {
  const custom = env[DRAMA_ADAPTER_CONFIG_ENV] ?? "";
  if (custom !== "") return { path: resolve(custom), generated: false };
  const key = createHash("sha256").update(resolve(skillRoot)).digest("hex").slice(0, 12);
  return { path: join(generatedDirectory(temporaryRoot), `drama-adapters-${key}.json`), generated: true };
}

/**
 * The file's content becomes an argv that `production_tool.py` executes, so it
 * is written only into a directory this process owns: a pre-existing directory
 * that belongs to someone else, or a symlink, is refused rather than reused.
 */
async function privateDirectory(path: string): Promise<boolean> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory()) return false;
  const uid = process.getuid?.();
  return uid === undefined || info.uid === uid;
}

/** The upstream adapter-config document: argv commands and timeouts only, never credentials. */
export function dramaAdapterConfigDocument(skillRoot: string, python = "python3"): {
  readonly adapters: Record<string, { readonly command: readonly string[]; readonly timeout_seconds: number }>;
} {
  const script = resolve(skillRoot, PROVIDER_SCRIPT);
  const adapters: Record<string, { readonly command: readonly string[]; readonly timeout_seconds: number }> = {};
  for (const adapter of DRAMA_ADAPTERS) {
    adapters[adapter.name] = { command: [python, script, adapter.name], timeout_seconds: adapter.timeoutSeconds };
  }
  for (const [alias, canonical] of Object.entries(DRAMA_ADAPTER_ALIASES)) {
    const target = DRAMA_ADAPTERS.find((adapter) => adapter.name === canonical);
    if (target !== undefined) {
      adapters[alias] = { command: [python, script, alias], timeout_seconds: target.timeoutSeconds };
    }
  }
  return { adapters };
}

// On Windows, simultaneous renames over the same target can fail even with distinct staging files.
// Queue only writers targeting the same generated path and release the entry after the last write.
const adapterWrites = new Map<string, Promise<boolean>>();

/**
 * Register the bundled adapters for this host. A creator-owned config is left
 * untouched and only checked for existence.
 */
export async function ensureDramaAdapterConfig(
  skillRoot: string,
  options: { readonly python?: string; readonly env?: NodeJS.ProcessEnv; readonly temporaryRoot?: string } = {}
): Promise<DramaAdapterConfigLocation & { readonly ok: boolean }> {
  const env = options.env ?? process.env;
  const location = dramaAdapterConfigPath(skillRoot, env, options.temporaryRoot ?? defaultAdapterConfigRoot(env));
  if (!location.generated) {
    return { ...location, ok: await access(location.path).then(() => true, () => false) };
  }
  const previous = adapterWrites.get(location.path) ?? Promise.resolve(true);
  const write = previous.then(() => writeAdapterConfig(location.path, skillRoot, options.python ?? "python3"));
  adapterWrites.set(location.path, write);
  try {
    return { ...location, ok: await write };
  } finally {
    if (adapterWrites.get(location.path) === write) adapterWrites.delete(location.path);
  }
}

async function writeAdapterConfig(path: string, skillRoot: string, python: string): Promise<boolean> {
  try {
    if (!(await privateDirectory(dirname(path)))) return false;
    const existing = await lstat(path).catch(() => undefined);
    if (existing !== undefined && !existing.isFile()) return false;
    // Temp file + rename: a reader never sees a truncated document.
    const staging = `${path}.${randomUUID()}.tmp`;
    await writeFile(staging, `${JSON.stringify(dramaAdapterConfigDocument(skillRoot, python), null, 2)}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
    try {
      await rename(staging, path);
    } catch (error) {
      await unlink(staging).catch(() => undefined);
      throw error;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Every variable a bundled adapter reads. `oh_story_media_run` resolves each one through DSH's
 * credential service and hands it to the child: secrets because DSH scrubs them from the shell,
 * and the rest because a value saved only in DSH's store is not in the process environment.
 */
export const DRAMA_ADAPTER_CREDENTIALS: readonly string[] = [...new Set(DRAMA_ADAPTERS.flatMap((adapter) => [...adapter.requiredEnv, ...adapter.optionalEnv]))];

/** Presence in the launch environment only, for a Host without DSH's credential service. */
export function environmentSettingStates(env: NodeJS.ProcessEnv = process.env): Record<string, MediaSettingState> {
  const states: Record<string, MediaSettingState> = {};
  for (const name of DRAMA_ADAPTER_CREDENTIALS) {
    const secret = !visibleToAgentShell(name);
    states[name] = presentOnHost(name, env) ? { configured: true, source: "environment", secret } : { configured: false, secret };
  }
  return states;
}

/** Presence only: a variable counts as configured when it resolves to a non-empty value. */
export function dramaAdapterStatuses(states: Readonly<Record<string, MediaSettingState>> = environmentSettingStates()): DramaAdapterStatus[] {
  const configured = (name: string): boolean => states[name]?.configured === true;
  const shellBlind = (name: string): boolean => states[name]?.secret === true || states[name]?.source === "stored" || !visibleToAgentShell(name);
  return DRAMA_ADAPTERS.map((adapter) => {
    const missing = adapter.requiredEnv.filter((name) => !configured(name));
    missing.push(...adapter.optionalEnv.filter((name) => states[name]?.source !== undefined && !configured(name)));
    const hostOnly = adapter.requiredEnv.filter((name) => configured(name) && shellBlind(name));
    const descriptors = ADAPTER_OPTIONAL_ENV_NOTES[adapter.name];
    const optionalEnv = adapter.optionalEnv.map((name) => {
      const item = descriptors?.find((candidate) => candidate.name === name);
      return { name, label: item?.label ?? name, configured: configured(name), note: item?.note ?? "" };
    });
    return {
      name: adapter.name,
      label: adapter.label,
      modality: adapter.modality,
      requiredEnv: adapter.requiredEnv,
      configured: missing.length === 0,
      missing,
      hostOnly,
      optionalEnv
    };
  });
}

/** One line per adapter for Skill text: `gpt-image-2 (image: OPENAI_API_KEY)`. */
export function dramaAdapterSummary(): string {
  return DRAMA_ADAPTERS.map((adapter) => `${adapter.name} (${adapter.modality}: ${adapter.requiredEnv.join(" + ")})`).join(", ");
}
