import { createContext, useContext } from "react";
import { JobsLink } from "./background-work.js";
import { I18nStore } from "./i18n.js";
import { WelcomeGuideController } from "./welcome-guide.js";
import { WorkbenchColumns } from "./workbench-columns.js";
import { workbenchPreferenceStorage, type WorkbenchPreference } from "./workbench-presence.js";
import { createWorkbenchModesStore } from "./workbench-settings.js";
import { WorkbenchShortcuts } from "./workbench-shortcuts.js";

/** Ignore a late preload once a newer read or a completed write has superseded it. */
export class FileReadOrder {
  private sequence = 0;
  private readonly applied = new Map<string, number>();

  begin(path: string): () => boolean {
    const request = ++this.sequence;
    return () => {
      if (request <= (this.applied.get(path) ?? 0)) return false;
      this.applied.set(path, request);
      return true;
    };
  }

  invalidate(path: string): void {
    this.applied.set(path, ++this.sequence);
  }
}

/** What one Session's workbench tells the blank-home welcome guide rendered in its Conversation. */
export interface HeroWelcomeEntry {
  readonly suppress: boolean;
  readonly focusChat?: ((prompt: string) => boolean) | undefined;
  /** Calls back when the creator empties the Composer; the returned function stops it. */
  readonly onDraftCleared?: ((cleared: (draft: string) => void, filled?: string) => () => void) | undefined;
  /** Chapter files found in the root of its workspace, which is not a creative one yet; none while the Agent works. */
  readonly looseChapters?: number | undefined;
}

const NO_HERO_WELCOME: HeroWelcomeEntry = { suppress: false };

function sameEntry(left: unknown, right: unknown): boolean {
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) return Object.is(left, right);
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => Object.is(left[key as never], right[key as never]));
}

/** What one Session's workbench shares with the plugin's surfaces that DSH mounts elsewhere for the same Session. */
export class SessionRegistry<T> {
  private readonly entries = new Map<string, T>();
  private readonly listeners = new Set<() => void>();

  /** @param none - what a Session without an entry reads. */
  constructor(private readonly none: T) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  get(sessionId: string | undefined): T {
    const entry = sessionId === undefined ? undefined : this.entries.get(sessionId);
    return entry === undefined ? this.none : entry;
  }

  set(sessionId: string, entry: T): void {
    if (this.entries.has(sessionId) && sameEntry(this.entries.get(sessionId), entry)) return;
    this.entries.set(sessionId, entry);
    this.notify();
  }

  delete(sessionId: string): void {
    if (this.entries.delete(sessionId)) this.notify();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

/**
 * Per-Session welcome state. Each Conversation's welcome frame reads only its own Session's entry:
 * one Session (or a second copy of the workbench) suppressing its welcome never hides another's.
 */
export class HeroWelcomeRegistry extends SessionRegistry<HeroWelcomeEntry> {
  constructor() { super(NO_HERO_WELCOME); }
}

/** What the workbench tells the button that opens it, in DSH's Session header or floating over the conversation. */
export interface WorkbenchToggleEntry {
  readonly open: boolean;
  /** The first read failed and asking again may help; `busy` while it is asked again. */
  readonly unread: boolean;
  readonly busy: boolean;
  readonly retry: () => void;
  readonly choose: (preference: WorkbenchPreference) => void;
}

/**
 * Limit the Session cache without evicting the only copy of an unsaved draft.
 *
 * DSH 0.1.7 binds session-scoped Store instances to the Session binding's generation and drops
 * them when that generation is released or rebound, which a Session switch is enough to do, and
 * a mounted slot can be handed a fresh instance. The workbench keeps unsaved drafts, production
 * jobs and layout in its Store, so each plugin instance holds one of these and restores it into
 * every fresh Store instance.
 */
export class SessionMemoryCache<T> {
  private readonly values = new Map<string, T>();

  constructor(private readonly limit: number, private readonly hasDraft: (value: T) => boolean) {}

  hasUnsavedDrafts(): boolean {
    for (const value of this.values.values()) if (this.hasDraft(value)) return true;
    return false;
  }

  get(sessionId: string): T | undefined {
    return this.values.get(sessionId);
  }

  remember(sessionId: string, value: T): void {
    this.values.delete(sessionId);
    this.values.set(sessionId, value);
    if (this.values.size <= this.limit) return;
    for (const [id, entry] of this.values) {
      if (this.values.size <= this.limit || id === sessionId) break;
      if (!this.hasDraft(entry)) this.values.delete(id);
    }
  }
}

interface NotificationAction {
  readonly label: string;
  /** A rejection makes DSH show `failureLabel`. */
  readonly run: () => Promise<void>;
  readonly failureLabel: string;
}

/** The one method used of DSH's `contextMenus` service, which shows its notifications on every supported line. */
export interface DshNotifications {
  notify(text: string, success: boolean, action: NotificationAction): void;
}

/** DSH's notifications for this plugin instance; absent where DSH does not mount them. */
export class NotificationsLink {
  private service: DshNotifications | undefined;

  connect(service: DshNotifications): () => void {
    this.service = service;
    return () => { this.service = undefined; };
  }

  /** False when DSH cannot show it, so the caller says it in the page. */
  show(text: string, action: NotificationAction): boolean {
    this.service?.notify(text, true, action);
    return this.service !== undefined;
  }
}

/** The one method used of DSH's `sidebarRight` service, the same on every supported line. */
export interface DshSidebar {
  /** Throws for a file no viewer opens. */
  openResource(address: string): void;
}

/** DSH's own viewer for files the workbench does not show; absent where DSH does not mount it. */
export class FileViewerLink {
  private service: DshSidebar | undefined;

  connect(service: DshSidebar): () => void {
    this.service = service;
    return () => { this.service = undefined; };
  }

  /** False when DSH cannot show the file, so the caller names its place instead. */
  open(sessionId: string, cwd: string, path: string): boolean {
    if (this.service === undefined) return false;
    // DSH's file address (`dsh-util-workspace-path`), absolute like the ones Chat opens so both share a tab.
    const segments = [sessionId, ...`${cwd.replaceAll("\\", "/").replace(/\/$/u, "")}/${path}`.split("/")];
    try {
      this.service.openResource(`dsh-resource://file/session/${segments.map((segment) => encodeURIComponent(segment).replace(/%3A/giu, ":")).join("/")}`);
      return true;
    } catch {
      return false;
    }
  }
}

/** Every piece of client state that outlives one render, created once per `apply`. */
export interface ClientRuntime {
  readonly i18n: I18nStore;
  readonly workbenchModes: ReturnType<typeof createWorkbenchModesStore>;
  readonly welcome: WelcomeGuideController;
  readonly heroWelcome: HeroWelcomeRegistry;
  /** Absent where the workbench offers no way in, such as a workspace without creative work. */
  readonly workbenchToggle: SessionRegistry<WorkbenchToggleEntry | undefined>;
  /** Whether DSH shows this Session's header, and with it the workbench button. */
  readonly workbenchInHeader: SessionRegistry<boolean>;
  readonly columns: WorkbenchColumns;
  readonly jobs: JobsLink;
  readonly notifications: NotificationsLink;
  readonly fileViewer: FileViewerLink;
  readonly shortcuts: WorkbenchShortcuts;
}

export function createClientRuntime(): ClientRuntime {
  const i18n = new I18nStore();
  return {
    i18n,
    workbenchModes: createWorkbenchModesStore(workbenchPreferenceStorage()),
    welcome: new WelcomeGuideController(),
    heroWelcome: new HeroWelcomeRegistry(),
    workbenchToggle: new SessionRegistry<WorkbenchToggleEntry | undefined>(undefined),
    workbenchInHeader: new SessionRegistry<boolean>(false),
    columns: new WorkbenchColumns(workbenchPreferenceStorage()),
    jobs: new JobsLink(),
    notifications: new NotificationsLink(),
    fileViewer: new FileViewerLink(),
    shortcuts: new WorkbenchShortcuts(i18n)
  };
}

export const ClientRuntimeContext = createContext<ClientRuntime | undefined>(undefined);

/** The runtime of the `apply` that registered the rendering component. */
export function useClientRuntime(): ClientRuntime {
  const runtime = useContext(ClientRuntimeContext);
  if (runtime === undefined) throw new Error("oh-story client component rendered outside its plugin runtime.");
  return runtime;
}
