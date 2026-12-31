import { useState } from "react";
import { ConfirmButton } from "./confirm-button.js";
import { copyText } from "./copy-text.js";
import type { GameDocumentBuffer } from "./game-workspace-types.js";

/** What a creator can do with the draft of a file that is gone. Key it by path: the result belongs to one draft. */
export function MissingDraftActions({ buffer, onRecreate, onDiscard }: {
  readonly buffer: GameDocumentBuffer;
  /** Write the draft back to its path. */
  readonly onRecreate?: (() => void) | undefined;
  readonly onDiscard: () => void;
}) {
  const [copied, setCopied] = useState<boolean>();
  return <>
    <div className="oh-story-missing-draft-actions">
      {onRecreate !== undefined && <button type="button" disabled={buffer.saving === true} onClick={onRecreate}>重新创建</button>}
      <button type="button" onClick={() => { void copyText(buffer.content).then(setCopied); }}>复制草稿</button>
      <ConfirmButton label="放弃本地草稿" confirmLabel="确认放弃" onConfirm={onDiscard} />
    </div>
    {copied !== undefined && <p role="status">{copied ? "已复制本地草稿。" : "复制暂不可用，请在文本框里全选复制。"}</p>}
  </>;
}

/** The text of a removed file that the studios still hold. */
export function MissingDraft({ title, buffer, onRecreate, onDiscard }: Parameters<typeof MissingDraftActions>[0] & { readonly title: string }) {
  return <div className="oh-game-design-empty">
    <p>文件已被移除，你的草稿还在这里。「重新创建」会按原来的位置写回去。</p>
    <textarea aria-label={`${title} 本地草稿`} value={buffer.content} readOnly />
    <MissingDraftActions buffer={buffer} onRecreate={onRecreate} onDiscard={onDiscard} />
  </div>;
}
