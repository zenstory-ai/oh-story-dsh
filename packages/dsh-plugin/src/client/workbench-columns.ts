import type { WorkbenchMode } from "./file-activity.js";
import type { WorkbenchPreferenceStorage } from "./workbench-presence.js";

const TREE_MIN = 180;
const DOCUMENT_MIN = 320;
const CHAT_MIN = 360;
/** Below this the document and Chat take turns; just above it the toolbar still fits one row beside Chat. */
const COMPACT_BELOW = 720;
const STORAGE_KEY = "oh-story.columns";

export type WorkbenchColumn = "tree" | "chat";
type ColumnWidths = Readonly<Partial<Record<WorkbenchColumn, number | undefined>>>;

export interface ColumnRange {
  readonly width: number;
  readonly min: number;
  readonly max: number;
}

/** A column is present only while it stands beside the document. */
export interface ColumnLayout extends Partial<Readonly<Record<WorkbenchColumn, ColumnRange>>> {
  /** One pane at a time. */
  readonly compact: boolean;
  /** The tree does not fit beside the document, so it slides over it. */
  readonly drawer: boolean;
}

export interface ColumnRequest {
  /** The width all columns share. */
  readonly width: number;
  readonly workbench: WorkbenchMode;
  readonly treeOpen: boolean;
  readonly chatOpen: boolean;
}

const clamp = (value: number, min: number, max: number): number => Math.round(Math.min(max, Math.max(min, value)));

/** As the room shrinks Chat gives way first, then the tree, then the tree becomes a drawer. */
export function columnLayout({ width, workbench, treeOpen, chatOpen }: ColumnRequest, preferred: ColumnWidths): ColumnLayout {
  if (width < COMPACT_BELOW) return { compact: true, drawer: true };
  const beside = width - DOCUMENT_MIN;
  const chatMin = chatOpen ? CHAT_MIN : 0;
  const drawer = beside - chatMin < TREE_MIN;
  const tree = treeOpen && !drawer ? clamp(preferred.tree ?? clamp(width * .175, 216, 232), TREE_MIN, beside - chatMin) : 0;
  const chat = chatOpen ? clamp(preferred.chat ?? Math.min(520, width * (workbench === "story" ? .4 : .34)), CHAT_MIN, beside - tree) : 0;
  return {
    compact: false,
    drawer,
    ...tree > 0 && { tree: { width: tree, min: TREE_MIN, max: beside - chat } },
    ...chat > 0 && { chat: { width: chat, min: CHAT_MIN, max: beside - tree } }
  };
}

function readWidths(storage: WorkbenchPreferenceStorage | undefined): ColumnWidths {
  try {
    const stored = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "{}") as Partial<Record<WorkbenchColumn, unknown>> | null;
    const width = (column: WorkbenchColumn): number | undefined => typeof stored?.[column] === "number" ? stored[column] : undefined;
    return { tree: width("tree"), chat: width("chat") };
  } catch { return {}; }
}

/** The open workbench's columns. Held outside React so that a drag renders its handle, not the workbench. */
export class WorkbenchColumns {
  private preferred: ColumnWidths;
  private request: ColumnRequest | undefined;
  private layout: ColumnLayout = { compact: false, drawer: false };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly storage: WorkbenchPreferenceStorage | undefined) {
    this.preferred = readWidths(storage);
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly get = (): ColumnLayout => this.layout;

  arrange(request: ColumnRequest): ColumnLayout {
    this.request = request;
    const next = columnLayout(request, this.preferred);
    if (JSON.stringify(next) !== JSON.stringify(this.layout)) {
      this.layout = next;
      for (const listener of [...this.listeners]) listener();
    }
    return this.layout;
  }

  /** `undefined` goes back to the default width. */
  resize(column: WorkbenchColumn, width: number | undefined): void {
    this.preferred = { ...this.preferred, [column]: width };
    if (this.request !== undefined) this.arrange(this.request);
  }

  save(): void {
    // Blocked site data refuses to persist; the page keeps the widths.
    try { this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.preferred)); }
    catch { /* see above */ }
  }
}
