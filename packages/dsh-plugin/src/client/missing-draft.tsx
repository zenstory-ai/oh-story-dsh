import { useState } from "react";
import { ConfirmButton } from "./confirm-button.js";
import { copyText } from "./copy-text.js";
import type { GameDocumentBuffer } from "./game-workspace-types.js";
import { useI18n } from "./i18n.js";

/** What a creator can do with the draft of a file that is gone. Key it by path: the result belongs to one draft. */
export function MissingDraftActions({ buffer, onRecreate, onDiscard }: {
  readonly buffer: GameDocumentBuffer;
  /** Write the draft back to its path. */
  readonly onRecreate?: (() => void) | undefined;
  readonly onDiscard: () => void;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<boolean>();
  return <>
    <div className="oh-story-missing-draft-actions">
      {onRecreate !== undefined && <button type="button" disabled={buffer.saving === true} onClick={onRecreate}>{t("shared.draft.recreate")}</button>}
      <button type="button" onClick={() => { void copyText(buffer.content).then(setCopied); }}>{t("shared.draft.copy")}</button>
      <ConfirmButton label={t("shared.draft.discard")} confirmLabel={t("shared.draft.discardConfirm")} onConfirm={onDiscard} />
    </div>
    {copied !== undefined && <p role="status">{t(copied ? "shared.draft.copied" : "shared.draft.copyFailed")}</p>}
  </>;
}

/** The text of a removed file that the studios still hold. */
export function MissingDraft({ title, buffer, onRecreate, onDiscard }: Parameters<typeof MissingDraftActions>[0] & { readonly title: string }) {
  const { t } = useI18n();
  return <div className="oh-game-design-empty">
    <p>{t("shared.draft.missing")}</p>
    <textarea aria-label={t("shared.draft.label", { title })} value={buffer.content} readOnly />
    <MissingDraftActions buffer={buffer} onRecreate={onRecreate} onDiscard={onDiscard} />
  </div>;
}
