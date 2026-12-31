import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CloseIcon } from "./workbench-icons.js";
import { WorkbenchLimits } from "./workbench-limits.js";
import { ohStoryEndpointUrl } from "./workbench-ui.js";
import { ZenStoryMark } from "./zenstory-mark.js";
import {
  readWelcomeGuidePreference,
  resolveWelcomeGuideEnabled,
  workbenchPreferenceStorage,
  writeWelcomeGuidePreference,
  type WelcomeConfigFormStatus,
  type WorkbenchPreference,
  type WorkbenchPreferenceStorage
} from "./workbench-presence.js";

interface WelcomeConfigFormSnapshot {
  readonly status: "loading" | "ready" | "unavailable";
  readonly value?: {
    readonly welcomeGuide?: boolean | undefined;
    readonly workspaceFileLimit?: number | undefined;
    readonly editorMaxBytes?: number | undefined;
  } | undefined;
  readonly writable: boolean;
}

export interface WelcomeConfigForm {
  getSnapshot(): WelcomeConfigFormSnapshot;
  subscribe(listener: () => void): () => void;
  set(field: "welcomeGuide" | "workspaceFileLimit" | "editorMaxBytes", value: boolean | number): Promise<boolean>;
}

export interface WelcomeGuideSnapshot {
  readonly formStatus: WelcomeConfigFormStatus;
  readonly hostValue: boolean | undefined;
  readonly writable: boolean;
  readonly fallbackHostValue: boolean | undefined;
  readonly optimisticValue: boolean | undefined;
  readonly localPreference: WorkbenchPreference | undefined;
  readonly saving: boolean;
  readonly error: string | undefined;
}

async function fetchWelcomeGuideConfig(): Promise<boolean> {
  const response = await fetch(ohStoryEndpointUrl("config"));
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
  const payload = await response.json() as { readonly welcomeGuide?: unknown };
  return payload.welcomeGuide !== false;
}

export class WelcomeGuideController {
  private readonly listeners = new Set<() => void>();
  private form: WelcomeConfigForm | undefined;
  private fallbackProbe: Promise<void> | undefined;
  private snapshot: WelcomeGuideSnapshot;

  constructor(private readonly getStorage: () => WorkbenchPreferenceStorage | undefined = workbenchPreferenceStorage) {
    this.snapshot = {
      formStatus: "absent",
      hostValue: undefined,
      writable: false,
      fallbackHostValue: undefined,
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

  connectForm(form: WelcomeConfigForm): () => void {
    this.form = form;
    const sync = (): void => {
      const next = form.getSnapshot();
      this.update({
        formStatus: next.status,
        hostValue: next.value?.welcomeGuide,
        writable: next.writable
      });
    };
    sync();
    const unsubscribe = form.subscribe(sync);
    return () => {
      unsubscribe();
      if (this.form === form) {
        this.form = undefined;
        this.update({ formStatus: "absent", hostValue: undefined, writable: false });
      }
    };
  }

  ensureFallbackHostConfig(load: () => Promise<boolean> = fetchWelcomeGuideConfig): void {
    const { formStatus, hostValue, fallbackHostValue } = this.snapshot;
    if ((formStatus !== "absent" && formStatus !== "unavailable") || hostValue !== undefined || fallbackHostValue !== undefined) return;
    if (this.fallbackProbe !== undefined) return;
    this.fallbackProbe = load()
      .then((enabled) => {
        this.update({ fallbackHostValue: enabled });
      })
      .catch(() => {
        // Leave fallbackHostValue undefined on transient failure; workspace payload or retry can resolve it.
      })
      .finally(() => {
        this.fallbackProbe = undefined;
      });
  }

  async setEnabled(enabled: boolean): Promise<boolean> {
    const current = this.snapshot;
    const form = this.form;
    if (form !== undefined && current.formStatus === "ready" && current.writable) {
      this.update({ optimisticValue: enabled, saving: true, error: undefined });
      try {
        const accepted = await form.set("welcomeGuide", enabled);
        const latest = form.getSnapshot();
        this.update({
          formStatus: latest.status,
          hostValue: latest.value?.welcomeGuide,
          writable: latest.writable,
          optimisticValue: undefined,
          saving: false,
          error: accepted ? undefined : "未能保存欢迎引导设置，请稍后重试。"
        });
        return accepted;
      } catch (reason: unknown) {
        const latest = form.getSnapshot();
        this.update({
          formStatus: latest.status,
          hostValue: latest.value?.welcomeGuide,
          writable: latest.writable,
          optimisticValue: undefined,
          saving: false,
          error: reason instanceof Error ? reason.message : "未能保存欢迎引导设置，请稍后重试。"
        });
        return false;
      }
    }
    if (current.hostValue === false || current.fallbackHostValue === false) {
      this.update({ error: "当前宿主配置已固定关闭欢迎引导。" });
      return false;
    }
    const preference: WorkbenchPreference = enabled ? "open" : "closed";
    writeWelcomeGuidePreference(this.getStorage(), enabled);
    this.update({ localPreference: preference, optimisticValue: undefined, error: undefined });
    return true;
  }
}

export interface WelcomeStarterCard {
  readonly id: "story" | "drama" | "game" | "video";
  readonly title: string;
  readonly subtitle: string;
  readonly prompt: string;
}

export const WELCOME_STARTERS: readonly WelcomeStarterCard[] = [
  { id: "story", title: "写小说", subtitle: "从设定、大纲到长短篇正文连载", prompt: "/story" },
  { id: "drama", title: "编短剧", subtitle: "写剧本、拆视觉分镜并生成素材成片", prompt: "/short-drama" },
  { id: "game", title: "做互动游戏", subtitle: "把故事改编为可试玩的互动小说游戏", prompt: "/novel-to-game quick" },
  { id: "video", title: "剪视频解说", subtitle: "梳理原片故事主线、配解说与字幕成片", prompt: "/video-recap" }
];

function WelcomeStarterGrid({ onStartPrompt }: { readonly onStartPrompt?: ((prompt: string) => boolean) | undefined }) {
  const [feedback, setFeedback] = useState<{ readonly id: WelcomeStarterCard["id"]; readonly text: string }>();
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => { clearTimeout(timerRef.current); }, []);

  const flash = (id: WelcomeStarterCard["id"], text: string): void => {
    clearTimeout(timerRef.current);
    setFeedback({ id, text });
    timerRef.current = setTimeout(() => { setFeedback(undefined); }, 1800);
  };

  const handleSelect = (card: WelcomeStarterCard): void => {
    if (onStartPrompt !== undefined) {
      const filled = onStartPrompt(card.prompt);
      if (filled) {
        flash(card.id, "已填入输入框");
        return;
      }
      flash(card.id, "输入框已有内容，清空后再点一次");
      return;
    }
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (clipboard !== undefined && typeof clipboard.writeText === "function") {
      void clipboard.writeText(card.prompt)
        .then(() => { flash(card.id, "已复制，粘贴到输入框即可"); })
        .catch(() => { flash(card.id, `请输入 ${card.prompt}`); });
      return;
    }
    flash(card.id, `请输入 ${card.prompt}`);
  };

  return <div className="oh-story-welcome-starters" role="group" aria-label="快速开始创作">
    {WELCOME_STARTERS.map((card) => (
      <button
        key={card.id}
        type="button"
        className="oh-story-welcome-starter"
        data-mode={card.id}
        title={onStartPrompt === undefined ? "复制到剪贴板" : "填入输入框"}
        onClick={() => { handleSelect(card); }}
      >
        <strong>{card.title}</strong>
        {feedback?.id === card.id ? <span data-feedback role="status">{feedback.text}</span> : <span>{card.subtitle}</span>}
      </button>
    ))}
  </div>;
}

/** How to reach the workbench from a DSH that has no creative work open yet. */
export function WelcomeGuide({
  onDismiss,
  dismissing = false,
  error,
  onStartPrompt,
  compact = false,
  compactPrompt,
  onToggleCompact
}: {
  readonly onDismiss?: (() => void) | undefined;
  readonly dismissing?: boolean | undefined;
  readonly error?: string | undefined;
  readonly onStartPrompt?: ((prompt: string) => boolean) | undefined;
  readonly compact?: boolean | undefined;
  readonly compactPrompt?: string | undefined;
  readonly onToggleCompact?: ((compact: boolean) => void) | undefined;
} = {}) {
  if (compact) {
    return <section className="oh-story-welcome" data-compact="true" aria-label="Oh Story 使用引导">
      <div className="oh-story-welcome-header">
        <div className="oh-story-welcome-compact-copy">
          <h2><ZenStoryMark size={18} /><span>Oh Story 创作工作台</span></h2>
          {compactPrompt !== undefined && <span className="oh-story-welcome-compact-status">已填入输入框，按回车或补充想法即可开始</span>}
        </div>
        <div className="oh-story-welcome-compact-actions">
          {onToggleCompact !== undefined && <button
            type="button"
            className="oh-story-welcome-expand"
            onClick={() => { onToggleCompact(false); }}
          >展开引导</button>}
          {onDismiss !== undefined && <button
            type="button"
            className="oh-story-welcome-dismiss"
            aria-label="关闭欢迎引导"
            title={dismissing ? "关闭中…" : "关闭欢迎引导"}
            disabled={dismissing}
            onClick={onDismiss}
          ><CloseIcon /></button>}
        </div>
      </div>
      {error !== undefined && <p className="oh-story-plugin-config-error" role="alert">{error}</p>}
    </section>;
  }
  return <section className="oh-story-welcome" aria-label="Oh Story 使用引导">
    <div className="oh-story-welcome-header">
      <h2><ZenStoryMark size={20} /><span>Oh Story 创作工作台</span></h2>
      {onDismiss !== undefined && <button
        type="button"
        className="oh-story-welcome-dismiss"
        aria-label="关闭欢迎引导"
        title={dismissing ? "关闭中…" : "关闭欢迎引导"}
        disabled={dismissing}
        onClick={onDismiss}
      ><CloseIcon /></button>}
    </div>
    {error !== undefined && <p className="oh-story-plugin-config-error" role="alert">{error}</p>}
    <p>选一个方向开始，或直接说说想写什么。打开已有作品时，工作台会自动展开。</p>
    <WelcomeStarterGrid onStartPrompt={onStartPrompt} />
    <details className="oh-story-welcome-details">
      <summary>使用说明与会话模式</summary>
      <ol>
        <li>直接开写：不选文件夹也能开始，作品会自动保存在 DSH 默认工作区（Default workspace）。</li>
        <li>打开已有作品：点左侧「工作区（Workspaces）」旁的「添加工作区」，选中你的作品目录即可自动展开对应工作台。</li>
        <li>配置模型：输入框右下角显示模型名即可开始对话；只浏览和编辑已有稿件无需 API Key。</li>
        <li>重新打开引导：关闭后可在「插件（Plugins）→ Oh Story 创作工作台（Oh Story creative workbenches）」或配置项 <code>welcomeGuide</code> 里再打开。</li>
      </ol>
    </details>
    <p className="oh-story-welcome-note">请用默认的 Standard 模式；Minimal 模式不加载插件技能。</p>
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
  useEffect(() => {
    controller.ensureFallbackHostConfig();
  }, [controller]);
  const enabled = resolveWelcomeGuideEnabled({
    formStatus: snapshot.formStatus,
    hostValue: snapshot.hostValue,
    writable: snapshot.writable,
    optimisticValue: snapshot.optimisticValue,
    localPreference: snapshot.localPreference,
    workspaceWelcomeGuide: snapshot.fallbackHostValue
  });
  if (view === "summary") {
    return <span>{enabled ? "空白会话欢迎引导：已开启" : "空白会话欢迎引导：已关闭"}</span>;
  }
  const lockedByHost = !snapshot.writable && (snapshot.hostValue === false || snapshot.fallbackHostValue === false);
  const disabled = snapshot.saving || snapshot.formStatus === "loading" || lockedByHost;
  return <div className="oh-story-plugin-config">
    <div className="oh-story-plugin-config-row">
      <div className="oh-story-plugin-config-copy">
        <strong>空白会话欢迎引导</strong>
        <span>{lockedByHost
          ? <>当前宿主配置已固定关闭欢迎引导（<code>welcomeGuide: false</code>）。</>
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
  </div>;
}
