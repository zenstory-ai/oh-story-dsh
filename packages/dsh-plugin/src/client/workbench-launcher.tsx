import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";
import { useClientRuntime, type SessionRegistry, type WorkbenchToggleEntry } from "./client-runtime.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { ZenStoryMark } from "./zenstory-mark.js";

function useSessionEntry<T>(registry: SessionRegistry<T>, sessionId: string): T {
  const get = useCallback(() => registry.get(sessionId), [registry, sessionId]);
  return useSyncExternalStore(registry.subscribe, get, get);
}

const UNREAD_LABEL = "作品没读到，点此重试";

/** While nothing could be read, the closed workbench's button says so and asks again instead of opening. */
function retryButton({ busy, retry }: WorkbenchToggleEntry) {
  return { "data-failed": "", "aria-busy": busy, "aria-disabled": busy, onClick: () => { if (!busy) retry(); } };
}

/** Opens and closes the workbench from DSH's Session header. */
export function WorkbenchHeaderToggle({ sessionId }: { readonly sessionId: string }) {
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
      <ZenStoryMark size={16} /><span>{UNREAD_LABEL}</span>
    </button>;
  }
  const label = open ? "收起创作工作台" : "打开创作工作台";
  return <WorkbenchTooltip label={label}>
    <button className="oh-workbench-header-toggle" type="button" aria-label={label} aria-expanded={open} onClick={() => { choose(open ? "closed" : "open"); }}>
      <ZenStoryMark size={16} /><span>创作工作台</span>
    </button>
  </WorkbenchTooltip>;
}

/** The way back into a closed workbench where DSH shows no Session header, as in a blank Session. */
export function WorkbenchLauncher({ sessionId }: { readonly sessionId: string }) {
  const { workbenchInHeader, workbenchToggle } = useClientRuntime();
  const inHeader = useSessionEntry(workbenchInHeader, sessionId);
  const entry = useSessionEntry(workbenchToggle, sessionId);
  if (inHeader || entry === undefined) return null;
  return entry.unread
    ? <button className="oh-story-launcher" type="button" {...retryButton(entry)}><ZenStoryMark size={15} /><b>{UNREAD_LABEL}</b></button>
    : <button className="oh-story-launcher" type="button" title="打开创作工作台" aria-label="打开创作工作台" onClick={() => { entry.choose("open"); }}>
      <ZenStoryMark size={15} /><b>创作工作台</b>
    </button>;
}
