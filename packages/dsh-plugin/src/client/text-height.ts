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

/** Shows the line being written again in a text box that gave up `room` at its end. Returns how far down the text that line ends. */
export function keepWrittenLine(box: HTMLTextAreaElement, room: number): number {
  const down = textHeight(box, box.selectionEnd);
  const below = down - box.scrollTop - box.clientHeight;
  const { paddingBottom, lineHeight } = getComputedStyle(box);
  const margin = Number.parseFloat(paddingBottom) || 0;
  // Further down than that room: the creator had scrolled away from the line. A new last line may have
  // stood a little below the edge already.
  if (below > margin && below <= margin + room + (Number.parseFloat(lineHeight) || 0)) box.scrollTop += below;
  return down;
}
