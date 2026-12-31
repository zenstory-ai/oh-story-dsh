import type { Volatile } from "@deepseek-ai/cordis";
import type { SyncedConfig } from "@deepseek-ai/dsh-client-config/types";
import z from "@deepseek-ai/schemastery";

/** DSH owns models, providers, presets, permissions, roots, runs, and sessions. */
export interface Config {
  readonly editorMaxBytes: Volatile<number>;
  readonly workspaceFileLimit: Volatile<number>;
  /** `null` when a profile patch sets it so. */
  readonly dramaAdapterConfig: Volatile<string | null | undefined>;
  readonly welcomeGuide: Volatile<boolean>;
}

/** The volatile fields as DSH delivers them to the browser entry's `apply`; each may read undefined. */
export type ClientConfig = SyncedConfig<Config>;

/** What a profile patch may write; omitted fields take the schema defaults. */
export interface ConfigInput {
  readonly editorMaxBytes?: number | null;
  readonly workspaceFileLimit?: number | null;
  readonly dramaAdapterConfig?: string | null;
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
    z.natural().min(65_536).max(8_388_608).default(2_097_152).volatile(),
    "Largest text or project metadata file, in bytes, the workbenches read or save (64 KiB to 8 MiB). Larger files are refused and must be edited through the Agent or another editor.",
    "工作台可读取或保存的单个文本与项目元数据文件上限（字节，64 KiB 至 8 MiB）；超出的文件会被拒绝，需要通过 Agent 或其他编辑器修改。"
  ),
  workspaceFileLimit: described(
    z.natural().min(1_000).max(30_000).default(10_000).volatile(),
    "Most creative files the workbenches list for one workspace (1,000 to 30,000). Raise it for a very long serial; a larger workspace takes longer to list.",
    "工作台为一个工作区列出的创作文件数上限（1000 至 30000）；特别长的连载可以调高，文件越多，每次列出越慢。"
  ),
  dramaAdapterConfig: described(
    // An absolute path in the form of any supported platform: it names commands that run with provider keys.
    z.string().pattern(/^(?:\/|[A-Za-z]:[\\/]|\\\\)/u).volatile(),
    "Absolute path of your own short-drama adapter config. It replaces the bundled adapters and OH_STORY_DRAMA_ADAPTER_CONFIG. Its commands run with your provider keys.",
    "自定义短剧适配器配置文件的绝对路径；填写后替代内置适配器和环境变量 OH_STORY_DRAMA_ADAPTER_CONFIG。其中的命令会带着供应商 Key 运行。"
  ),
  welcomeGuide: described(
    z.boolean().default(true).volatile(),
    "Show the Oh Story welcome guide in blank Sessions. Takes effect immediately without restarting DSH.",
    "在空白会话中显示 Oh Story 使用引导；修改后立即生效，无需重启 DSH。"
  )
});
