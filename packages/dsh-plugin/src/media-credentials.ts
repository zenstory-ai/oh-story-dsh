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
import type { CredentialInfo, CredentialProvider, CredentialRef } from "@deepseek-ai/dsh-credentials";
import { visibleToAgentShell } from "./credential-env.js";
import { DRAMA_ADAPTER_CREDENTIALS } from "./drama-adapters.js";

/** Video Recap variables the workbench reports: cloud TTS (`tts.py`) and remote ASR (`transcribe.py`). */
export const TTS_SETTINGS = [
  "FISH_API_KEY",
  "FISH_AUDIO_API_KEY",
  "OPENAI_API_KEY",
  "TTS_API_URL",
  "INDEX_TTS_ENDPOINT",
  "INDEX_TTS_VOICE"
] as const;
export const ASR_SETTINGS = ["ASR_API_URL", "ASR_API_KEY"] as const;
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
  /** Absent while unconfigured. */
  readonly source?: MediaSettingSource;
  /** True for names DSH scrubs from the Agent's shell (`*KEY*`, `*SECRET*`, `*TOKEN*`, `*PASSWORD*`). */
  readonly secret: boolean;
}

export interface MediaSettings {
  /** True when DSH's credential service is mounted, so the workbench can save values. */
  readonly writable: boolean;
  readonly states: Readonly<Record<string, MediaSettingState>>;
  /** Current value of one allowlisted name, for a child process only. */
  readonly resolve: (name: string) => Promise<string | undefined>;
}

/** The value as the bundled scripts would see it: empty counts as absent. */
function present(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value;
}

function credentials(ctx: Context | undefined): CredentialProvider | undefined {
  try {
    return ctx?.get("credentials");
  } catch {
    return undefined;
  }
}

function sourceOf(info: CredentialInfo): MediaSettingSource {
  return info.source === "file" ? "stored" : "environment";
}

/**
 * Read the named settings once for one request. With a credential service the service is
 * authoritative, as `resolveCredentialRef` makes it for DSH's own adapters; otherwise the launch
 * environment answers.
 */
export async function readMediaSettings(
  ctx: Context | undefined,
  names: readonly string[] = MEDIA_SETTING_NAMES,
  env: NodeJS.ProcessEnv = process.env
): Promise<MediaSettings> {
  const service = credentials(ctx);
  const states: Record<string, MediaSettingState> = {};
  await Promise.all(names.map(async (name) => {
    checkedName(name);
    const secret = !visibleToAgentShell(name);
    if (service === undefined) {
      states[name] = present(env[name]) === undefined ? { configured: false, secret } : { configured: true, source: "environment", secret };
      return;
    }
    const info = await service.describe(name as CredentialRef);
    states[name] = info.configured ? { configured: true, source: sourceOf(info), secret } : { configured: false, secret };
  }));
  return {
    writable: service !== undefined,
    states,
    async resolve(name) {
      if (!names.includes(name)) throw new MediaSettingError(400, "media-setting-unknown", "该配置项不在本次检查范围内。");
      if (service === undefined) return present(env[name]);
      return present((await service.resolve(name as CredentialRef))?.value);
    }
  };
}

/** Resolve the named values for one child process; unset names are left out. */
export async function resolveMediaSettings(
  ctx: Context | undefined,
  names: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): Promise<Record<string, string>> {
  const service = credentials(ctx);
  const values = await Promise.all(names.map(async (name) => {
    checkedName(name);
    const value = service === undefined ? present(env[name]) : present((await service.resolve(name as CredentialRef))?.value);
    return value === undefined ? [] : [[name, value] as const];
  }));
  return Object.fromEntries(values.flat());
}

export class MediaSettingError extends Error {
  constructor(readonly status: 400 | 409, readonly code: string, message: string) {
    super(message);
  }
}

function checkedName(name: unknown): string {
  if (typeof name !== "string" || !MEDIA_SETTING_NAMES.includes(name)) {
    throw new MediaSettingError(400, "media-setting-unknown", "只能设置工作台列出的媒体配置项。");
  }
  return name;
}

function requireService(ctx: Context | undefined): CredentialProvider {
  const service = credentials(ctx);
  if (service === undefined) {
    throw new MediaSettingError(409, "credentials-unavailable", "当前 DSH 没有加载凭据存储，无法在工作台保存；请在启动 DSH 前设置环境变量。");
  }
  return service;
}

/** Save one allowlisted value in DSH's credential store. */
export async function saveMediaSetting(ctx: Context | undefined, name: unknown, value: unknown): Promise<void> {
  const ref = checkedName(name);
  if (typeof value !== "string") throw new MediaSettingError(400, "media-setting-invalid", "值必须是字符串。");
  const trimmed = value.trim();
  if (trimmed === "") throw new MediaSettingError(400, "media-setting-invalid", "值不能为空；要清除请用「移除」。");
  if (value.length > MAX_VALUE_LENGTH || /\p{Cc}/u.test(value)) {
    throw new MediaSettingError(400, "media-setting-invalid", "值包含换行或控制字符，或长度超过 4096。");
  }
  await requireService(ctx).set(ref as CredentialRef, trimmed);
}

/** Remove one allowlisted value from DSH's credential store; an environment value then applies again. */
export async function removeMediaSetting(ctx: Context | undefined, name: unknown): Promise<void> {
  const ref = checkedName(name);
  await requireService(ctx).unset(ref as CredentialRef);
}
