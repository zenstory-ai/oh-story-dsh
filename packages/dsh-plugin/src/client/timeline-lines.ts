import { MAX_SEGMENTS } from "../video-narrative.js";

export type TimelineLines = "timeline" | "subtitle";

export interface NarrationRow {
  readonly index: number;
  /** Which line it is, also after others were added or removed around it. */
  readonly key: string;
  readonly narration: string;
  readonly start: number;
  readonly end?: number | undefined;
  /** What the voice was given to read, when that is not simply the words shown. */
  readonly reading?: string | undefined;
}

function fields(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : undefined;
}

/** `spoken_text` that spells out numbers or carries voice tags, unlike one that repeats `text`. */
function separateReading(text: unknown, spoken: unknown): string | undefined {
  return typeof text === "string" && typeof spoken === "string" && text.trim() !== "" && spoken.trim() !== "" && spoken.trim() !== text.trim() ? spoken : undefined;
}

/** The words a line shows: its `text`, or its `spoken_text` where that is empty. */
function shownWords(line: Readonly<Record<string, unknown>> | undefined): unknown {
  return typeof line?.text === "string" && (line.text.trim() !== "" || typeof line.spoken_text !== "string") ? line.text : line?.spoken_text;
}

/** A line's id as text, or an empty string where it has none. */
function lineId(line: Readonly<Record<string, unknown>> | undefined): string {
  return typeof line?.id === "string" || typeof line?.id === "number" ? String(line.id) : "";
}

/** What tts.py calls a line without an id. It only says which line that is while none was added or removed. */
function placeId(index: number): string {
  return `n${String(index + 1)}`;
}

/** The narration of `timeline.json`, or its subtitles while nothing is voiced. */
function timelineLines(content: string): { readonly source: TimelineLines; readonly lines: readonly (Readonly<Record<string, unknown>> | undefined)[] } | undefined {
  try {
    const document = fields(JSON.parse(content));
    const narration = fields(document?.audio)?.narration;
    const voiced = Array.isArray(narration) && narration.length > 0;
    const lines: unknown = voiced ? narration : document?.subtitles;
    return Array.isArray(lines) && lines.length <= MAX_SEGMENTS ? { source: voiced ? "timeline" : "subtitle", lines: lines.map(fields) } : undefined;
  } catch { return undefined; }
}

/** The spoken lines of `timeline.json` as the editor shows them. */
export function timelineRows(content: string): { readonly source: TimelineLines; readonly rows: readonly NarrationRow[] } {
  const { source, lines } = timelineLines(content) ?? { source: "timeline" as const, lines: [] };
  const voiced = source === "timeline";
  const names = lines.map((line, index) => lineId(line) || placeId(index));
  const rows = lines.flatMap((line, index): NarrationRow[] => {
    const start = voiced ? line?.at : line?.start;
    if (line === undefined || typeof start !== "number" || !Number.isFinite(start)) return [];
    if (!voiced && line.style !== undefined && line.style !== "" && line.style !== "narration") return [];
    const text = shownWords(line);
    if (typeof text !== "string") return [];
    const end = voiced ? typeof line.duration === "number" ? start + line.duration : line.end : line.end;
    const name = names[index]!;
    return [{ index, key: names.indexOf(name) === index ? name : `${name}#${String(index)}`, narration: text, start, end: typeof end === "number" && end > start ? end : undefined, reading: separateReading(line.text, line.spoken_text) }];
  });
  return { source, rows };
}

type SourceRange = readonly [start: number, end: number];

/** Find one direct child of a validated JSON container without reserializing its source. */
function jsonChildRange(content: string, start: number, key: string | number): SourceRange | undefined {
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}[\]:,]|[^\s"{}[\]:,]+/gu;
  const nested = /"(?:[^"\\]|\\[\s\S])*"|[{}[\]]/gu;
  tokens.lastIndex = start;
  const next = () => tokens.exec(content);
  const array = typeof key === "number";
  if (next()?.[0] !== (array ? "[" : "{")) return undefined;
  let match: SourceRange | undefined;
  for (let index = 0; ; index += 1) {
    const member = next();
    if (member === null || member[0] === "]" || member[0] === "}") break;
    const name: unknown = array ? index : JSON.parse(member[0]);
    if (!array) next(); // Skip the colon before the property value.
    const value = array ? member : next();
    if (value === null) break;
    // Everything inside a nested value but its strings and brackets can be passed over: this runs on every keystroke.
    nested.lastIndex = tokens.lastIndex;
    for (let depth = value[0] === "[" || value[0] === "{" ? 1 : 0; depth > 0;) {
      const token = nested.exec(content)?.[0];
      if (token === undefined) return undefined;
      if (token === "[" || token === "{") depth += 1;
      else if (token === "]" || token === "}") depth -= 1;
    }
    tokens.lastIndex = nested.lastIndex;
    // JSON.parse uses the last value when an object property is repeated.
    if (name === key) {
      match = [value.index, tokens.lastIndex];
      if (array) return match;
    }
    if (next()?.[0] !== ",") break;
  }
  return match;
}

export function narrationTextRange(content: string, row: number, source: "timeline" | "narration" | "subtitle"): SourceRange | undefined {
  try {
    JSON.parse(content);
    let rowsStart = 0;
    if (source === "subtitle") {
      const subtitles = jsonChildRange(content, 0, "subtitles");
      if (subtitles === undefined) return undefined;
      rowsStart = subtitles[0];
    } else if (source === "timeline") {
      const audio = jsonChildRange(content, 0, "audio");
      const rows = audio === undefined ? undefined : jsonChildRange(content, audio[0], "narration");
      if (rows === undefined) return undefined;
      rowsStart = rows[0];
    }
    const item = jsonChildRange(content, rowsStart, row);
    if (item === undefined) return undefined;
    let empty: SourceRange | undefined;
    for (const field of source === "narration" ? ["narration"] : source === "subtitle" ? ["text"] : ["text", "spoken_text"]) {
      const value = jsonChildRange(content, item[0], field);
      if (value === undefined || content[value[0]] !== '"') continue;
      const text = JSON.parse(content.slice(...value)) as string;
      const range: SourceRange = [value[0] + 1, value[1] - 1];
      if (text.trim() !== "") return range;
      empty ??= range;
    }
    return empty;
  } catch { return undefined; }
}

/** The string values of one line, and of the `recap.items` entry with its id: `plan.py voice` writes the narration of a long film from there. */
function lineLiterals(json: string, row: number, source: TimelineLines) {
  try {
    const document = fields(JSON.parse(json));
    const find = (...path: (string | number)[]) => path.reduce<SourceRange | undefined>((range, key) => range === undefined ? undefined : jsonChildRange(json, range[0], key), [0, json.length]);
    const strings = (item: SourceRange | undefined) => item === undefined ? [] : ["text", "spoken_text"].flatMap((field) => {
      const range = jsonChildRange(json, item[0], field);
      return range === undefined || json[range[0]] !== '"' ? [] : [{ field, range, raw: json.slice(...range) }];
    });
    const line = strings(source === "subtitle" ? find("subtitles", row) : find("audio", "narration", row));
    if (line.length === 0) return undefined;
    const narration = source === "subtitle" ? undefined : fields(document?.audio)?.narration;
    const id = Array.isArray(narration) ? lineId(fields(narration[row])) : "";
    const items = fields(document?.recap)?.items;
    const planned = id === "" || !Array.isArray(items) ? -1 : items.map(fields).findIndex((item) => item?.type === "narr" && lineId(item) === id);
    return { line, planned: planned < 0 ? [] : strings(find("recap", "items", planned)) };
  } catch { return undefined; }
}

/**
 * Change the words of one timeline line and nothing else: every other byte, times included, stays.
 * `spoken_text` follows only where it repeats `text`: a reading of its own cannot be derived from the
 * new words, so it stays for the Agent to adapt, and is empty only while the line is. Undoing an edit
 * brings the line back as saved.
 */
export function editTimelineLine(content: string, row: number, text: string, saved: string, source: TimelineLines = "timeline"): string | undefined {
  const current = lineLiterals(content, row, source);
  if (current === undefined) return undefined;
  const before = lineLiterals(saved, row, source) ?? current;
  type Literals = typeof current.line;
  const words = (literals: Literals): Readonly<Record<string, unknown>> => Object.fromEntries(literals.map(({ field, raw }) => [field, JSON.parse(raw) as unknown]));
  const undone = shownWords(words(before.line)) === text;
  const changes = (now: Literals, then: Literals) => {
    const { text: shown, spoken_text: spoken } = words(then.length > 0 ? then : now);
    const keepsReading = text.trim() !== "" && separateReading(shown, spoken) !== undefined;
    return now.map(({ field, range, raw }) => {
      const old = then.find((item) => item.field === field)?.raw;
      if (keepsReading && field === "spoken_text") return { range, raw: (JSON.parse(raw) as string).trim() === "" ? old ?? raw : raw };
      return { range, raw: (undone ? old : undefined) ?? JSON.stringify(text) };
    });
  };
  return [...changes(current.line, before.line), ...changes(current.planned, before.planned)]
    .sort((left, right) => right.range[0] - left.range[0])
    .reduce((json, { range, raw }) => `${json.slice(0, range[0])}${raw}${json.slice(range[1])}`, content);
}

/**
 * The lines the creator rewrote, put into the version now on disk, which keeps its voices, times and
 * other lines. Undefined where that cannot be done: the draft changed more than words, a line is gone,
 * the ids were given out anew, or a line was rewritten on disk as well and `keepMine` does not say whose
 * words count.
 */
export function mergeTimelineLines(saved: string, draft: string, theirs: string, keepMine = false): string | undefined {
  if (draft === saved) return undefined;
  const [before, mine, after] = [saved, draft, theirs].map(timelineLines);
  if (before === undefined || mine === undefined || after === undefined || mine.source !== before.source || after.source !== before.source) return undefined;
  const names = ({ lines }: typeof before): string[] => lines.map((line, index) => lineId(line) || (lines.length === before.lines.length ? placeId(index) : ""));
  const [ourNames, theirNames] = [names(before), names(after)];
  // Words that now stand under another id say that the lines were numbered again: an id no longer tells which line is meant.
  const renumbered = before.lines.some((line, index) => {
    const words = shownWords(line);
    return shownWords(after.lines[theirNames.indexOf(ourNames[index]!)]) !== words
      && after.lines.some((other, row) => shownWords(other) === words && shownWords(before.lines[ourNames.indexOf(theirNames[row]!)]) !== words);
  });
  if (renumbered) return undefined;
  let edited: string | undefined = saved;
  let merged: string | undefined = theirs;
  for (const [index, name] of ourNames.entries()) {
    const [was, text] = [shownWords(before.lines[index]), shownWords(mine.lines[index])];
    if (text === was) continue;
    const row = theirNames.indexOf(name);
    if (typeof text !== "string" || row < 0 || row !== theirNames.lastIndexOf(name)) return undefined;
    const now = shownWords(after.lines[row]);
    if (!keepMine && now !== was && now !== text) return undefined;
    edited = editTimelineLine(edited, index, text, saved, before.source);
    merged = editTimelineLine(merged, row, text, theirs, before.source);
    if (edited === undefined || merged === undefined) return undefined;
  }
  return edited === draft ? merged : undefined;
}

/** Where 改稿 should select the chosen narration value in raw timeline.json. */
export function timelineNarrationRange(content: string, row: number): SourceRange | undefined {
  return narrationTextRange(content, row, "timeline");
}
