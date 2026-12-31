import { useCallback, useLayoutEffect, useRef, type UIEvent } from "react";
import type { GameDocumentBuffer } from "./game-workspace-types.js";
import { positionAfterPreviewScroll, scrollRatio, scrollTopForRatio, textWidth, type ReadingPosition } from "./reading-position.js";
import type { WorkbenchMemory } from "./workbench-memory.js";

/** Keeps the reader's place in every document across files, modes, saves and column widths. */
export function useReadingPosition({ selected, buffer, editorMode, dramaCanvasActive }: {
  readonly selected: string | undefined;
  readonly buffer: GameDocumentBuffer | undefined;
  readonly editorMode: WorkbenchMemory["editorMode"];
  readonly dramaCanvasActive: boolean;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLElement | null>(null);
  const previewObserver = useRef<ResizeObserver | undefined>(undefined);
  const editorPositions = useRef(new Map<string, ReadingPosition>());
  const previewWidth = useRef<number | undefined>(undefined);
  const editorReady = buffer !== undefined && buffer.missing !== true;

  const rememberEditorPosition = useCallback((): void => {
    const element = textareaRef.current;
    if (element === null || selected === undefined || element.getAttribute("aria-label") !== selected) return;
    editorPositions.current.set(selected, {
      ratio: scrollRatio(element),
      scrollTop: element.scrollTop,
      selectionStart: element.selectionStart,
      selectionEnd: element.selectionEnd
    });
  }, [selected]);
  // The preview gets its real text width after the first layout, and again whenever 对话 or 目录
  // toggles; text reflows each time, so put the same paragraph back.
  const attachPreview = useCallback((preview: HTMLElement | null): void => {
    previewRef.current = preview;
    previewObserver.current?.disconnect();
    previewWidth.current = undefined;
    if (preview === null || selected === undefined) return;
    const restore = (): void => { preview.scrollTop = scrollTopForRatio(preview, editorPositions.current.get(selected)?.ratio ?? 0); };
    restore();
    if (typeof ResizeObserver === "undefined") return;
    previewWidth.current = textWidth(preview);
    previewObserver.current = new ResizeObserver(() => {
      const width = textWidth(preview);
      // A height change (a notice coming or going) reflows nothing and must not move the reader.
      if (width === previewWidth.current) return;
      previewWidth.current = width;
      if (preview.clientWidth > 0) restore();
    });
    previewObserver.current.observe(preview);
  }, [selected]);
  const rememberPreviewPosition = (event: UIEvent<HTMLElement>): void => {
    // A scroll at a width not laid out yet is the browser clamping, not the creator reading on.
    if (selected === undefined || (previewWidth.current !== undefined && textWidth(event.currentTarget) !== previewWidth.current)) return;
    editorPositions.current.set(selected, positionAfterPreviewScroll(editorPositions.current.get(selected), event.currentTarget));
  };

  const restoreTrigger = useRef<{
    readonly selected?: string | undefined;
    readonly mode?: WorkbenchMemory["editorMode"] | undefined;
    readonly ready?: boolean | undefined;
    readonly diskVersion?: string | undefined;
  }>({});

  useLayoutEffect(() => {
    const prev = restoreTrigger.current;
    const isDiskUpdate = buffer?.source === "disk" && buffer.version !== prev.diskVersion;
    const ready = editorReady && !dramaCanvasActive;
    const isViewChange = selected !== prev.selected || editorMode !== prev.mode || ready !== prev.ready;
    restoreTrigger.current = {
      selected,
      mode: editorMode,
      ready,
      diskVersion: buffer?.source === "disk" ? buffer.version : prev.diskVersion
    };
    if (selected === undefined || !ready) return;
    const position = editorPositions.current.get(selected);
    const preview = previewRef.current;
    if (preview !== null) {
      if (isViewChange) preview.scrollTop = scrollTopForRatio(preview, position?.ratio ?? 0);
      // The text grew or shrank under the reader, so the same place is now a different ratio.
      else if (preview.clientWidth > 0) editorPositions.current.set(selected, { selectionStart: 0, selectionEnd: 0, ...position, ratio: scrollRatio(preview) });
      return;
    }
    if (!isViewChange && !isDiskUpdate) return;
    const element = textareaRef.current;
    if (element === null) return;
    if (position?.scrollTop !== undefined) {
      const end = Math.min(position.selectionEnd, element.value.length);
      element.setSelectionRange(Math.min(position.selectionStart, end), end);
    } else if (position !== undefined) {
      // A moved preview invalidates the old selection. Typing must never replace offscreen text.
      const offset = Math.round(position.ratio * element.value.length);
      const caret = offset > 0 && (element.value.codePointAt(offset - 1) ?? 0) > 0xffff ? offset + 1 : offset;
      element.setSelectionRange(caret, caret);
    }
    element.scrollTop = position?.scrollTop ?? scrollTopForRatio(element, position?.ratio ?? 0);
  }, [buffer?.content, buffer?.source, buffer?.version, dramaCanvasActive, editorMode, editorReady, selected]);
  return { textareaRef, attachPreview, rememberEditorPosition, rememberPreviewPosition, editorPositions };
}

export type ReadingPositionControls = ReturnType<typeof useReadingPosition>;
