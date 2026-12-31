import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ClientConfig } from "../config.js";
import { copyText } from "./copy-text.js";
import { CREATIVE_STARTERS, IMPORT_STARTER, importChaptersStarter } from "./creative-starters.js";
import type { WorkbenchMode } from "./file-activity.js";
import { MediaServicesEntry } from "./media-services.js";
import { CloseIcon } from "./workbench-icons.js";
import { WorkbenchLimits } from "./workbench-limits.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { ZenStoryMark } from "./zenstory-mark.js";
import {
  readWelcomeGuidePreference,
  resolveWelcomeGuideEnabled,
  workbenchPreferenceStorage,
  writeWelcomeGuidePreference,
  type WelcomeGuideResolutionInput,
  type WorkbenchPreferenceStorage
} from "./workbench-presence.js";

/** DSH's settings form of this plugin's Host entry. */
export type WelcomeConfigForm = Pick<ConfigForm<{
  readonly welcomeGuide?: boolean;
  readonly workspaceFileLimit?: number;
  readonly editorMaxBytes?: number;
}>, "getSnapshot" | "subscribe" | "set">;

export interface WelcomeGuideSnapshot extends WelcomeGuideResolutionInput {
  /** The settings form is still loading, so whether the Host accepts writes is unknown. */
  readonly formLoading: boolean;
  readonly saving: boolean;
  readonly error: string | undefined;
}

const SAVE_FAILED = "未能保存欢迎引导设置，请稍后重试。";

/** Reads `welcomeGuide` from the config DSH delivers and writes it through DSH's settings form. */
export class WelcomeGuideController {
  private readonly listeners = new Set<() => void>();
  private form: WelcomeConfigForm | undefined;
  private snapshot: WelcomeGuideSnapshot;

  constructor(private readonly getStorage: () => WorkbenchPreferenceStorage | undefined = workbenchPreferenceStorage) {
    this.snapshot = {
      hostValue: undefined,
      writable: false,
      formLoading: false,
      optimisticValue: undefined,
      localPreference: readWelcomeGuidePreference(this.getStorage()),
      saving: false,
      error: undefined
    };
  }

  readonly getSnapshot = (): WelcomeGuideSnapshot => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private update(patch: Partial<WelcomeGuideSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  /** DSH's form for the plugin's settings, while connected. */
  get configForm(): WelcomeConfigForm | undefined { return this.form; }

  /** Follow the Host value. A delivered value also ends the optimistic one it confirms or overrules. */
  connectHost(config: Pick<ClientConfig["welcomeGuide"], "get" | "subscribe">): () => void {
    this.update({ hostValue: config.get() });
    return config.subscribe(() => { this.update({ hostValue: config.get(), optimisticValue: undefined }); });
  }

  connectForm(form: WelcomeConfigForm): () => void {
    this.form = form;
    const sync = (): void => {
      const { status, writable } = form.getSnapshot();
      this.update({ formLoading: status === "loading", writable: status === "ready" && writable });
    };
    sync();
    const unsubscribe = form.subscribe(sync);
    return () => {
      unsubscribe();
      this.form = undefined;
      this.update({ formLoading: false, writable: false });
    };
  }

  async setEnabled(enabled: boolean): Promise<boolean> {
    if (this.form !== undefined && this.snapshot.writable) {
      this.update({ optimisticValue: enabled, saving: true, error: undefined });
      let error: string | undefined;
      try {
        if (!await this.form.set("welcomeGuide", enabled)) error = SAVE_FAILED;
      } catch (reason: unknown) {
        error = reason instanceof Error ? reason.message : SAVE_FAILED;
      }
      // The Host accepts the write before it delivers the new value; until then the choice stays shown.
      const settled = error !== undefined || this.snapshot.hostValue === enabled;
      this.update({ saving: false, error, ...(settled ? { optimisticValue: undefined } : {}) });
      return error === undefined;
    }
    if (this.snapshot.hostValue === false) {
      this.update({ error: "DSH 的配置文件已固定关闭欢迎引导。" });
      return false;
    }
    writeWelcomeGuidePreference(this.getStorage(), enabled);
    this.update({ localPreference: enabled ? "open" : "closed", error: undefined });
    return true;
  }
}

export interface WelcomeStarterCard {
  readonly id: WorkbenchMode;
  readonly title: string;
  readonly subtitle: string;
}

export const WELCOME_STARTERS: readonly WelcomeStarterCard[] = [
  { id: "story", title: "写小说", subtitle: "从设定写到正文" },
  { id: "drama", title: "编短剧", subtitle: "从剧本做到成片" },
  { id: "game", title: "做互动游戏", subtitle: "把故事改成游戏" },
  { id: "video", title: "剪视频解说", subtitle: "给原片配上解说" }
];

type StarterId = WelcomeStarterCard["id"] | "import";

interface StarterProps {
  readonly onStartPrompt?: ((prompt: string) => boolean) | undefined;
  /** Calls back when the creator empties the Composer, or replaces the sentence `filled` into it. */
  readonly onDraftCleared?: ((cleared: (draft: string) => void, filled?: string) => () => void) | undefined;
  readonly looseChapters: number;
}

const filledHint = (prompt: string): string => prompt.endsWith("：") ? "已填入输入框，接着写完这句话再发送" : "已填入输入框，看过没问题再发送";

/** Fills the Composer. What became of it stays beside the button until the next one is pressed or that is no longer so. */
function useStarter({ onStartPrompt, onDraftCleared }: Pick<StarterProps, "onStartPrompt" | "onDraftCleared">) {
  const [feedback, setFeedback] = useState<{ readonly id: StarterId; readonly text: string; readonly filled?: string | undefined }>();
  useEffect(() => feedback === undefined ? undefined : onDraftCleared?.(() => { setFeedback(undefined); }, feedback.filled), [feedback, onDraftCleared]);
  const start = (id: StarterId, prompt: string): void => {
    if (onStartPrompt !== undefined) {
      setFeedback(onStartPrompt(prompt) ? { id, text: filledHint(prompt), filled: prompt } : { id, text: "输入框已有内容，清空后再点一次" });
      return;
    }
    void copyText(prompt).then((copied) => { setFeedback({ id, text: copied ? "已复制，粘贴到输入框即可" : `请输入：${prompt}` }); });
  };
  return { feedback, start, hint: onStartPrompt === undefined ? "复制到剪贴板" : "填入输入框" };
}

function ImportRow({ looseChapters, starter: { feedback, start, hint } }: { readonly looseChapters: number; readonly starter: ReturnType<typeof useStarter> }) {
  const found = looseChapters > 0;
  return <div className="oh-story-welcome-import" data-found={found || undefined}>
    <span>{found ? `这个文件夹里有 ${String(looseChapters)} 个章节文件，还没收进工作台` : "已经写了一部分？"}</span>
    <WorkbenchTooltip label={hint}><button
      type="button"
      onClick={() => { start("import", found ? importChaptersStarter(looseChapters) : IMPORT_STARTER); }}
    >{found ? "让 AI 接管" : "接着写已有的稿子"}</button></WorkbenchTooltip>
    {feedback?.id === "import" && <span data-feedback role="status">{feedback.text}</span>}
  </div>;
}

/** The way in for loose chapters where the creator has closed the welcome card. */
export function LooseChaptersOffer({ looseChapters, ...composer }: StarterProps) {
  const starter = useStarter(composer);
  return <div className="oh-story-welcome-offer"><ImportRow looseChapters={looseChapters} starter={starter} /></div>;
}

/** The four directions, and a way in for a creator who already has a manuscript. */
function WelcomeStarters({ looseChapters, ...composer }: StarterProps) {
  const starter = useStarter(composer);
  const { feedback, start, hint } = starter;
  const found = looseChapters > 0;
  const importRow = <ImportRow looseChapters={looseChapters} starter={starter} />;
  return <>
    {found && importRow}
    <div className="oh-story-welcome-starters" role="group" aria-label="快速开始创作">
      {WELCOME_STARTERS.map((card) => (
        <WorkbenchTooltip key={card.id} label={hint}>
          <button
            type="button"
            className="oh-story-welcome-starter"
            data-mode={card.id}
            onClick={() => { start(card.id, CREATIVE_STARTERS[card.id]); }}
          >
            <strong>{card.title}</strong>
            {feedback?.id === card.id ? <span data-feedback role="status">{feedback.text}</span> : <span>{card.subtitle}</span>}
          </button>
        </WorkbenchTooltip>
      ))}
    </div>
    {!found && importRow}
  </>;
}

function DismissButton({ dismissing, onDismiss }: { readonly dismissing: boolean; readonly onDismiss: () => void }) {
  return <WorkbenchTooltip label={dismissing ? "关闭中…" : "不再显示欢迎引导"}>
    <button type="button" className="oh-story-welcome-dismiss" aria-label="不再显示欢迎引导" disabled={dismissing} onClick={onDismiss}><CloseIcon /></button>
  </WorkbenchTooltip>;
}

/** How to reach the workbench from a DSH that has no creative work open yet. */
export function WelcomeGuide({
  onDismiss,
  dismissing = false,
  error,
  onStartPrompt,
  onDraftCleared,
  compact = false,
  compactPrompt,
  looseChapters = 0,
  onToggleCompact
}: {
  readonly onDismiss?: (() => void) | undefined;
  readonly dismissing?: boolean | undefined;
  readonly error?: string | undefined;
  readonly onStartPrompt?: StarterProps["onStartPrompt"];
  readonly onDraftCleared?: StarterProps["onDraftCleared"];
  readonly compact?: boolean | undefined;
  readonly compactPrompt?: string | undefined;
  /** Chapter files lying in the root of the Session's workspace. */
  readonly looseChapters?: number | undefined;
  readonly onToggleCompact?: ((compact: boolean) => void) | undefined;
} = {}) {
  if (compact) {
    return <section className="oh-story-welcome" data-compact="true" aria-label="Oh Story 使用引导">
      <div className="oh-story-welcome-header">
        <div className="oh-story-welcome-compact-copy">
          <h2><ZenStoryMark size={18} /><span>Oh Story 创作工作台</span></h2>
          {compactPrompt !== undefined && <span className="oh-story-welcome-compact-status">{filledHint(compactPrompt)}</span>}
        </div>
        <div className="oh-story-welcome-compact-actions">
          {onToggleCompact !== undefined && <button
            type="button"
            className="oh-story-welcome-expand"
            onClick={() => { onToggleCompact(false); }}
          >展开引导</button>}
          {onDismiss !== undefined && <DismissButton dismissing={dismissing} onDismiss={onDismiss} />}
        </div>
      </div>
      {error !== undefined && <p className="oh-story-plugin-config-error" role="alert">{error}</p>}
    </section>;
  }
  return <section className="oh-story-welcome" aria-label="Oh Story 使用引导">
    <div className="oh-story-welcome-header">
      <h2><ZenStoryMark size={20} /><span>Oh Story 创作工作台</span></h2>
      {onDismiss !== undefined && <DismissButton dismissing={dismissing} onDismiss={onDismiss} />}
    </div>
    {error !== undefined && <p className="oh-story-plugin-config-error" role="alert">{error}</p>}
    <p>选一个方向开始，或直接说说想写什么。</p>
    <WelcomeStarters onStartPrompt={onStartPrompt} onDraftCleared={onDraftCleared} looseChapters={looseChapters} />
    <details className="oh-story-welcome-details">
      <summary>使用说明</summary>
      <ol>
        <li>直接开写：不选文件夹也能开始，作品会自动保存在 DSH 的默认工作区。</li>
        <li>打开已有作品：点左侧「工作区」旁的「添加工作区」，选中作品所在的文件夹。里面有「正文」「大纲」「设定」这类文件夹时，工作台会自动展开；章节文件散放着的，先让 AI 接管。</li>
        <li>配置模型：输入框右下角显示模型名，就可以开始对话；只浏览和编辑已有稿件，不需要 API 密钥。</li>
        <li>会话模式：如果输入框旁有会话模式可选，用默认的就行；聊天模式不能读写文件，写不了作品。</li>
        <li>重新打开引导：关闭后可在「插件 → Oh Story 创作工作台」里再打开。</li>
      </ol>
    </details>
  </section>;
}

export function OhStoryPluginConfig({
  view = "page",
  controller
}: {
  readonly view?: "summary" | "page" | undefined;
  readonly controller: WelcomeGuideController;
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const enabled = resolveWelcomeGuideEnabled(snapshot);
  if (view === "summary") {
    return <span>{enabled ? "空白会话欢迎引导：已开启" : "空白会话欢迎引导：已关闭"}</span>;
  }
  const lockedByHost = !snapshot.writable && snapshot.hostValue === false;
  const disabled = snapshot.saving || snapshot.formLoading || lockedByHost;
  return <div className="oh-story-plugin-config">
    <div className="oh-story-plugin-config-row">
      <div className="oh-story-plugin-config-copy">
        <strong>空白会话欢迎引导</strong>
        <span>{lockedByHost
          ? "DSH 的配置文件已固定关闭欢迎引导，这里不能修改。"
          : "在还没有作品文件的空白会话里显示入门引导。关闭后空白会话不再显示引导卡，已有作品目录仍照常打开创作工作台。"}</span>
      </div>
      <button
        type="button"
        role="switch"
        className="oh-story-plugin-switch"
        aria-label="空白会话欢迎引导"
        aria-checked={enabled}
        disabled={disabled}
        onClick={() => { void controller.setEnabled(!enabled); }}
      ><i aria-hidden /></button>
    </div>
    {snapshot.error !== undefined && <p className="oh-story-plugin-config-error" role="alert">{snapshot.error}</p>}
    {controller.configForm !== undefined && <WorkbenchLimits form={controller.configForm} />}
    <MediaServicesEntry />
  </div>;
}
