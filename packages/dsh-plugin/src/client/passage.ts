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

/** The selection inside the document `surface` shows, in its preview or its text box; undefined when none of its text is selected. */
export function selectedPassage(surface: HTMLElement | null, path: string): Passage | undefined {
  if (surface === null) return undefined;
  const box = [...surface.querySelectorAll<HTMLTextAreaElement>("textarea[data-document]")].find((item) => item.dataset.document === path);
  if (box !== undefined) {
    const text = box.value.slice(box.selectionStart, box.selectionEnd).trim();
    return text === "" ? undefined : { text, section: headingBefore(box.value, box.selectionStart) };
  }
  const selection = surface.ownerDocument.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  const start = range.startContainer;
  const article = (start instanceof Element ? start : start.parentElement)?.closest(".oh-story-markdown");
  // A triple click on the last paragraph ends at the start of whatever follows the document.
  if (article == null || !surface.contains(article) || (!article.contains(range.endContainer) && range.endOffset !== 0)) return undefined;
  const text = selection.toString().trim();
  if (text === "") return undefined;
  const section = [...article.querySelectorAll("h1, h2, h3, h4, h5, h6")]
    .filter((heading) => heading.contains(start) || (heading.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
    .at(-1)?.textContent.trim();
  return { text, section };
}

/** The passage as the Agent reads it. */
export function passageText({ text, section }: Passage): string {
  return section === undefined || section === "" ? text : `选自「${section}」：\n${text}`;
}
