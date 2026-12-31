import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { diffParagraphs } from "./document-conflict.js";
import { isHumanDraft, type GameDocumentBuffer } from "./game-workspace-types.js";
import { useI18n } from "./i18n.js";
import { textHeight } from "./text-height.js";

/** What needs the creator's answer in a game or video document. It stays over the end of the scrolling page. */
export function StudioNotices(props: Parameters<typeof ConflictNotice>[0]) {
  const { text } = useI18n();
  const { error, conflict } = props.buffer;
  const notices = useRef<HTMLDivElement>(null);
  const asking = conflict?.theirs !== undefined;
  useLayoutEffect(() => {
    // The line being written must not end up under the notice, nor below the edge of a text box that made room for it.
    const box = document.activeElement;
    const page = notices.current?.parentElement;
    if (notices.current === null || page == null || !(box instanceof HTMLTextAreaElement) || !page.contains(box)) return;
    const { top, bottom, height } = notices.current.getBoundingClientRect();
    if (height === 0) return;
    const down = textHeight(box, box.selectionEnd);
    const below = down - box.scrollTop - box.clientHeight;
    const margin = Number.parseFloat(getComputedStyle(box).paddingBottom) || 0;
    // Further down than the room the box gave up: the creator had scrolled away from the line. A new last line
    // may have stood a little below the edge already.
    const line = Number.parseFloat(getComputedStyle(box).lineHeight) || 0;
    if (below > margin && below <= margin + height + line) box.scrollTop += below;
    const edges = box.getBoundingClientRect();
    const end = Math.min(edges.bottom, edges.top + down - box.scrollTop);
    if (end > top && edges.top < bottom) page.scrollTop += end - top + 16;
  }, [asking, error]);
  return <div ref={notices} className="oh-game-document-notices">
    {error !== undefined && <div className="oh-story-error" role="alert">{text(error)}</div>}
    <ConflictNotice {...props} />
  </div>;
}

/** Asks which version of a document to keep when it changed under an unsaved draft, and offers to take the answer back. Key it by document. */
export function ConflictNotice({ title, buffer, words, onResolve, onUndo }: {
  /** The document's visible name; the creator never needs its path here. */
  readonly title: string;
  readonly buffer: GameDocumentBuffer;
  /** What the creator sees of the document, a line for each paragraph; empty where that is the text itself. */
  readonly words?: ((content: string) => string) | undefined;
  readonly onResolve: (keepLocal: boolean) => void;
  readonly onUndo: () => void;
}) {
  const { t } = useI18n();
  const { conflict, settled } = buffer;
  const [comparing, setComparing] = useState(false);
  const question = useRef<HTMLSpanElement>(null);
  const firstAction = useRef<HTMLButtonElement>(null);
  const keepFocus = useRef(false);
  const asking = conflict?.theirs !== undefined;
  useLayoutEffect(() => {
    // The pressed button is gone; without this the keyboard would start again at the top of the page.
    if (keepFocus.current) firstAction.current?.focus({ preventScroll: true });
    keepFocus.current = false;
  }, [asking]);
  // A save has to wait for the answer, so 保存 leads here.
  useEffect(() => { if (conflict?.savePressed !== undefined) question.current?.focus({ preventScroll: true }); }, [conflict?.savePressed]);
  const answer = (act: () => void): void => { keepFocus.current = true; setComparing(false); act(); };

  if (conflict !== undefined) {
    if (conflict.theirs === undefined) return <div className="oh-notice"><span className="oh-notice-message" role="alert">{t("shared.conflict.agentWriting", { title })}</span></div>;
    return <div className="oh-notice">
      <span ref={question} className="oh-notice-message" role="alert" tabIndex={-1}>{t("shared.conflict.ask", { title })}</span>
      <div className="oh-conflict-actions">
        <button ref={firstAction} type="button" className="oh-notice-action" onClick={() => { answer(() => { onResolve(false); }); }}>{t("shared.conflict.useTheirs")}</button>
        <button type="button" className="oh-notice-action" onClick={() => { answer(() => { onResolve(true); }); }}>{t("shared.conflict.keepMine")}</button>
        <button type="button" className="oh-notice-action" aria-expanded={comparing} onClick={() => { setComparing((value) => !value); }}>{t("shared.conflict.compare")}</button>
      </div>
      {comparing && <VersionComparison mine={buffer.content} theirs={conflict.theirs} words={words} />}
    </div>;
  }
  if (settled === undefined || buffer.source === "agent" || (settled.keptLocal && !isHumanDraft(buffer))) return null;
  return <div className="oh-notice">
    <span className="oh-notice-message" role="status">{t(settled.merged === true ? "shared.conflict.merged" : settled.keptLocal ? "shared.conflict.keptMine" : "shared.conflict.usedTheirs")}</span>
    <button ref={firstAction} type="button" className="oh-notice-action" onClick={() => { answer(onUndo); }}>{t("shared.undo")}</button>
  </div>;
}

function VersionComparison({ mine, theirs, words }: { readonly mine: string; readonly theirs: string } & Pick<Parameters<typeof ConflictNotice>[0], "words">) {
  const { t, plural } = useI18n();
  const rows = useMemo(() => {
    const [ours, others] = [words?.(mine) ?? "", words?.(theirs) ?? ""];
    // The same words: then something else in the file differs.
    return ours === "" || others === "" || ours === others ? diffParagraphs(mine, theirs) : diffParagraphs(ours, others);
  }, [mine, theirs, words]);
  return <div className="oh-conflict-compare" role="region" aria-label={t("shared.conflict.comparison")} tabIndex={0}>
    {rows.every((row) => row.side === "same") ? <p data-side="same">{t("shared.conflict.sameText")}</p>
      : rows.map((row, index) => row.side === "same"
        ? <p key={index} data-side="same">{plural("shared.conflict.sameParagraphs", row.count)}</p>
        : <p key={index} data-side={row.side}><b>{t(row.side === "mine" ? "shared.conflict.mine" : "shared.conflict.theirs")}</b><span>{row.text}</span></p>)}
  </div>;
}
