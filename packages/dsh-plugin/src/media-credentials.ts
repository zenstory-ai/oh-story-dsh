/**
 * Media provider credentials and settings (keys, model names, endpoints) through DSH's credential
 * seam (`@deepseek-ai/dsh-credentials`, DSH 0.3.0).
 *
 * The bundled media scripts read plain environment variables (`ARK_API_KEY`, `SEEDANCE_MODEL`, …).
 * DSH's credential service resolves exactly that namespace — a reference is an environment-variable
 * name — layering the harness-home store (`source: "file"`) above the launch environment
 * (`"env"`) and the project and home `.env` files (`dsh-credentials-local`). Resolving through it
 * means a value saved in DSH (from the workbench or from DSH's own model settings under the same
 * name) applies to the next run without a restart, and an exported variable keeps working.
 *
 * When no credential service is mounted the launch environment is the only source, as before.
 * Values never leave the Host: reads report presence and source, and the browser can only write
 * or remove the allowlisted names below.
 */
import type { Context } from "@deepseek-ai/cordis";
import type { CredentialProvider, CredentialRef } from "@deepseek-ai/dsh-credentials";
import type { LaunchEnvironmentSnapshot, LaunchEnvironmentSource } from "@deepseek-ai/dsh-launch-environment";
import { visibleToAgentShell } from "./credential-env.js";
import { DRAMA_ADAPTER_CREDENTIALS, DRAMA_ADAPTER_CONFIG_ENV } from "./drama-adapters.js";
import type { HostText } from "./host-text.js";

/** Video Recap variables the workbench reports: cloud TTS (`tts.py`) and remote ASR (`transcribe.py`). */
export const TTS_SETTINGS = [
  "FISH_API_KEY",
  "FISH_AUDIO_API_KEY",
  "FISH_MODEL",
  "FISH_TTS_MODEL",
  "FISH_VOICE_ID",
  "FISH_TTS_URL",
  "OPENAI_API_KEY",
  "TTS_API_URL",
  "TTS_MODEL",
  "INDEX_TTS_ENDPOINT",
  "INDEX_TTS_VOICE"
] as const;
export const ASR_SETTINGS = ["ASR_API_URL", "ASR_API_KEY", "ASR_MODEL"] as const;
export const VIDEO_RECAP_SETTINGS = [...TTS_SETTINGS, ...ASR_SETTINGS];

/** Every name the workbench may read, write or remove; anything else is refused. */
export const MEDIA_SETTING_NAMES: readonly string[] = [...new Set([
  ...DRAMA_ADAPTER_CREDENTIALS,
  ...VIDEO_RECAP_SETTINGS
])];

const MAX_VALUE_LENGTH = 4_096;

/** Where a configured value comes from: saved in DSH's store, or an environment layer. */
export type MediaSettingSource = "stored" | "environment";

export interface MediaSettingState {
  readonly configured: boolean;
  /** An unusable endpoint retains its source so a saved override can still be removed. */
  readonly source?: MediaSettingSource;
  /** True for names DSH scrubs from the Agent's shell (`*KEY*`, `*SECRET*`, `*TOKEN*`, `*PASSWORD*`). */
  readonly secret: boolean;
}

export interface MediaSettings {
  /** True if any requested setting can be edited. */
  readonly writable: boolean;
  readonly readOnly?: readonly string[];
  readonly states: Readonly<Record<string, MediaSettingState>>;
  /** Current value of one allowlisted name, for a child process only. */
  readonly resolve: (name: string) => Promise<string | undefined>;
}

/** The value as the bundled scripts would see it: empty counts as absent. */
function present(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value;
}

/** Do not disclose provider exceptions or switch accounts when a lookup fails. */
async function readCredential<T>(read: () => T | Promise<T>): Promise<T> {
  try {
    return await read();
  } catch {
    throw new MediaSettingError(500, "media-setting-read-failed", { en: "Could not read DSH's media settings. Check the credential service.", zh: "无法读取 DSH 媒体配置，请检查凭据服务。" });
  }
}

// The DSH subprocess inherits ordinary environment variables even if omitted from its explicit env.
// Never let the project choose where a credential from outside that project will be sent.
const ENDPOINT_KEYS: Readonly<Record<string, readonly string[]>> = {
  OPENAI_BASE_URL: ["OPENAI_API_KEY"],
  SEEDANCE_BASE_URL: ["ARK_API_KEY"],
  MINIMAX_BASE_URL: ["MINIMAX_API_KEY"],
  MINIMAX_VIDEO_BASE_URL: ["MINIMAX_API_KEY"],
  FISH_TTS_URL: ["FISH_API_KEY", "FISH_AUDIO_API_KEY"],
  TTS_API_URL: ["OPENAI_API_KEY"],
  ASR_API_URL: ["ASR_API_KEY"],
  INDEX_TTS_ENDPOINT: []
};

function validValue(value: string): boolean {
  return value.length <= MAX_VALUE_LENGTH && !/\p{Cc}/u.test(value);
}

function validEndpoint(name: string, value: string): boolean {
  if (!validValue(value)) return false;
  if (!/^https?:\/\/[^/?#]+/iu.test(value) || /[\s\\]/u.test(value) || /^https?:\/\/[^/?#]*@/iu.test(value)) return false;
  try {
    const url = new URL(value);
    return url.hostname !== "" && (!name.endsWith("_BASE_URL") || (url.protocol === "https:" && !/[?#]/u.test(value)));
  } catch {
    return false;
  }
}

function untrustedEndpoint(name: string, sources: Map<string, string | undefined>): boolean {
  return sources.get(name) === PROJECT_LAYER && ENDPOINT_KEYS[name]!.some((key) => sources.has(key) && sources.get(key) !== PROJECT_LAYER);
}

const PROJECT_LAYER: LaunchEnvironmentSource = "project-env";
const TRUSTED_LAYERS: readonly LaunchEnvironmentSource[] = ["process", "user-env"];

/** The layer that supplied a variable. One this plugin does not know counts as the project's, so it is refused. */
function launchLayer(launch: LaunchEnvironmentSnapshot | undefined, name: string): LaunchEnvironmentSource | undefined {
  const source = launch?.get(name)?.source;
  return source === undefined || TRUSTED_LAYERS.includes(source) ? source : PROJECT_LAYER;
}

async function launchSource(ctx: Context | undefined, name: string) {
  return readCredential(() => launchLayer(ctx?.get("launchEnvironment"), name));
}

/** Whether the project's `.env` names the adapter config. The plugin's own setting cannot come from a project. */
export async function projectAdapterConfig(ctx: Context | undefined, env: NodeJS.ProcessEnv): Promise<boolean> {
  return Boolean(env[DRAMA_ADAPTER_CONFIG_ENV]) && await launchSource(ctx, DRAMA_ADAPTER_CONFIG_ENV) === PROJECT_LAYER;
}

/** Remove project-supplied interpreter hooks and other ambient overrides before injecting allowlisted values. */
export async function mediaChildEnv(ctx: Context | undefined, env: NodeJS.ProcessEnv, values: Record<string, string>): Promise<NodeJS.ProcessEnv> {
  return readCredential(() => {
    const launch = ctx?.get("launchEnvironment");
    const child: NodeJS.ProcessEnv = {};
    for (const name of Object.keys(env)) {
      if (launchLayer(launch, name) === PROJECT_LAYER) child[name] = undefined;
    }
    return { ...child, ...values };
  });
}

async function resolveOne(service: CredentialProvider | undefined, name: string, env: NodeJS.ProcessEnv) {
  return service === undefined ? { value: env[name], source: undefined }
    : readCredential(() => service.resolve(name as CredentialRef));
}

/** Describe keys without resolving them. Only endpoints need their actual value for validation. */
export async function readMediaSettings(
  ctx: Context | undefined,
  names: readonly string[] = MEDIA_SETTING_NAMES,
  env: NodeJS.ProcessEnv = process.env
): Promise<MediaSettings> {
  const service = await readCredential(() => ctx?.get("credentials"));
  const states: Record<string, MediaSettingState> = {};
  const readOnly: string[] = [];
  const sources = new Map<string, string | undefined>();
  const resolve = async (name: string) => {
    if (!names.includes(name)) throw new MediaSettingError(400, "media-setting-unknown", { en: "This setting is not part of this check.", zh: "该配置项不在本次检查范围内。" });
    return present((await resolveOne(service, name, env))?.value);
  };
  await Promise.all(names.map(async (name) => {
    checkedName(name);
    const secret = !visibleToAgentShell(name);
    const info = service === undefined ? undefined : await readCredential(() => service.describe(name as CredentialRef));
    if (info?.writable === false) readOnly.push(name);
    const configured = info?.configured ?? (present(env[name]) !== undefined);
    if (configured) sources.set(name, info?.source ?? await launchSource(ctx, name));
    states[name] = configured ? { configured, source: info?.source === "file" ? "stored" : "environment", secret } : { configured, secret };
  }));
  // A single-field write response also needs the associated key sources to classify a fallback URL.
  for (const name of names) {
    if (sources.get(name) !== PROJECT_LAYER) continue;
    for (const key of ENDPOINT_KEYS[name] ?? []) {
      if (names.includes(key)) continue;
      const info = service === undefined ? undefined : await readCredential(() => service.describe(key as CredentialRef));
      if (info?.configured ?? (present(env[key]) !== undefined)) sources.set(key, info?.source ?? await launchSource(ctx, key));
    }
  }
  for (const name of names) {
    if (sources.has(name) && ENDPOINT_KEYS[name] && (untrustedEndpoint(name, sources) || !validEndpoint(name, await resolve(name) ?? ""))) {
      states[name] = { ...states[name]!, configured: false };
    }
  }
  return { writable: service !== undefined && readOnly.length < names.length, ...(readOnly.length ? { readOnly } : {}), states, resolve };
}

/** Resolve each value and its source together for this run, independent of cached preflight results. */
export async function resolveMediaSettings(
  ctx: Context | undefined,
  names: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  mode?: "drama" | "tts-auto"
): Promise<Record<string, string>> {
  const service = await readCredential(() => ctx?.get("credentials"));
  const sources = new Map<string, string | undefined>();
  const values: Record<string, string> = {};
  await Promise.all(names.map(async (name) => {
    checkedName(name);
    const entry = await resolveOne(service, name, env);
    const value = present(entry?.value);
    if (value !== undefined) {
      if (!ENDPOINT_KEYS[name] && !validValue(value)) {
        throw new MediaSettingError(400, "media-setting-invalid", { en: `Check ${name}: it is too long or contains control characters.`, zh: `请检查 ${name} 的长度或控制字符。` });
      }
      values[name] = value;
      sources.set(name, entry?.source ?? await launchSource(ctx, name));
    } else if (ENDPOINT_KEYS[name] && present(env[name]) !== undefined) {
      // Even a provider returning no override cannot remove a URL inherited by the subprocess.
      sources.set(name, await launchSource(ctx, name));
    }
  }));
  // Mirror tts.py's auto-selection before excluding unusable destinations. Never silently switch
  // an invalid selected engine to a different (possibly paid) provider.
  const autoEndpoint = values.FISH_API_KEY || values.FISH_AUDIO_API_KEY ? "FISH_TTS_URL"
    : values.INDEX_TTS_ENDPOINT ? "INDEX_TTS_ENDPOINT" : values.OPENAI_API_KEY ? "TTS_API_URL" : undefined;
  for (const name of sources.keys()) {
    if (!ENDPOINT_KEYS[name]) continue;
    const untrusted = untrustedEndpoint(name, sources);
    if (!untrusted && validEndpoint(name, values[name] ?? env[name] ?? "")) continue;
    if (mode === "drama" || (mode === "tts-auto" && name !== autoEndpoint)) {
      // A batch can include other providers. An explicit empty override makes _base_url reject
      // this adapter without inheriting a project URL or falling back to the public default.
      values[name] = "";
      for (const key of ENDPOINT_KEYS[name]) {
        // MiniMax has two independently selectable endpoints sharing one key.
        if (key !== "MINIMAX_API_KEY") delete values[key];
      }
      continue;
    }
    if (untrusted) {
      throw new MediaSettingError(409, "media-setting-untrusted", { en: `Save a trusted ${name} in the workbench. The host's key cannot be sent to an address set in the project's .env.`, zh: `请在工作台保存可信的 ${name}，不能将宿主 Key 发往项目 .env 指定的地址。` });
    }
    throw new MediaSettingError(400, "media-setting-invalid", { en: `Check the service address in ${name}.`, zh: `请检查 ${name} 的服务地址。` });
  }
  return values;
}

export class MediaSettingError extends Error {
  constructor(readonly status: 400 | 409 | 500, readonly code: string, readonly text: HostText) {
    super(text.zh);
  }
}

function checkedName(name: unknown): CredentialRef {
  if (typeof name !== "string" || !MEDIA_SETTING_NAMES.includes(name)) {
    throw new MediaSettingError(400, "media-setting-unknown", { en: "Only the media settings listed in the workbench can be set.", zh: "只能设置工作台列出的媒体配置项。" });
  }
  return name as CredentialRef;
}

async function requireService(ctx: Context | undefined, ref: CredentialRef): Promise<CredentialProvider> {
  const service = await readCredential(() => ctx?.get("credentials"));
  if (service === undefined) {
    throw new MediaSettingError(409, "credentials-unavailable", { en: "This DSH has no credential store, so nothing can be saved in the workbench. Set environment variables before starting DSH.", zh: "当前 DSH 没有加载凭据存储，无法在工作台保存；请在启动 DSH 前设置环境变量。" });
  }
  if (!(await readCredential(() => service.describe(ref))).writable) {
    throw new MediaSettingError(409, "media-setting-read-only", { en: "This DSH's credential service does not allow changing this setting.", zh: "当前 DSH 凭据服务不允许修改此项。" });
  }
  return service;
}

/** Save one allowlisted value in DSH's credential store. */
export async function saveMediaSetting(ctx: Context | undefined, name: unknown, value: unknown): Promise<void> {
  const ref = checkedName(name);
  if (typeof value !== "string") throw new MediaSettingError(400, "media-setting-invalid", { en: "The value must be a string.", zh: "值必须是字符串。" });
  const trimmed = value.trim();
  if (trimmed === "") throw new MediaSettingError(400, "media-setting-invalid", { en: "The value cannot be empty. To clear it, use \"Remove\".", zh: "值不能为空；要清除请用「移除」。" });
  if (!validValue(value)) {
    throw new MediaSettingError(400, "media-setting-invalid", { en: "The value contains line breaks or control characters, or is longer than 4096 characters.", zh: "值包含换行或控制字符，或长度超过 4096。" });
  }
  if (ENDPOINT_KEYS[ref] && !validEndpoint(ref, trimmed)) {
    throw new MediaSettingError(400, "media-setting-invalid", { en: "Enter a valid service address without a user name or password. Short drama services need an HTTPS address without query parameters or a fragment.", zh: "请输入不含用户名和密码的有效服务地址，短剧接口须使用不带查询参数或片段的 HTTPS 地址。" });
  }
  const service = await requireService(ctx, ref);
  await service.set(ref, trimmed);
}

/** Remove one allowlisted value from DSH's credential store; an environment value then applies again. */
export async function removeMediaSetting(ctx: Context | undefined, name: unknown): Promise<void> {
  const ref = checkedName(name);
  const service = await requireService(ctx, ref);
  await service.unset(ref);
}
