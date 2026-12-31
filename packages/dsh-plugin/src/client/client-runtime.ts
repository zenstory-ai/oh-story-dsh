import { createContext, useContext } from "react";
import { JobsLink } from "./background-work.js";
import { WelcomeGuideController } from "./welcome-guide.js";
import { workbenchPreferenceStorage } from "./workbench-presence.js";
import { createWorkbenchModesStore } from "./workbench-settings.js";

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
}

const NO_HERO_WELCOME: HeroWelcomeEntry = { suppress: false };

/**
 * Per-Session welcome state. Each Conversation's welcome frame reads only its own Session's entry:
 * one Session (or a second copy of the workbench) suppressing its welcome never hides another's.
 */
export class HeroWelcomeRegistry {
  private readonly entries = new Map<string, HeroWelcomeEntry>();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** The entry the Session's workbench published, or the neutral entry when it has none. */
  get(sessionId: string | undefined): HeroWelcomeEntry {
    return sessionId === undefined ? NO_HERO_WELCOME : this.entries.get(sessionId) ?? NO_HERO_WELCOME;
  }

  set(sessionId: string, entry: HeroWelcomeEntry): void {
    const current = this.entries.get(sessionId);
    if (current !== undefined && current.suppress === entry.suppress && current.focusChat === entry.focusChat) return;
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

/** Every piece of client state that outlives one render, created once per `apply`. */
export interface ClientRuntime {
  readonly workbenchModes: ReturnType<typeof createWorkbenchModesStore>;
  readonly welcome: WelcomeGuideController;
  readonly heroWelcome: HeroWelcomeRegistry;
  readonly jobs: JobsLink;
  readonly notifications: NotificationsLink;
}

export function createClientRuntime(): ClientRuntime {
  return {
    workbenchModes: createWorkbenchModesStore(workbenchPreferenceStorage()),
    welcome: new WelcomeGuideController(),
    heroWelcome: new HeroWelcomeRegistry(),
    jobs: new JobsLink(),
    notifications: new NotificationsLink()
  };
}

export const ClientRuntimeContext = createContext<ClientRuntime | undefined>(undefined);

/** The runtime of the `apply` that registered the rendering component. */
export function useClientRuntime(): ClientRuntime {
  const runtime = useContext(ClientRuntimeContext);
  if (runtime === undefined) throw new Error("oh-story client component rendered outside its plugin runtime.");
  return runtime;
}
