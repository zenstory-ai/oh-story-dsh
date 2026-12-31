import { useEffect, useMemo, useState } from "react";
import { storyBook } from "../creative-paths.js";
import { isChapterPath } from "../manuscript.js";
import type { BookWords } from "../workspace-route.js";
import { json } from "./request-error.js";
import type { WorkspaceFile } from "./use-workspace.js";
import { endpoint } from "./workbench-ui.js";

export type { BookWords };

/**
 * The saved length of the whole book `selected` belongs to, counted by the Host and asked for again
 * when a chapter changes. Absent for a book of fewer than two chapters, whose length is already shown.
 */
export function useBookWords({ sessionId, files, selected, enabled }: {
  readonly sessionId: string;
  readonly files: readonly WorkspaceFile[] | undefined;
  readonly selected: string | undefined;
  readonly enabled: boolean;
}): BookWords | undefined {
  const book = selected === undefined ? "" : storyBook(selected);
  const [counted, setCounted] = useState<{ readonly sessionId: string; readonly book: string; readonly words: BookWords }>();
  const chapters = useMemo(() => {
    const listed = enabled ? files?.filter((file) => isChapterPath(file.path) && storyBook(file.path) === book) ?? [] : [];
    return listed.length < 2 ? "" : listed.map((file) => `${file.path}:${file.version}`).join("\n");
  }, [book, enabled, files]);
  useEffect(() => {
    if (chapters === "") return;
    const controller = new AbortController();
    void fetch(`${endpoint("book-words", sessionId)}&book=${encodeURIComponent(book)}`, { signal: controller.signal })
      .then((response) => json<BookWords>(response))
      .then((words) => { setCounted({ sessionId, book, words }); })
      // The count is an extra: without it the toolbar still shows the open document's length.
      .catch(() => undefined);
    return () => { controller.abort(); };
  }, [book, chapters, sessionId]);
  return chapters !== "" && counted?.sessionId === sessionId && counted.book === book ? counted.words : undefined;
}
