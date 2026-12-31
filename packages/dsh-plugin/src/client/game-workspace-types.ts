import type { CreativeCanvasState } from "./creative-canvas.js";
import type { UiText } from "./i18n.js";

export interface GameProject {
  readonly id: string;
  readonly root: string;
  readonly title: string;
  readonly previewReady: boolean;
  /** The page is there, but not yet every stylesheet and script it loads. */
  readonly previewUnfinished?: boolean | undefined;
  readonly previewUrl?: string | undefined;
  readonly previewVersion: string;
}

export interface GameWorkspaceFile {
  readonly path: string;
  readonly bytes: number;
  readonly version: string;
  readonly kind: "text" | "media";
  readonly mimeType?: string | undefined;
}

export interface GameDocumentBuffer {
  readonly content: string;
  readonly saved: string;
  readonly source: "disk" | "human" | "agent";
  readonly version: string;
  readonly saving?: boolean | undefined;
  readonly error?: UiText | undefined;
  readonly errorDetail?: UiText | undefined;
  readonly missing?: boolean | undefined;
  /** The file changed under this draft. Without `theirs` the Agent is still writing the new version. */
  readonly conflict?: { readonly theirs?: string | undefined; readonly theirsVersion?: string | undefined; /** How often 保存 was pressed instead of an answer. */ readonly savePressed?: number | undefined } | undefined;
  /** The last conflict's answer and the draft it was given about, until the next edit or save. */
  readonly settled?: { readonly keptLocal: boolean; /** Only the rewritten lines were kept, inside the new version. */ readonly merged?: boolean; readonly draft: string; readonly saved: string; readonly version: string } | undefined;
}

const toLf = (text: string): string => text.replace(/\r\n?/gu, "\n");

/** A textarea reports `\n` for every line break; the text it shows must match what it reports. */
export function editorText(content: string): string {
  return content.includes("\r") ? toLf(content) : content;
}

/** Give edited text back the file's own line endings; an undo returns exactly what is on disk. */
export function editedContent(saved: string, value: string): string {
  if (!saved.includes("\r")) return value;
  const text = toLf(value);
  if (text === toLf(saved)) return saved;
  const crlf = saved.split("\r\n").length - 1;
  const bareLf = saved.split("\n").length - 1 - crlf;
  return crlf > bareLf ? text.replaceAll("\n", "\r\n") : text;
}

/** A local draft kept over another disk version takes that version's line endings, or keeps its own if that has none. */
export function keptDraft(theirs: string, draft: string): string {
  return theirs.includes("\n") ? editedContent(theirs, editorText(draft)) : draft;
}

/** Only the creator's edits can be saved. A streamed Agent preview may be a strict prefix. */
export function isHumanDraft(buffer: GameDocumentBuffer | undefined): boolean {
  // An undo back to the old disk text is still a draft until the pending save settles.
  return buffer?.source === "human" && (buffer.saving === true || buffer.conflict !== undefined || buffer.content !== buffer.saved);
}

export type GameCanvasState = CreativeCanvasState;

export const EMPTY_GAME_CANVAS: GameCanvasState = { positions: {} };
export type GameWorkspaceTab = "preview" | "canvas" | "design";
