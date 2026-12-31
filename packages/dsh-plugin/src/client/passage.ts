import type { I18n } from "./i18n.js";
import { markdownHeading } from "./markdown-preview.js";
import { plainLine } from "./plain-text.js";

/** Text a creator selected in a document, and the heading it stands under. */
export interface Passage {
  readonly text: string;
  readonly section?: string | undefined;
}

function headingBefore(source: string, offset: number): string | undefined {
  let fenced = false;
  let section: string | undefined;
  for (const line of source.slice(0, source.indexOf("\n", offset) < 0 ? undefined : source.indexOf("\n", offset)).split("\n")) {
    if (/^(?:`{3,}|~{3,})/u.test(line)) fenced = !fenced;
    const heading = fenced ? undefined : markdownHeading(line);
    if (heading !== undefined) section = plainLine(heading.text).trim();
  }
  return section;
}

/** The narration segment, 第 N 段, that `node` is in. */
function segmentOf(node: Node): string | undefined {
  return (node instanceof Element ? node : node.parentElement)?.closest(".oh-video-script-document > section")?.querySelector("strong")?.textContent;
}

/** What shows a document's text to read, in any of the workbenches. */
const READING = ".oh-story-markdown, .oh-story-jsonl, .oh-video-script-document, .oh-video-readable-plan, .oh-game-source";

/** The selection inside the document `surface` shows, in its preview or its text box; undefined when none of its text is selected. */
export function selectedPassage(surface: HTMLElement | null, path: string): Passage | undefined {
  if (surface === null) return undefined;
  const box = [...surface.querySelectorAll<HTMLTextAreaElement>("textarea[data-document]")].find((item) => item.dataset.document === path);
  if (box !== undefined) {
    const text = box.value.slice(box.selectionStart, box.selectionEnd).trim();
    return text === "" ? undefined : { text, section: segmentOf(box) ?? headingBefore(box.value, box.selectionStart) };
  }
  const selection = surface.ownerDocument.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  const start = range.startContainer;
  const article = (start instanceof Element ? start : start.parentElement)?.closest(READING);
  if (article == null || !surface.contains(article)) return undefined;
  // A drag that leaves the document, or a triple click on its last paragraph, ends in whatever follows it.
  if (!article.contains(range.endContainer)) selection.setBaseAndExtent(start, range.startOffset, article, article.childNodes.length);
  const text = selection.toString().trim();
  if (text === "") return undefined;
  const section = segmentOf(start) ?? [...article.querySelectorAll("h1, h2, h3, h4, h5, h6")]
    .filter((heading) => heading.contains(start) || (heading.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
    .at(-1)?.textContent.trim();
  return { text, section };
}

/** The passage as the Agent reads it. */
export function passageText({ t }: I18n, { text, section }: Passage): string {
  return section === undefined || section === "" ? text : `${t("shell.passage.from", { section })}\n${text}`;
}
