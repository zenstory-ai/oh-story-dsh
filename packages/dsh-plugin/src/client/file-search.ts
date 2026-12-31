import { documentTitle } from "./file-tree.js";
import type { WorkspaceFile } from "./use-workspace.js";

/** Rows one search shows; a workspace may list up to 30,000 files. */
export const SEARCH_RESULT_LIMIT = 200;

export type FileGroupList = readonly (readonly [string, readonly WorkspaceFile[]])[];

export interface FileSearchResult {
  /** The matches under their creator groups, in tree order. */
  readonly groups: FileGroupList;
  readonly count: number;
  /** More files match than are listed. */
  readonly truncated: boolean;
}

/** 第007章 is found by 第7章, and the other way round. */
const plainNumbers = (text: string): string => text.replace(/(?<!\d)0+(?=\d)/gu, "");

/** Lowercase once per file list, so a keystroke only compares strings. */
export function createFileSearch(groups: FileGroupList): (query: string) => FileSearchResult {
  const index = groups.map(([directory, files]) => [directory, files.map((file) => {
    const text = `${documentTitle(file.path)}\n${file.path}`.toLocaleLowerCase();
    const plain = plainNumbers(text);
    return { file, text: plain === text ? text : `${text}\n${plain}` };
  })] as const);
  return (query) => {
    const wanted = query.trim().toLocaleLowerCase();
    const plain = plainNumbers(wanted);
    const found: [string, WorkspaceFile[]][] = [];
    let count = 0;
    if (wanted === "") return { groups: found, count, truncated: false };
    for (const [directory, files] of index) {
      const matches: WorkspaceFile[] = [];
      for (const { file, text } of files) {
        if (!text.includes(wanted) && !text.includes(plain)) continue;
        if (count === SEARCH_RESULT_LIMIT) {
          if (matches.length > 0) found.push([directory, matches]);
          return { groups: found, count, truncated: true };
        }
        matches.push(file);
        count += 1;
      }
      if (matches.length > 0) found.push([directory, matches]);
    }
    return { groups: found, count, truncated: false };
  };
}
