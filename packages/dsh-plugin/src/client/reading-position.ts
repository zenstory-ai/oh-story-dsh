/**
 * Where the creator is in one document. The preview and the source differ in height, so they share
 * `ratio`; `scrollTop` is the source's exact offset, dropped once the preview has moved on.
 */
export interface ReadingPosition {
  readonly ratio: number;
  readonly scrollTop?: number | undefined;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

interface ScrollBox {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export function scrollRatio(box: ScrollBox): number {
  const range = box.scrollHeight - box.clientHeight;
  return range <= 0 ? 0 : Math.min(1, Math.max(0, box.scrollTop / range));
}

export function scrollTopForRatio(box: ScrollBox, ratio: number): number {
  return ratio * Math.max(0, box.scrollHeight - box.clientHeight);
}

/** Record a preview scroll; the one our own restore causes is not a move and keeps the exact source offset. */
export function positionAfterPreviewScroll(previous: ReadingPosition | undefined, box: ScrollBox): ReadingPosition {
  if (previous !== undefined && Math.abs(box.scrollTop - scrollTopForRatio(box, previous.ratio)) <= 1) return previous;
  return { selectionStart: 0, selectionEnd: 0, ...previous, ratio: scrollRatio(box), scrollTop: undefined };
}

/** The width text wraps at. Side padding changes with the layout while the box itself keeps its width. */
export function textWidth(element: HTMLElement): number {
  const style = getComputedStyle(element);
  return element.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0);
}
