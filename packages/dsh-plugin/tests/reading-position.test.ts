import { describe, expect, it } from "vitest";
import { positionAfterPreviewScroll, scrollRatio, scrollTopForRatio } from "../src/client/reading-position.js";

const box = (scrollTop: number, scrollHeight = 4_800, clientHeight = 800) => ({ scrollTop, scrollHeight, clientHeight });

describe("reading position", () => {
  it("carries a position between two renderings of different height", () => {
    const ratio = scrollRatio(box(1_000));
    expect(ratio).toBe(0.25);
    expect(scrollTopForRatio(box(0, 8_800), ratio)).toBe(2_000);
  });

  it("stays at the top of a document that does not scroll", () => {
    expect(scrollRatio(box(0, 500, 800))).toBe(0);
    expect(scrollTopForRatio(box(0, 500, 800), 0.5)).toBe(0);
  });

  it("keeps the exact source offset until the preview is really scrolled", () => {
    const source = { ratio: 0.25, scrollTop: 1_234, selectionStart: 7, selectionEnd: 9 };
    // The browser rounds the scroll our own restore asked for, then reports it as a scroll event.
    expect(positionAfterPreviewScroll(source, box(1_000.6))).toBe(source);
    expect(positionAfterPreviewScroll(source, box(2_000))).toEqual({ ratio: 0.5, scrollTop: undefined, selectionStart: 7, selectionEnd: 9 });
    expect(positionAfterPreviewScroll(undefined, box(2_000))).toEqual({ ratio: 0.5, scrollTop: undefined, selectionStart: 0, selectionEnd: 0 });
  });
});
