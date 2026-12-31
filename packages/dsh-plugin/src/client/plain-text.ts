import { isValidElement, type ReactNode } from "react";
import { inline, parseMarkdownBlocks, type MarkdownBlock, type MarkdownListBlock } from "./markdown-preview.js";

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return (node as readonly ReactNode[]).map(textOf).join("");
  return isValidElement<{ readonly children?: ReactNode }>(node) ? textOf(node.props.children) : "";
}

/** One line of Markdown as it reads in the preview. */
export function plainLine(source: string): string {
  return textOf(inline(source, "plain"));
}

function listLines({ kind, items, start = 1 }: MarkdownListBlock): string[] {
  return items.flatMap(({ text, children = [] }, index) => [
    kind === "ol" ? `${String(start + index)}. ${plainLine(text)}` : plainLine(text), ...children.flatMap(listLines)
  ]);
}

function blockLines(block: MarkdownBlock): readonly string[] {
  switch (block.kind) {
    case "code": return block.lines;
    case "heading": return [plainLine(block.text)];
    case "quote":
    case "paragraph": return block.lines.map(plainLine);
    case "table": return [block.headers, ...block.rows].map((row) => row.map(plainLine).join("\t"));
    // A scene break stays as a wider gap.
    case "rule": return [""];
    default: return listLines(block);
  }
}

/** A Markdown manuscript as a reader sees it: no marks, no front matter and no comments. */
export function plainManuscript(markdown: string): string {
  return parseMarkdownBlocks(markdown).map((block) => blockLines(block).join("\n")).join("\n\n").replace(/^\n+|\n+$/gu, "");
}
