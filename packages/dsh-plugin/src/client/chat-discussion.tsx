import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "./use-stable-callback.js";
import { CloseIcon } from "./workbench-icons.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

/** Takes a topic to DSH's Composer, and keeps it on screen when the Composer already held a draft. */
export function useChatDiscussion(focusProductionChat: (prompt?: string, mention?: string) => boolean) {
  const [context, setContext] = useState<string>();
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed">();
  return {
    context,
    copyStatus,
    /** `mention` is the file the topic is about; the prompt stands in where DSH takes no file reference. */
    discuss: (prompt?: string, mention?: string): void => {
      globalThis.setTimeout(() => {
        const applied = focusProductionChat(prompt, mention);
        if (prompt !== undefined) { setContext(applied ? undefined : prompt); setCopyStatus(undefined); }
      }, 0);
    },
    dismiss: (): void => { setContext(undefined); },
    copy: (): void => {
      if (context !== undefined) void navigator.clipboard.writeText(context).then(() => { setCopyStatus("copied"); }).catch(() => { setCopyStatus("failed"); });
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

export function ChatDiscussionFallback({ discussion: { context, copyStatus, dismiss, copy } }: { readonly discussion: ReturnType<typeof useChatDiscussion> }) {
  if (context === undefined) return null;
  return <div className="oh-story-context-anchor"><aside className="oh-story-context-fallback" aria-live="polite" aria-label="带到 Chat 的讨论内容">
    <header><strong>讨论内容已保留</strong><WorkbenchTooltip label="关闭讨论内容"><button type="button" className="oh-workbench-icon-btn" aria-label="关闭讨论内容" onClick={dismiss}><CloseIcon size={14} /></button></WorkbenchTooltip></header>
    <p>{copyStatus === "failed" ? "没能自动复制，请选中下面的内容手动复制。" : copyStatus === "copied" ? "已复制，贴进输入框就能继续讨论。" : "这段讨论没有自动填入，可以复制后贴进去。"}</p>
    <blockquote data-full={copyStatus === "failed" || undefined}>{context}</blockquote>
    <button type="button" aria-label="复制讨论内容" onClick={copy}>{copyStatus === "copied" ? "已复制" : "复制"}</button>
  </aside></div>;
}
