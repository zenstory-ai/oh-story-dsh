/** How far down a text box the line at `offset` ends, soft wraps included. It lays the text out again, so ask once and not for every key. */
export function textHeight(box: HTMLTextAreaElement, offset: number): number {
  const copy = box.cloneNode(false) as HTMLTextAreaElement;
  copy.removeAttribute("aria-label");
  copy.style.cssText = `position:absolute;visibility:hidden;width:${String(box.offsetWidth)}px;height:0;min-height:0;`;
  copy.value = box.value.slice(0, offset);
  box.after(copy);
  const height = copy.scrollHeight;
  copy.remove();
  return height;
}
