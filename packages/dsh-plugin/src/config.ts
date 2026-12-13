import type { Volatile } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";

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
    "Extra Host authorities (host or host:port, without a scheme) trusted to load game preview files when a preview link is not bound to the requesting Host. Loopback names and the DSH bind address are always trusted; the workbench API follows DSH's own connection trustedHosts instead. Each entry lets pages addressed to that name read the playable builds in your workspaces, so list only names that reach this DSH server and that you control.",
    "额外信任的 Host（只写 host 或 host:port，不带协议）：试玩预览链接未绑定当前 Host 时，只有这些地址能加载游戏试玩文件。回环地址与 DSH 监听地址始终受信任；工作台接口沿用 DSH 自身连接配置里的 trustedHosts。每加一项，以该地址访问的页面就能读取工作区中的试玩构建，只填写指向这台 DSH 服务、且由你控制的域名或地址。"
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
