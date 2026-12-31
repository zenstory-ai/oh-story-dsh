import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { diffParagraphs } from "./document-conflict.js";
import { isHumanDraft, type GameDocumentBuffer } from "./game-workspace-types.js";
import { useI18n } from "./i18n.js";

/** Asks which version of a document to keep when it changed under an unsaved draft, and offers to take the answer back. Key it by document. */
export function ConflictNotice({ title, buffer, onResolve, onUndo }: {
  /** The document's visible name; the creator never needs its path here. */
  readonly title: string;
  readonly buffer: GameDocumentBuffer;
  readonly onResolve: (keepLocal: boolean) => void;
  readonly onUndo: () => void;
}) {
  const { t } = useI18n();
  const { conflict, settled } = buffer;
  const [comparing, setComparing] = useState(false);
  const firstAction = useRef<HTMLButtonElement>(null);
  const keepFocus = useRef(false);
  const asking = conflict?.theirs !== undefined;
  useLayoutEffect(() => {
    // The pressed button is gone; without this the keyboard would start again at the top of the page.
    if (keepFocus.current) firstAction.current?.focus();
    keepFocus.current = false;
  }, [asking]);
  const answer = (act: () => void): void => { keepFocus.current = true; setComparing(false); act(); };

  if (conflict !== undefined) {
    if (conflict.theirs === undefined) return <div className="oh-notice"><span className="oh-notice-message" role="alert">{t("shared.conflict.agentWriting", { title })}</span></div>;
    return <div className="oh-notice">
      <span className="oh-notice-message" role="alert">{t("shared.conflict.ask", { title })}</span>
      <div className="oh-conflict-actions">
        <button ref={firstAction} type="button" className="oh-notice-action" onClick={() => { answer(() => { onResolve(false); }); }}>{t("shared.conflict.useTheirs")}</button>
        <button type="button" className="oh-notice-action" onClick={() => { answer(() => { onResolve(true); }); }}>{t("shared.conflict.keepMine")}</button>
        <button type="button" className="oh-notice-action" aria-expanded={comparing} onClick={() => { setComparing((value) => !value); }}>{t("shared.conflict.compare")}</button>
      </div>
      {comparing && <VersionComparison mine={buffer.content} theirs={conflict.theirs} />}
    </div>;
  }
  if (settled === undefined || buffer.source === "agent" || (settled.keptLocal && !isHumanDraft(buffer))) return null;
  return <div className="oh-notice">
    <span className="oh-notice-message" role="status">{t(settled.merged === true ? "shared.conflict.merged" : settled.keptLocal ? "shared.conflict.keptMine" : "shared.conflict.usedTheirs")}</span>
    <button ref={firstAction} type="button" className="oh-notice-action" onClick={() => { answer(onUndo); }}>{t("shared.undo")}</button>
  </div>;
}

function VersionComparison({ mine, theirs }: { readonly mine: string; readonly theirs: string }) {
  const { t, plural } = useI18n();
  const rows = useMemo(() => diffParagraphs(mine, theirs), [mine, theirs]);
  return <div className="oh-conflict-compare" role="region" aria-label={t("shared.conflict.comparison")} tabIndex={0}>
    {rows.every((row) => row.side === "same") ? <p data-side="same">{t("shared.conflict.sameText")}</p>
      : rows.map((row, index) => row.side === "same"
        ? <p key={index} data-side="same">{plural("shared.conflict.sameParagraphs", row.count)}</p>
        : <p key={index} data-side={row.side}><b>{t(row.side === "mine" ? "shared.conflict.mine" : "shared.conflict.theirs")}</b><span>{row.text}</span></p>)}
  </div>;
}
