import { useState, useSyncExternalStore } from "react";
import type { WelcomeConfigForm } from "./welcome-guide.js";

interface WorkbenchLimit {
  readonly field: "workspaceFileLimit" | "editorMaxBytes";
  readonly title: string;
  readonly note: string;
  readonly unit: string;
  /** How many of the setting's own units one shown unit is. */
  readonly scale: number;
  readonly min: number;
  readonly max: number;
}

/** The bounds repeat the Host schema (`src/config.ts`); the Host checks every write again. */
export const WORKBENCH_LIMITS: readonly WorkbenchLimit[] = [
  { field: "workspaceFileLimit", title: "工作区文件上限", note: "一个工作区最多列出多少个创作文件。特别长的连载可以调高；文件越多，刷新越慢。", unit: "个", scale: 1, min: 1_000, max: 30_000 },
  { field: "editorMaxBytes", title: "单个文件大小上限", note: "工作台能打开和保存的单个文本文件大小。", unit: "KB", scale: 1_024, min: 64, max: 8_192 }
];

function LimitRow({ limit, value, writable, save }: {
  readonly limit: WorkbenchLimit;
  readonly value: number | undefined;
  readonly writable: boolean;
  readonly save: (value: number) => Promise<boolean>;
}) {
  const shown = value === undefined ? "" : String(Math.round(value / limit.scale));
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const range = `${String(limit.min)} 至 ${String(limit.max)} ${limit.unit}`;
  const commit = async (): Promise<void> => {
    if (saving || draft === undefined) return;
    if (draft === shown) { setDraft(undefined); setError(undefined); return; }
    const next = Number(draft);
    if (!Number.isInteger(next) || next < limit.min || next > limit.max) {
      setError(`请填写 ${range}之间的整数。`);
      return;
    }
    setSaving(true);
    const accepted = await save(next * limit.scale).catch(() => false);
    setSaving(false);
    setError(accepted ? undefined : `未能保存${limit.title}，请稍后重试。`);
    if (accepted) setDraft(undefined);
  };
  return <>
    <div className="oh-story-plugin-config-row">
      <div className="oh-story-plugin-config-copy">
        <strong>{limit.title}</strong>
        <span>{limit.note}可填 {range}。</span>
      </div>
      <input
        type="number"
        className="oh-story-plugin-number"
        aria-label={`${limit.title}（${limit.unit}）`}
        min={limit.min}
        max={limit.max}
        value={draft ?? shown}
        disabled={!writable || saving}
        onChange={(event) => { setDraft(event.currentTarget.value); }}
        onBlur={() => { void commit(); }}
        onKeyDown={(event) => { if (event.key === "Enter") void commit(); }}
      />
    </div>
    {error !== undefined && <p className="oh-story-plugin-config-error" role="alert">{error}</p>}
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
  return <div className="oh-story-warning oh-story-truncated-banner" role="status">
    {limit === undefined ? "工作区文件数已达上限" : `工作区超过 ${String(limit)} 个文件`}，其余文件未列出。请清理临时目录，或在「插件 → Oh Story 创作工作台」里调高「工作区文件上限」。
  </div>;
}
