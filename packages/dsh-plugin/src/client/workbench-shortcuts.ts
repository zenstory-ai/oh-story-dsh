import type { ShortcutCommandId, Shortcuts } from "@deepseek-ai/dsh-client-shortcuts/client";
import { useEffect } from "react";
import { useClientRuntime } from "./client-runtime.js";
import type { DocumentBuffers } from "./document-buffers.js";
import { insideComposer } from "./dsh-dom-contract.js";
import { adjacentStoryChapters, type WorkbenchMode } from "./file-activity.js";
import { isHumanDraft } from "./game-workspace-types.js";
import type { I18nStore, PlainKey } from "./i18n.js";
import { useStableCallback } from "./use-stable-callback.js";
import type { WorkspaceFile } from "./use-workspace.js";
import type { WorkbenchPanes } from "./workbench-panes.js";

export type WorkbenchCommand = "save" | "toggleWorkbench" | "toggleDirectory" | "toggleReading" | "previousChapter" | "nextChapter";
/** What a command would do now; undefined leaves the key to the page and DSH. */
export type ResolveCommand = (command: WorkbenchCommand) => (() => void) | undefined;

/** Listed in DSH's 快捷键 without a key: every free combination may be the creator's own. */
const EDITABLE_COMMANDS: readonly { readonly command: Exclude<WorkbenchCommand, "save">; readonly id: string; readonly label: PlainKey }[] = [
  { command: "toggleWorkbench", id: "oh-story.workbench", label: "shell.shortcuts.workbench" },
  { command: "toggleDirectory", id: "oh-story.directory", label: "shell.shortcuts.directory" },
  { command: "toggleReading", id: "oh-story.reading", label: "shell.shortcuts.reading" },
  { command: "previousChapter", id: "oh-story.previousChapter", label: "shell.shortcuts.previousChapter" },
  { command: "nextChapter", id: "oh-story.nextChapter", label: "shell.shortcuts.nextChapter" }
];

/** What else finds a command in DSH's search. DSH reads it once, so both languages are always there. */
// not-ui: words to search for, in both languages
const SEARCH_WORDS: Readonly<Record<(typeof EDITABLE_COMMANDS)[number]["command"], readonly string[]>> = {
  toggleWorkbench: ["创作", "工作台", "creative", "workbench"],
  toggleDirectory: ["创作", "文件", "creative", "files"],
  toggleReading: ["创作", "预览", "编辑", "源码", "creative", "preview", "edit", "source"],
  previousChapter: ["创作", "章节", "creative", "chapter"],
  nextChapter: ["创作", "章节", "creative", "chapter"]
};

const onMac = (): boolean => /Mac|iPhone|iPad/u.test(navigator.platform);

/** The keycaps of {@link WorkbenchShortcuts}' save key on this device. */
export function saveKeys(): readonly string[] {
  return onMac() ? ["⌘", "S"] : ["Ctrl", "S"];
}

/** The workbench's keys. DSH's shortcut service owns the keyboard where there is one; else a window listener saves. */
export class WorkbenchShortcuts {
  private resolve: ResolveCommand | undefined;
  private service: Shortcuts | undefined;

  constructor(private readonly i18n: I18nStore) {}

  /** DSH calls a label again after a language switch, outside any render, so it asks the store each time. */
  private readonly label = (key: PlainKey) => (): string => this.i18n.getSnapshot().t(key);

  /** The mounted workbench answers the keys until it is disposed. */
  publish(resolve: ResolveCommand): () => void {
    this.resolve = resolve;
    return () => { if (this.resolve === resolve) this.resolve = undefined; };
  }

  connect(service: Shortcuts): () => void {
    this.service = service;
    const mac = service.platform === "macos";
    const save = { code: "KeyS", modifiers: ["primary"] } as const;
    // DSH reads physical keys and passes no letter on; this notes the letter before DSH sees the key.
    let letter = "";
    const noteLetter = (event: KeyboardEvent): void => { letter = event.key; };
    globalThis.addEventListener("keydown", noteLetter, true);
    const disposers = [
      service.registerFixed({
        id: "oh-story.save" as ShortcutCommandId,
        label: this.label("shell.shortcuts.save"),
        keys: service.describeBinding(save).keys,
        bindings: mac ? [save, { code: "KeyS", modifiers: ["control"] }] : [save],
        group: "application"
      }),
      // A fixed command is only listed and reserved; its owner reads the key. This runs before DSH's
      // own commands, so a combination the creator gave away earlier still saves here.
      service.observeFixedInput((input) => {
        if (input.type !== "keydown") return;
        const { code, control, meta, alt, shift, composing, defaultPrevented } = input.gesture;
        if (alt || shift || defaultPrevented || control === meta || (meta && !mac)) return;
        // As every DSH shortcut, the physical key; also the key typing s, on a layout with S elsewhere such as Dvorak.
        if (code !== "KeyS" && letter.toLocaleLowerCase() !== "s") return;
        if (input.context.region !== "terminal" && this.save(input.context.target, composing)) input.consume();
      }),
      ...EDITABLE_COMMANDS.map(({ command, id, label }) => service.register({
        id: id as ShortcutCommandId,
        label: this.label(label),
        aliases: SEARCH_WORDS[command],
        defaults: {},
        regions: ["page", "editable"],
        modals: [],
        resolve: () => {
          const run = this.resolve?.(command);
          return run === undefined ? { status: "pass" } : { status: "handled", run };
        }
      })),
      () => { globalThis.removeEventListener("keydown", noteLetter, true); }
    ];
    return () => {
      for (const dispose of disposers) dispose();
      this.service = undefined;
    };
  }

  /** ⌘S / Ctrl+S while DSH has no shortcut service. */
  listen(): () => void {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (this.service !== undefined || event.defaultPrevented) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === "s" && this.save(event.target)) event.preventDefault();
    };
    globalThis.addEventListener("keydown", onKeyDown);
    return () => { globalThis.removeEventListener("keydown", onKeyDown); };
  }

  /** Whether the key is the workbench's; text still being composed is not saved, nor is its key left to the browser. */
  private save(target: EventTarget | null, composing = false): boolean {
    const run = insideComposer(target) ? undefined : this.resolve?.("save");
    if (!composing) run?.();
    return run !== undefined;
  }
}

/** What each command means in the workbench on screen. */
export function useWorkbenchShortcuts({ open, canOpen, onOpenChange, workbench, panes, files, selected, onSelect, editing, buffersRef, savePath, onToggleReading }: {
  readonly open: boolean;
  /** There is creative work, or an error to read, behind the closed workbench. */
  readonly canOpen: boolean;
  readonly onOpenChange: (preference: "open" | "closed") => void;
  readonly workbench: WorkbenchMode;
  readonly panes: WorkbenchPanes;
  readonly files: readonly WorkspaceFile[] | undefined;
  readonly selected: string | undefined;
  readonly onSelect: (path: string) => void;
  /** The selected document's text is on screen. */
  readonly editing: boolean;
  readonly buffersRef: DocumentBuffers["buffersRef"];
  readonly savePath: (path: string) => Promise<void>;
  readonly onToggleReading: (() => void) | undefined;
}): void {
  const { shortcuts } = useClientRuntime();
  const resolve = useStableCallback<[WorkbenchCommand], (() => void) | undefined>((command) => {
    if (command === "toggleWorkbench") return open || canOpen ? () => { onOpenChange(open ? "closed" : "open"); } : undefined;
    if (!open) return undefined;
    if (command === "toggleReading") return onToggleReading;
    if (command === "toggleDirectory") return workbench === "drama" || workbench === "story" ? panes.toggleTree : undefined;
    if (command === "save") {
      const buffer = !editing || selected === undefined ? undefined : buffersRef.current[selected];
      if (selected !== undefined && buffer?.missing !== true && isHumanDraft(buffer)) return () => { void savePath(selected); };
      // While the Agent writes, or unsaved text is not on screen or has lost its file, the key does
      // nothing rather than opening the browser's own save dialog.
      return buffer?.source === "agent" || Object.values(buffersRef.current).some(isHumanDraft) ? () => undefined : undefined;
    }
    const chapters = workbench === "story" ? adjacentStoryChapters(files ?? [], selected) : {};
    const target = command === "previousChapter" ? chapters.prev : chapters.next;
    return target === undefined ? undefined : () => { onSelect(target); };
  });
  useEffect(() => shortcuts.publish(resolve), [resolve, shortcuts]);
}
