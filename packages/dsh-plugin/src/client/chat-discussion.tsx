import { useEffect, useRef, useState } from "react";
import { discussionText } from "./chat-context.js";
import { copyText } from "./copy-text.js";
import { useI18n, type PlainKey } from "./i18n.js";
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

const FALLBACK_STATUS: Readonly<Record<"copied" | "failed" | "refused", PlainKey>> = {
  copied: "shell.discussion.copied",
  failed: "shell.discussion.failed",
  refused: "shell.discussion.refused"
};

export function ChatDiscussionFallback({ discussion: { context, status, dismiss, append, copy } }: { readonly discussion: ReturnType<typeof useChatDiscussion> }) {
  const { t } = useI18n();
  if (context === undefined) return null;
  return <div className="oh-story-context-anchor"><aside className="oh-story-context-fallback" aria-live="polite" aria-label={t("shell.discussion")}>
    <header><strong>{t("shell.discussion.kept")}</strong><WorkbenchTooltip label={t("shell.discussion.close")}><button type="button" className="oh-workbench-icon-btn" aria-label={t("shell.discussion.close")} onClick={dismiss}><CloseIcon size={14} /></button></WorkbenchTooltip></header>
    <p>{t(status === undefined ? "shell.discussion.occupied" : FALLBACK_STATUS[status])}</p>
    <blockquote data-full={status === "failed" || undefined}>{context}</blockquote>
    <div className="oh-story-context-actions">
      <button type="button" onClick={append}>{t("shell.discussion.append")}</button>
      <button type="button" aria-label={t("shell.discussion.copyLabel")} onClick={copy}>{t(status === "copied" ? "shared.copied" : "shell.discussion.copy")}</button>
    </div>
  </aside></div>;
}
