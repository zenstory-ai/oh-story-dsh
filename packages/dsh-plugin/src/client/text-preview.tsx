import type { Ref, UIEventHandler } from "react";

/** A `.txt` manuscript as paragraphs. Nothing in it is markup, so an indented line or a `*` stays what it is. */
export function TextPreview({ content, label, scrollRef, onScroll }: {
  readonly content: string;
  readonly label: string;
  readonly scrollRef?: Ref<HTMLElement> | undefined;
  readonly onScroll?: UIEventHandler<HTMLElement> | undefined;
}) {
  const paragraphs = content.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line !== "");
  if (paragraphs.length === 0) return <div className="oh-story-markdown-empty">这份文稿还是空的。</div>;
  return <article ref={scrollRef} onScroll={onScroll} className="oh-story-markdown" aria-label={`${label} 渲染预览`}>
    {paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
  </article>;
}
