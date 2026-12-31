import { useEffect, useRef, useState } from "react";
import { discussionText } from "./chat-context.js";
import { copyText } from "./copy-text.js";
import { useI18n } from "./i18n.js";
import type { Passage } from "./passage.js";
import { useStableCallback } from "./use-stable-callback.js";
import { CloseIcon } from "./workbench-icons.js";
import type { ProductionConversationFace } from "./workbench-memory.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

/** Takes a topic to DSH's Composer, and keeps it on screen when the Composer already held a draft, until the next message goes out. */
export function useChatDiscussion({ focusProductionChat, appendToChat, onChatSent }: Pick<ProductionConversationFace, "focusProductionChat" | "appendToChat" | "onChatSent">) {
  const i18n = useI18n();
  const [context, setContext] = useState<string>();
  const [status, setStatus] = useState<"copied" | "failed" | "refused">();
  useEffect(() => context === undefined ? undefined : onChatSent(() => { setContext(undefined); }), [context, onChatSent]);
  return {
    context,
    status,
    /** `mention` is the file the topic is about and `passage` what is selected in it; the prompt stands in where DSH takes no file reference. */
    discuss: (prompt?: string, mention?: string, passage?: Passage): void => {
      globalThis.setTimeout(() => {
        const applied = focusProductionChat(prompt, mention, passage);
        if (prompt !== undefined) { setContext(applied ? undefined : discussionText(i18n, prompt, passage)); setStatus(undefined); }
      }, 0);
    },
    dismiss: (): void => { setContext(undefined); },
    append: (): void => {
      if (context === undefined) return;
      if (appendToChat(context)) setContext(undefined);
      else setStatus("refused");
    },
    copy: (): void => {
      if (context !== undefined) void copyText(context).then((copied) => { setStatus(copied ? "copied" : "failed"); });
    }
  };
}

/**
 * DSH's file menu puts a file into the Composer and focuses it, which shows nothing while the
 * workbench hides Chat. Call the returned function as a menu opens: `show` runs once a file is added
 * while the workbench is still `open`.
 */
export function useAddedReference(onNextReference: (added: () => void) => () => void, open: boolean, show: () => void): () => void {
  const stop = useRef<() => void>(undefined);
  const added = useStableCallback(show);
  useEffect(() => () => { stop.current?.(); }, [open]);
  return useStableCallback(() => {
    stop.current?.();
    stop.current = onNextReference(added);
  });
}

const FALLBACK_STATUS = {
  copied: "已复制，贴进输入框就能继续讨论。",
  failed: "没能自动复制，请选中下面的内容手动复制。",
  refused: "输入框现在不能填入，请稍后再试，或复制后自己贴进去。"
} as const;

export function ChatDiscussionFallback({ discussion: { context, status, dismiss, append, copy } }: { readonly discussion: ReturnType<typeof useChatDiscussion> }) {
  if (context === undefined) return null;
  return <div className="oh-story-context-anchor"><aside className="oh-story-context-fallback" aria-live="polite" aria-label="带到 Chat 的讨论内容">
    <header><strong>讨论内容已保留</strong><WorkbenchTooltip label="关闭讨论内容"><button type="button" className="oh-workbench-icon-btn" aria-label="关闭讨论内容" onClick={dismiss}><CloseIcon size={14} /></button></WorkbenchTooltip></header>
    <p>{status === undefined ? "输入框里已有内容，所以没有自动填入。" : FALLBACK_STATUS[status]}</p>
    <blockquote data-full={status === "failed" || undefined}>{context}</blockquote>
    <div className="oh-story-context-actions">
      <button type="button" onClick={append}>接在后面</button>
      <button type="button" aria-label="复制讨论内容" onClick={copy}>{status === "copied" ? "已复制" : "复制"}</button>
    </div>
  </aside></div>;
}
