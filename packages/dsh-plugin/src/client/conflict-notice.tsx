import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { diffParagraphs } from "./document-conflict.js";
import { isHumanDraft, type GameDocumentBuffer } from "./game-workspace-types.js";

/** Asks which version of a document to keep when it changed under an unsaved draft, and offers to take the answer back. Key it by document. */
export function ConflictNotice({ title, buffer, onResolve, onUndo }: {
  /** The document's visible name; the creator never needs its path here. */
  readonly title: string;
  readonly buffer: GameDocumentBuffer;
  readonly onResolve: (keepLocal: boolean) => void;
  readonly onUndo: () => void;
}) {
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
    if (conflict.theirs === undefined) return <div className="oh-notice"><span className="oh-notice-message" role="alert">AI 正在改「{title}」，你没保存的改动不会被覆盖。</span></div>;
    return <div className="oh-notice">
      <span className="oh-notice-message" role="alert">「{title}」刚被改过，可能是 AI 写的。用哪一版？</span>
      <div className="oh-conflict-actions">
        <button ref={firstAction} type="button" className="oh-notice-action" onClick={() => { answer(() => { onResolve(false); }); }}>用新版本</button>
        <button type="button" className="oh-notice-action" onClick={() => { answer(() => { onResolve(true); }); }}>留我的版本</button>
        <button type="button" className="oh-notice-action" aria-expanded={comparing} onClick={() => { setComparing((value) => !value); }}>对比两版</button>
      </div>
      {comparing && <VersionComparison mine={buffer.content} theirs={conflict.theirs} />}
    </div>;
  }
  if (settled === undefined || buffer.source === "agent" || (settled.keptLocal && !isHumanDraft(buffer))) return null;
  return <div className="oh-notice">
    <span className="oh-notice-message" role="status">{settled.merged === true ? "你改的字已放进新版本，保存后生效" : settled.keptLocal ? "按保存后会替换新版本" : "已换成新版本"}</span>
    <button ref={firstAction} type="button" className="oh-notice-action" onClick={() => { answer(onUndo); }}>撤销</button>
  </div>;
}

function VersionComparison({ mine, theirs }: { readonly mine: string; readonly theirs: string }) {
  const rows = useMemo(() => diffParagraphs(mine, theirs), [mine, theirs]);
  return <div className="oh-conflict-compare" role="region" aria-label="两版对比" tabIndex={0}>
    {rows.every((row) => row.side === "same") ? <p data-side="same">两版的文字一样，只有空行或换行不同。</p>
      : rows.map((row, index) => row.side === "same"
        ? <p key={index} data-side="same">{row.count} 段相同</p>
        : <p key={index} data-side={row.side}><b>{row.side === "mine" ? "我的" : "新版"}</b><span>{row.text}</span></p>)}
  </div>;
}
