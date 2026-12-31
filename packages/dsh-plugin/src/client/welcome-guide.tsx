import type { ConfigForm } from "@deepseek-ai/dsh-client-ui-settings/client";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ClientConfig } from "../config.js";
import { copyText } from "./copy-text.js";
import { CREATIVE_STARTERS, IMPORT_STARTER, importChaptersStarter } from "./creative-starters.js";
import type { WorkbenchMode } from "./file-activity.js";
import { errorText, message, useI18n, type PlainKey, type UiText } from "./i18n.js";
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
  readonly error: UiText | undefined;
}

const SAVE_FAILED = message("shell.welcome.saveFailed");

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
      let error: UiText | undefined;
      try {
        if (!await this.form.set("welcomeGuide", enabled)) error = SAVE_FAILED;
      } catch (reason: unknown) {
        error = reason instanceof Error ? errorText(reason) : SAVE_FAILED;
      }
      // The Host accepts the write before it delivers the new value; until then the choice stays shown.
      const settled = error !== undefined || this.snapshot.hostValue === enabled;
      this.update({ saving: false, error, ...(settled ? { optimisticValue: undefined } : {}) });
      return error === undefined;
    }
    if (this.snapshot.hostValue === false) {
      this.update({ error: message("shell.welcome.lockedOff") });
      return false;
    }
    writeWelcomeGuidePreference(this.getStorage(), enabled);
    this.update({ localPreference: enabled ? "open" : "closed", error: undefined });
    return true;
  }
}

export interface WelcomeStarterCard {
  readonly id: WorkbenchMode;
  readonly title: PlainKey;
  readonly subtitle: PlainKey;
}

export const WELCOME_STARTERS: readonly WelcomeStarterCard[] = [
  { id: "story", title: "shell.welcome.story", subtitle: "shell.welcome.story.note" },
  { id: "drama", title: "shell.welcome.drama", subtitle: "shell.welcome.drama.note" },
  { id: "game", title: "shell.welcome.game", subtitle: "shell.welcome.game.note" },
  { id: "video", title: "shell.welcome.video", subtitle: "shell.welcome.video.note" }
];

type StarterId = WelcomeStarterCard["id"] | "import";

interface StarterProps {
  readonly onStartPrompt?: ((prompt: string) => boolean) | undefined;
  /** Calls back when the creator empties the Composer, or replaces the sentence `filled` into it. */
  readonly onDraftCleared?: ((cleared: (draft: string) => void, filled?: string) => () => void) | undefined;
  readonly looseChapters: number;
}

/** What to do next with the sentence now in the Composer: finish it, or look it over. */
const filledHint = (prompt: string): PlainKey => /[：:]\s*$/u.test(prompt) ? "shell.welcome.filled.open" : "shell.welcome.filled.complete";

/** Fills the Composer. What became of it stays beside the button until the next one is pressed or that is no longer so. */
function useStarter({ onStartPrompt, onDraftCleared }: Pick<StarterProps, "onStartPrompt" | "onDraftCleared">) {
  const { t } = useI18n();
  const [feedback, setFeedback] = useState<{ readonly id: StarterId; readonly status: UiText; readonly filled?: string | undefined }>();
  useEffect(() => feedback === undefined ? undefined : onDraftCleared?.(() => { setFeedback(undefined); }, feedback.filled), [feedback, onDraftCleared]);
  const start = (id: StarterId, prompt: string): void => {
    if (onStartPrompt !== undefined) {
      setFeedback(onStartPrompt(prompt) ? { id, status: message(filledHint(prompt)), filled: prompt } : { id, status: message("shell.welcome.occupied") });
      return;
    }
    void copyText(prompt).then((copied) => { setFeedback({ id, status: copied ? message("shell.welcome.copied") : message("shell.welcome.type", { prompt }) }); });
  };
  return { feedback, start, hint: t(onStartPrompt === undefined ? "shell.welcome.copy" : "shell.welcome.fill") };
}

function ImportRow({ looseChapters, starter: { feedback, start, hint }, quiet = false }: {
  readonly looseChapters: number;
  readonly starter: ReturnType<typeof useStarter>;
  /** One line until it is pressed; what taking over costs is said before the message goes out all the same. */
  readonly quiet?: boolean;
}) {
  const i18n = useI18n();
  const { t, text } = i18n;
  const found = looseChapters > 0;
  return <div className="oh-story-welcome-import" data-found={found || undefined}>
    <span>{found ? i18n.plural("shell.welcome.import.found", looseChapters) : t("shell.welcome.import")}</span>
    <WorkbenchTooltip label={hint}><button
      type="button"
      onClick={() => { start("import", found ? importChaptersStarter(i18n, looseChapters) : t(IMPORT_STARTER)); }}
    >{t(found ? "shell.takeOver" : "shell.welcome.import.action")}</button></WorkbenchTooltip>
    {feedback?.id === "import" && <span data-feedback role="status">{text(feedback.status)}</span>}
    {found && (!quiet || feedback?.id === "import") && <small>{t("shell.takeOver.cost")}</small>}
  </div>;
}

/** The way in for loose chapters where the creator has closed the welcome card. */
export function LooseChaptersOffer({ looseChapters, ...composer }: StarterProps) {
  const starter = useStarter(composer);
  return <div className="oh-story-welcome-offer"><ImportRow looseChapters={looseChapters} starter={starter} quiet /></div>;
}

/** The four directions, and a way in for a creator who already has a manuscript. */
function WelcomeStarters({ looseChapters, ...composer }: StarterProps) {
  const { t, text } = useI18n();
  const starter = useStarter(composer);
  const { feedback, start, hint } = starter;
  const found = looseChapters > 0;
  const importRow = <ImportRow looseChapters={looseChapters} starter={starter} />;
  return <>
    {found && importRow}
    <div className="oh-story-welcome-starters" role="group" aria-label={t("shell.welcome.starters")}>
      {WELCOME_STARTERS.map((card) => (
        <WorkbenchTooltip key={card.id} label={hint}>
          <button
            type="button"
            className="oh-story-welcome-starter"
            data-mode={card.id}
            onClick={() => { start(card.id, t(CREATIVE_STARTERS[card.id])); }}
          >
            <strong>{t(card.title)}</strong>
            {feedback?.id === card.id ? <span data-feedback role="status">{text(feedback.status)}</span> : <span>{t(card.subtitle)}</span>}
          </button>
        </WorkbenchTooltip>
      ))}
    </div>
    {!found && importRow}
  </>;
}

function DismissButton({ dismissing, onDismiss }: { readonly dismissing: boolean; readonly onDismiss: () => void }) {
  const { t } = useI18n();
  return <WorkbenchTooltip label={t(dismissing ? "shell.welcome.dismissing" : "shell.welcome.dismiss")}>
    <button type="button" className="oh-story-welcome-dismiss" aria-label={t("shell.welcome.dismiss")} disabled={dismissing} onClick={onDismiss}><CloseIcon /></button>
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
  readonly error?: UiText | undefined;
  readonly onStartPrompt?: StarterProps["onStartPrompt"];
  readonly onDraftCleared?: StarterProps["onDraftCleared"];
  readonly compact?: boolean | undefined;
  readonly compactPrompt?: string | undefined;
  /** Chapter files lying in the root of the Session's workspace. */
  readonly looseChapters?: number | undefined;
  readonly onToggleCompact?: ((compact: boolean) => void) | undefined;
} = {}) {
  const i18n = useI18n();
  const { t, text } = i18n;
  if (compact) {
    return <section className="oh-story-welcome" data-compact="true" aria-label={t("shell.welcome")}>
      <div className="oh-story-welcome-header">
        <div className="oh-story-welcome-compact-copy">
          <h2><ZenStoryMark size={18} /><span>{t("shell.welcome.title")}</span></h2>
          {compactPrompt !== undefined && <span className="oh-story-welcome-compact-status">{t(filledHint(compactPrompt))}</span>}
          {looseChapters > 0 && compactPrompt === importChaptersStarter(i18n, looseChapters) && <span className="oh-story-welcome-compact-status">{t("shell.takeOver.cost")}</span>}
        </div>
        <div className="oh-story-welcome-compact-actions">
          {onToggleCompact !== undefined && <button
            type="button"
            className="oh-story-welcome-expand"
            onClick={() => { onToggleCompact(false); }}
          >{t("shell.welcome.expand")}</button>}
          {onDismiss !== undefined && <DismissButton dismissing={dismissing} onDismiss={onDismiss} />}
        </div>
      </div>
      {error !== undefined && <p className="oh-story-plugin-config-error" role="alert">{text(error)}</p>}
    </section>;
  }
  return <section className="oh-story-welcome" aria-label={t("shell.welcome")}>
    <div className="oh-story-welcome-header">
      <h2><ZenStoryMark size={20} /><span>{t("shell.welcome.title")}</span></h2>
      {onDismiss !== undefined && <DismissButton dismissing={dismissing} onDismiss={onDismiss} />}
    </div>
    {error !== undefined && <p className="oh-story-plugin-config-error" role="alert">{text(error)}</p>}
    <p>{t("shell.welcome.intro")}</p>
    <WelcomeStarters onStartPrompt={onStartPrompt} onDraftCleared={onDraftCleared} looseChapters={looseChapters} />
    <details className="oh-story-welcome-details">
      <summary>{t("shell.welcome.help")}</summary>
      <ol>
        <li>{t("shell.welcome.help.start")}</li>
        <li>{t("shell.welcome.help.open")}</li>
        <li>{t("shell.welcome.help.model")}</li>
        <li>{t("shell.welcome.help.mode")}</li>
        <li>{t("shell.welcome.help.reopen")}</li>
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
  const { t, text } = useI18n();
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const enabled = resolveWelcomeGuideEnabled(snapshot);
  if (view === "summary") {
    return <span>{t(enabled ? "shell.welcome.setting.on" : "shell.welcome.setting.off")}</span>;
  }
  const lockedByHost = !snapshot.writable && snapshot.hostValue === false;
  const disabled = snapshot.saving || snapshot.formLoading || lockedByHost;
  return <div className="oh-story-plugin-config">
    <div className="oh-story-plugin-config-row">
      <div className="oh-story-plugin-config-copy">
        <strong>{t("shell.welcome.setting")}</strong>
        <span>{t(lockedByHost ? "shell.welcome.lockedOff.note" : "shell.welcome.setting.note")}</span>
      </div>
      <button
        type="button"
        role="switch"
        className="oh-story-plugin-switch"
        aria-label={t("shell.welcome.setting")}
        aria-checked={enabled}
        disabled={disabled}
        onClick={() => { void controller.setEnabled(!enabled); }}
      ><i aria-hidden /></button>
    </div>
    {snapshot.error !== undefined && <p className="oh-story-plugin-config-error" role="alert">{text(snapshot.error)}</p>}
    {controller.configForm !== undefined && <WorkbenchLimits form={controller.configForm} />}
    <MediaServicesEntry />
  </div>;
}
