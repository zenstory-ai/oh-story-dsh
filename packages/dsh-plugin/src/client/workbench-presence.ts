import type { WorkbenchMode } from "./file-activity.js";

/**
 * DSH is a general Harness: one installed plugin must not turn every Session
 * into a writing surface. The workbench claims the conversation layout only for
 * a workspace that actually holds creative work, and the creator can always
 * take the layout back.
 */

export type WorkbenchPreference = "open" | "closed";

export interface WorkbenchWorkspace {
  readonly files: readonly unknown[];
  readonly games: readonly unknown[];
  readonly videos: readonly unknown[];
}

export interface WorkbenchPreferenceStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export function hasCreativeProject(workspace: WorkbenchWorkspace | undefined): boolean {
  if (workspace === undefined) return false;
  return workspace.files.length > 0
    || workspace.videos.length > 0
    || workspace.games.length > 0;
}

/** An explicit creator choice always wins over what the workspace happens to contain. */
export function resolveWorkbenchOpen(preference: WorkbenchPreference | undefined, creativeProject: boolean): boolean {
  return preference === undefined ? creativeProject : preference === "open";
}

export function workbenchPreferenceKey(cwd: string): string {
  return `oh-story.workbench.${cwd}`;
}

/** The DSH Session Store is not persisted, so the choice is kept per workspace instead. */
export function readWorkbenchPreference(storage: WorkbenchPreferenceStorage | undefined, cwd: string | undefined): WorkbenchPreference | undefined {
  if (storage === undefined || cwd === undefined) return undefined;
  let value: string | null;
  try { value = storage.getItem(workbenchPreferenceKey(cwd)); }
  catch { return undefined; }
  return value === "open" || value === "closed" ? value : undefined;
}

export function writeWorkbenchPreference(storage: WorkbenchPreferenceStorage | undefined, cwd: string | undefined, preference: WorkbenchPreference): void {
  if (storage === undefined || cwd === undefined) return;
  // Private windows and blocked site data refuse to persist; the Session still keeps the choice.
  try { storage.setItem(workbenchPreferenceKey(cwd), preference); }
  catch { /* the Session Store remains the in-session authority */ }
}

export function creativeWorkbenchKey(cwd: string): string {
  return `oh-story.creative.${cwd}`;
}

/**
 * The workbench last used on this workspace's creative work, or undefined when none was ever seen.
 * It lets the next visit reserve the layout before the files are read, and leaves every other
 * workspace alone.
 */
export function readCreativeWorkbench(storage: WorkbenchPreferenceStorage | undefined, cwd: string | undefined): WorkbenchMode | undefined {
  if (storage === undefined || cwd === undefined) return undefined;
  let value: string | null;
  try { value = storage.getItem(creativeWorkbenchKey(cwd)); }
  catch { return undefined; }
  return value === "story" || value === "drama" || value === "game" || value === "video" ? value : undefined;
}

export function writeCreativeWorkbench(storage: WorkbenchPreferenceStorage | undefined, cwd: string, workbench: WorkbenchMode | undefined): void {
  if (storage === undefined || readCreativeWorkbench(storage, cwd) === workbench) return;
  try { storage.setItem(creativeWorkbenchKey(cwd), workbench ?? ""); }
  catch { /* without site data the next visit waits for the files, as a first visit does */ }
}

export function dramaChatKey(cwd: string): string {
  return `oh-story.drama-chat.${cwd}`;
}

/** Whether 对话 was open beside the drama workbench when this workspace was last used here. */
export function readDramaChat(storage: WorkbenchPreferenceStorage | undefined, cwd: string): boolean | undefined {
  let value: string | null | undefined;
  try { value = storage?.getItem(dramaChatKey(cwd)); }
  catch { return undefined; }
  return value === "open" ? true : value === "closed" ? false : undefined;
}

export function writeDramaChat(storage: WorkbenchPreferenceStorage | undefined, cwd: string, open: boolean): void {
  try { storage?.setItem(dramaChatKey(cwd), open ? "open" : "closed"); }
  catch { /* the Session Store remains the in-session authority */ }
}

/** Reading the property itself throws when the browser blocks site data. */
export function workbenchPreferenceStorage(): WorkbenchPreferenceStorage | undefined {
  try { return globalThis.localStorage; }
  catch { return undefined; }
}

export const WELCOME_GUIDE_STORAGE_KEY = "oh-story.welcome-guide";

export interface WelcomeGuideResolutionInput {
  /** `welcomeGuide` from the Host config; undefined until DSH has delivered it. */
  readonly hostValue: boolean | undefined;
  readonly writable: boolean;
  readonly optimisticValue: boolean | undefined;
  readonly localPreference: WorkbenchPreference | undefined;
}

export function readWelcomeGuidePreference(storage: WorkbenchPreferenceStorage | undefined): WorkbenchPreference | undefined {
  if (storage === undefined) return undefined;
  let value: string | null;
  try { value = storage.getItem(WELCOME_GUIDE_STORAGE_KEY); }
  catch { return undefined; }
  return value === "open" || value === "closed" ? value : undefined;
}

export function writeWelcomeGuidePreference(storage: WorkbenchPreferenceStorage | undefined, enabled: boolean): void {
  if (storage === undefined) return;
  try { storage.setItem(WELCOME_GUIDE_STORAGE_KEY, enabled ? "open" : "closed"); }
  catch { /* in-memory state keeps the choice when site data is blocked */ }
}

/**
 * Whether the blank-session welcome guide may appear. The Host's `welcomeGuide` decides, and an
 * undelivered value keeps the guide hidden so a disabled one never flashes. Only where this browser
 * cannot write the Host setting does its own stored choice also count.
 */
export function resolveWelcomeGuideEnabled(input: WelcomeGuideResolutionInput): boolean {
  if (input.optimisticValue !== undefined) return input.optimisticValue;
  if (input.hostValue !== true) return false;
  return input.writable || input.localPreference !== "closed";
}
