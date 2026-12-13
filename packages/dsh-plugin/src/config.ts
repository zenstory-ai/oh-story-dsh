import type { Volatile } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import { assertTrustedWorkspaceAuthority } from "./workspace-request-trust.js";

/** DSH owns models, providers, presets, permissions, roots, runs, and sessions. */
export interface Config {
  readonly editorMaxBytes: number;
  readonly trustedHosts: string[];
  readonly welcomeGuide: Volatile<boolean>;
}

/** What a profile patch may write; omitted fields take the schema defaults. */
export interface ConfigInput {
  readonly editorMaxBytes?: number | null;
  readonly trustedHosts?: string[] | null;
  readonly welcomeGuide?: boolean | null;
}

/**
 * Attach an English and a Chinese description. The English text is the plain description DSH's
 * schema projection falls back to; the per-locale map feeds localized configuration forms.
 */
function described<S extends z>(schema: S, en: string, zh: string): S {
  return schema.description(en).i18n({ en: { $description: en }, zh: { $description: zh } }) as S;
}

export const Config: z<ConfigInput, Config> = z.object({
  editorMaxBytes: described(
    z.natural().min(65_536).max(8_388_608).default(2_097_152),
    "Largest text or project metadata file, in bytes, the workbenches read or save (64 KiB to 8 MiB). Larger files are refused and must be edited through the Agent or another editor.",
    "工作台可读取或保存的单个文本与项目元数据文件上限（字节，64 KiB 至 8 MiB）；超出的文件会被拒绝，需要通过 Agent 或其他编辑器修改。"
  ),
  trustedHosts: described(
    z.array(String).default([]),
    "Deprecated since 0.1.33 and ignored; it will be removed in the next release. Game previews and the workbench API both follow DSH's own client-connection trustedHosts: a preview link is bound to the Host DSH admitted when the workbench minted it. Entries must still be bare host or host:port authorities.",
    "自 0.1.33 起弃用且不再生效，下一版删除。游戏试玩预览与工作台接口都只认 DSH 自身连接配置（client-connection）里的 trustedHosts：试玩链接绑定生成它时 DSH 已放行的 Host。现有条目仍须是不带协议的 host 或 host:port。"
  ),
  welcomeGuide: described(
    z.boolean().default(true).volatile(),
    "Show the Oh Story welcome guide in blank Sessions. Takes effect immediately without restarting DSH.",
    "在空白会话中显示 Oh Story 使用引导；修改后立即生效，无需重启 DSH。"
  )
});

/** Read the live welcome-guide switch; an unmounted or legacy value keeps the guide on. */
export function readWelcomeGuideConfig(value: Volatile<boolean> | undefined): boolean {
  return value?.get() ?? true;
}

/** The warning a profile that still sets the deprecated `trustedHosts` gets at plugin load. */
export const TRUSTED_HOSTS_DEPRECATION =
  "the oh-story trustedHosts option is deprecated since 0.1.33 and ignored; list remote authorities in DSH's client-connection trustedHosts instead";

/**
 * Deprecated in 0.1.33: game-preview tokens are always bound to a Host DSH's Connection admitted,
 * so the list grants nothing. Entries are still validated, so a malformed profile fails as before,
 * and a non-empty list logs one warning. Remove with the option in the next release.
 */
export function checkDeprecatedTrustedHosts(entries: readonly string[], warn: (message: string) => void): void {
  for (const entry of entries) assertTrustedWorkspaceAuthority(entry);
  if (entries.length > 0) warn(TRUSTED_HOSTS_DEPRECATION);
}
