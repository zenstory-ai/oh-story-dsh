import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";
import { useClientRuntime, type SessionRegistry } from "./client-runtime.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { ZenStoryMark } from "./zenstory-mark.js";

function useSessionEntry<T>(registry: SessionRegistry<T>, sessionId: string): T {
  const get = useCallback(() => registry.get(sessionId), [registry, sessionId]);
  return useSyncExternalStore(registry.subscribe, get, get);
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
  const { open, error, choose } = entry;
  const label = open ? "收起创作工作台" : "打开创作工作台";
  return <WorkbenchTooltip label={open ? label : error ?? label}>
    <button className="oh-workbench-header-toggle" type="button" aria-label={label} aria-expanded={open} onClick={() => { choose(open ? "closed" : "open"); }}>
      <ZenStoryMark size={16} /><span>创作工作台</span>
    </button>
  </WorkbenchTooltip>;
}

/** The way back into a closed workbench where DSH shows no Session header, as in a blank Session. */
export function WorkbenchLauncher({ sessionId, error, onOpen }: { readonly sessionId: string; readonly error: string | undefined; readonly onOpen: () => void }) {
  if (useSessionEntry(useClientRuntime().workbenchInHeader, sessionId)) return null;
  return <button className="oh-story-launcher" type="button" title={error ?? "打开创作工作台"} aria-label="打开创作工作台" onClick={onOpen}>
    <ZenStoryMark size={15} /><b>创作工作台</b>
  </button>;
}
