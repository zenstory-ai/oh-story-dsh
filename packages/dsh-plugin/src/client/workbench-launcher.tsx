import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";
import { useClientRuntime, type SessionRegistry, type WorkbenchToggleEntry } from "./client-runtime.js";
import { useI18n } from "./i18n.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { ZenStoryMark } from "./zenstory-mark.js";

function useSessionEntry<T>(registry: SessionRegistry<T>, sessionId: string): T {
  const get = useCallback(() => registry.get(sessionId), [registry, sessionId]);
  return useSyncExternalStore(registry.subscribe, get, get);
}

/** While nothing could be read, the closed workbench's button says so and asks again instead of opening. */
function retryButton({ busy, retry }: WorkbenchToggleEntry) {
  return { "data-failed": "", "aria-busy": busy, "aria-disabled": busy, onClick: () => { if (!busy) retry(); } };
}

/** Opens and closes the workbench from DSH's Session header. */
export function WorkbenchHeaderToggle({ sessionId }: { readonly sessionId: string }) {
  const { t } = useI18n();
  const { workbenchInHeader, workbenchToggle } = useClientRuntime();
  useLayoutEffect(() => {
    workbenchInHeader.set(sessionId, true);
    return () => { workbenchInHeader.delete(sessionId); };
  }, [sessionId, workbenchInHeader]);
  const entry = useSessionEntry(workbenchToggle, sessionId);
  if (entry === undefined) return null;
  const { open, unread, choose } = entry;
  if (unread && !open) {
    return <button className="oh-workbench-header-toggle" type="button" {...retryButton(entry)}>
      <ZenStoryMark size={16} /><span>{t("shell.workbench.unread")}</span>
    </button>;
  }
  const label = t(open ? "shared.workbench.collapse" : "shell.workbench.open");
  return <WorkbenchTooltip label={label}>
    <button className="oh-workbench-header-toggle" type="button" aria-label={label} aria-expanded={open} onClick={() => { choose(open ? "closed" : "open"); }}>
      <ZenStoryMark size={16} /><span>{t("shell.workbench")}</span>
    </button>
  </WorkbenchTooltip>;
}

/** The way back into a closed workbench where DSH shows no Session header, as in a blank Session. */
export function WorkbenchLauncher({ sessionId }: { readonly sessionId: string }) {
  const { t } = useI18n();
  const { workbenchInHeader, workbenchToggle } = useClientRuntime();
  const inHeader = useSessionEntry(workbenchInHeader, sessionId);
  const entry = useSessionEntry(workbenchToggle, sessionId);
  if (inHeader || entry === undefined) return null;
  return entry.unread
    ? <button className="oh-story-launcher" type="button" {...retryButton(entry)}><ZenStoryMark size={15} /><b>{t("shell.workbench.unread")}</b></button>
    : <button className="oh-story-launcher" type="button" aria-label={t("shell.workbench.open")} onClick={() => { entry.choose("open"); }}>
      <ZenStoryMark size={15} /><b>{t("shell.workbench")}</b>
    </button>;
}
