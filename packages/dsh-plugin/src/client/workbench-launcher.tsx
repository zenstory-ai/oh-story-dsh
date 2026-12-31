import { ZenStoryMark } from "./zenstory-mark.js";

/** The way back into a closed workbench. */
export function WorkbenchLauncher({ onOpen }: { readonly onOpen: () => void }) {
  return <button className="oh-story-launcher" type="button" title="打开创作工作台" aria-label="打开创作工作台" onClick={onOpen}>
    <ZenStoryMark size={15} /><b>创作工作台</b>
  </button>;
}

/** The same button while nothing could be read: it says so and asks again. */
export function WorkbenchRetryLauncher({ busy, onRetry }: { readonly busy: boolean; readonly onRetry: () => void }) {
  return <button className="oh-story-launcher" type="button" data-failed="" aria-disabled={busy} aria-busy={busy} onClick={() => { if (!busy) onRetry(); }}>
    <ZenStoryMark size={15} /><b>作品没读到，点此重试</b>
  </button>;
}

/**
 * A collapsed workbench returns the conversation to DSH untouched, so the only
 * measurement left is where that column sits: the launcher floats over its corner.
 */
export function trackLauncherSeam(scroller: HTMLElement): () => void {
  const publishSeam = (): void => {
    const box = scroller.getBoundingClientRect();
    scroller.style.setProperty("--oh-story-seam-top", `${String(box.top)}px`);
    scroller.style.setProperty("--oh-story-seam-right", `${String(scroller.ownerDocument.documentElement.clientWidth - box.right)}px`);
  };
  publishSeam();
  const seams = new ResizeObserver(publishSeam);
  seams.observe(scroller);
  const view = scroller.ownerDocument.defaultView;
  view?.addEventListener("resize", publishSeam);
  return () => {
    seams.disconnect();
    view?.removeEventListener("resize", publishSeam);
    scroller.style.removeProperty("--oh-story-seam-top");
    scroller.style.removeProperty("--oh-story-seam-right");
  };
}
