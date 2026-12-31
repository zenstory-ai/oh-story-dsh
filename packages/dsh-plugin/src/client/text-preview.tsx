import type { Ref, UIEventHandler } from "react";
import { useI18n } from "./i18n.js";

/** A `.txt` manuscript as paragraphs. Nothing in it is markup, so an indented line or a `*` stays what it is. */
export function TextPreview({ content, label, scrollRef, onScroll }: {
  readonly content: string;
  readonly label: string;
  readonly scrollRef?: Ref<HTMLElement> | undefined;
  readonly onScroll?: UIEventHandler<HTMLElement> | undefined;
}) {
  const { t } = useI18n();
  const paragraphs = content.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line !== "");
  if (paragraphs.length === 0) return <div className="oh-story-markdown-empty">{t("shell.preview.empty")}</div>;
  return <article ref={scrollRef} onScroll={onScroll} className="oh-story-markdown" aria-label={t("shell.preview.label", { label })}>
    {paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
  </article>;
}
