import { useState, useSyncExternalStore } from "react";
import { message, useI18n, type PlainKey, type UiText } from "./i18n.js";
import type { WelcomeConfigForm } from "./welcome-guide.js";

interface WorkbenchLimit {
  readonly field: "workspaceFileLimit" | "editorMaxBytes";
  readonly title: PlainKey;
  /** The title with its unit. */
  readonly label: PlainKey;
  readonly note: "shell.limits.files.note" | "shell.limits.size.note";
  readonly invalid: "shell.limits.files.invalid" | "shell.limits.size.invalid";
  readonly saveFailed: PlainKey;
  /** How many of the setting's own units one shown unit is. */
  readonly scale: number;
  readonly min: number;
  readonly max: number;
}

/** The bounds repeat the Host schema (`src/config.ts`); the Host checks every write again. */
export const WORKBENCH_LIMITS: readonly WorkbenchLimit[] = [
  {
    field: "workspaceFileLimit", title: "shell.limits.files", label: "shell.limits.files.field", note: "shell.limits.files.note",
    invalid: "shell.limits.files.invalid", saveFailed: "shell.limits.files.saveFailed", scale: 1, min: 1_000, max: 30_000
  },
  {
    field: "editorMaxBytes", title: "shell.limits.size", label: "shell.limits.size.field", note: "shell.limits.size.note",
    invalid: "shell.limits.size.invalid", saveFailed: "shell.limits.size.saveFailed", scale: 1_024, min: 64, max: 8_192
  }
];

function LimitRow({ limit, value, writable, save }: {
  readonly limit: WorkbenchLimit;
  readonly value: number | undefined;
  readonly writable: boolean;
  readonly save: (value: number) => Promise<boolean>;
}) {
  const { t, text } = useI18n();
  const shown = value === undefined ? "" : String(Math.round(value / limit.scale));
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<UiText>();
  const range = { min: limit.min, max: limit.max };
  const commit = async (): Promise<void> => {
    if (saving || draft === undefined) return;
    if (draft === shown) { setDraft(undefined); setError(undefined); return; }
    const next = Number(draft);
    if (!Number.isInteger(next) || next < limit.min || next > limit.max) {
      setError(message(limit.invalid, range));
      return;
    }
    setSaving(true);
    const accepted = await save(next * limit.scale).catch(() => false);
    setSaving(false);
    setError(accepted ? undefined : message(limit.saveFailed));
    if (accepted) setDraft(undefined);
  };
  return <>
    <div className="oh-story-plugin-config-row">
      <div className="oh-story-plugin-config-copy">
        <strong>{t(limit.title)}</strong>
        <span>{t(limit.note, range)}</span>
      </div>
      <input
        type="number"
        className="oh-story-plugin-number"
        aria-label={t(limit.label)}
        min={limit.min}
        max={limit.max}
        value={draft ?? shown}
        disabled={!writable || saving}
        onChange={(event) => { setDraft(event.currentTarget.value); }}
        onBlur={() => { void commit(); }}
        onKeyDown={(event) => { if (event.key === "Enter") void commit(); }}
      />
    </div>
    {error !== undefined && <p className="oh-story-plugin-config-error" role="alert">{text(error)}</p>}
  </>;
}

/** The number settings on the plugin's own Plugins-page form; absent while DSH has no form for them. */
export function WorkbenchLimits({ form }: { readonly form: WelcomeConfigForm }) {
  const snapshot = useSyncExternalStore((notify) => form.subscribe(notify), () => form.getSnapshot(), () => form.getSnapshot());
  if (snapshot.status !== "ready") return null;
  return <>{WORKBENCH_LIMITS.map((limit) => <LimitRow
    key={limit.field}
    limit={limit}
    value={snapshot.value?.[limit.field]}
    writable={snapshot.writable}
    save={(value) => form.set(limit.field, value)}
  />)}</>;
}

/** Shown by every workbench whose listing stopped at the limit. */
export function TruncatedBanner({ limit }: { readonly limit: number | undefined }) {
  const { t } = useI18n();
  return <div className="oh-story-warning oh-story-truncated-banner" role="status">
    {limit === undefined ? t("shell.truncated") : t("shell.truncated.limit", { limit })}
  </div>;
}
