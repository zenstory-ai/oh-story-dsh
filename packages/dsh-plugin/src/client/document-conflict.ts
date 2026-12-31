import { keptDraft, type GameDocumentBuffer } from "./game-workspace-types.js";
import { mergeTimelineLines } from "./timeline-lines.js";

/**
 * A draft beside the text now on disk. It is only a question when that is neither the draft itself, saved although
 * the answer got lost, nor the text the draft started from: a file can come back, or be written again, unchanged.
 * Rewritten lines of a film go into the new version, unless one was rewritten there too.
 */
export function draftOverDisk(draft: GameDocumentBuffer, disk: { readonly content: string; readonly version: string }): GameDocumentBuffer {
  if (draft.content === disk.content) return { content: disk.content, saved: disk.content, source: "disk", version: disk.version };
  const kept = { ...draft, missing: false, error: undefined, conflict: undefined };
  if (draft.version === disk.version) return kept;
  if (draft.saved === disk.content) return { ...kept, version: disk.version };
  const merged = mergeTimelineLines(draft.saved, draft.content, disk.content);
  return merged !== undefined ? { ...kept, content: merged, saved: disk.content, version: disk.version } : { ...kept, conflict: { theirs: disk.content, theirsVersion: disk.version } };
}

/** Answer a conflict. The buffer keeps the creator's draft as it was, so 撤销 can ask the question again. */
export function settleConflict(buffer: GameDocumentBuffer, keepLocal: boolean): GameDocumentBuffer {
  const { theirs, theirsVersion } = buffer.conflict ?? {};
  if (theirs === undefined || theirsVersion === undefined) return buffer;
  const merged = keepLocal ? mergeTimelineLines(buffer.saved, buffer.content, theirs, true) : undefined;
  const settled = { keptLocal: keepLocal, merged: merged !== undefined, draft: buffer.content, saved: buffer.saved, version: buffer.version };
  return keepLocal
    ? { ...buffer, content: merged ?? keptDraft(theirs, buffer.content), saved: theirs, version: theirsVersion, source: "human", conflict: undefined, settled }
    : { content: theirs, saved: theirs, source: "disk", version: theirsVersion, settled };
}

/** 撤销: the draft byte for byte, asked again against the version that is on disk now. */
export function reopenConflict(buffer: GameDocumentBuffer): GameDocumentBuffer {
  if (buffer.settled === undefined) return buffer;
  const { draft, saved, version } = buffer.settled;
  return { content: draft, saved, version, source: "human", conflict: { theirs: buffer.saved, theirsVersion: buffer.version } };
}

export type ParagraphDiff =
  | { readonly side: "same"; readonly count: number }
  | { readonly side: "mine" | "theirs"; readonly text: string };

/** Above this many cells the middle of two texts is shown as replaced: a quadratic table would freeze the page. */
const MAX_DIFF_CELLS = 1_000_000;

function paragraphs(text: string): string[] {
  return text.split(/\r\n?|\n/u).map((line) => line.trimEnd()).filter((line) => line !== "");
}

/** The paragraphs only one version has, in reading order, with the shared runs between them counted. */
export function diffParagraphs(mineText: string, theirsText: string): readonly ParagraphDiff[] {
  const mine = paragraphs(mineText);
  const theirs = paragraphs(theirsText);
  let start = 0;
  while (start < mine.length && start < theirs.length && mine[start] === theirs[start]) start += 1;
  let mineEnd = mine.length;
  let theirsEnd = theirs.length;
  while (mineEnd > start && theirsEnd > start && mine[mineEnd - 1] === theirs[theirsEnd - 1]) { mineEnd -= 1; theirsEnd -= 1; }

  const rows: ParagraphDiff[] = [];
  const same = (count: number): void => {
    const last = rows.at(-1);
    if (count === 0) return;
    if (last?.side === "same") rows[rows.length - 1] = { side: "same", count: last.count + count };
    else rows.push({ side: "same", count });
  };
  same(start);
  const height = mineEnd - start;
  const width = theirsEnd - start;
  // common[i][j]: the longest common run of paragraphs from mine[start + i] and theirs[start + j] on.
  const common = height * width > MAX_DIFF_CELLS ? undefined : Array.from({ length: height + 1 }, () => new Uint32Array(width + 1));
  if (common !== undefined) {
    for (let i = height - 1; i >= 0; i -= 1) {
      for (let j = width - 1; j >= 0; j -= 1) {
        common[i]![j] = mine[start + i] === theirs[start + j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
      }
    }
  }
  let i = 0;
  let j = 0;
  while (i < height || j < width) {
    if (common !== undefined && i < height && j < width && mine[start + i] === theirs[start + j]) { same(1); i += 1; j += 1; }
    else if (i < height && (common === undefined || j >= width || common[i + 1]![j]! >= common[i]![j + 1]!)) { rows.push({ side: "mine", text: mine[start + i]! }); i += 1; }
    else { rows.push({ side: "theirs", text: theirs[start + j]! }); j += 1; }
  }
  same(mine.length - mineEnd);
  return rows;
}
