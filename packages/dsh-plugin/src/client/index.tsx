import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type { IJobs } from "@deepseek-ai/dsh-api-job-controller/client";
import type {} from "@deepseek-ai/dsh-api-remote-access/client";
import type { ISessions } from "@deepseek-ai/dsh-api-session-controller/client";
import type {} from "@deepseek-ai/dsh-api-workspace-files/remote";
import type {} from "@deepseek-ai/dsh-client-connection/client";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-shortcuts/client";
import type { IConversation } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {} from "@deepseek-ai/dsh-client-ui-chat/client";
import type {} from "@deepseek-ai/dsh-client-ui-context-menu/client";
import type {} from "@deepseek-ai/dsh-client-ui-layout/client";
import type {} from "@deepseek-ai/dsh-client-ui-plugin-manager/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-session/client";
import type { ToolCallViewProps } from "@deepseek-ai/dsh-client-ui-tool/client";
import type { PropsRenderSlots, PropsRuntime } from "@deepseek-ai/dsh-client-ui-slots";
import { useEffect, type ReactNode } from "react";
import type { ClientConfig } from "../config.js";
import { OH_STORY_PRODUCTION_TOOL_NAME } from "../production-intent.js";
import { appendToChat, focusChatContext, onChatSent, onDraftCleared, onNextReference } from "./chat-context.js";
import { ClientRuntimeContext, createClientRuntime, SessionMemoryCache, type DshNotifications, type DshSidebar } from "./client-runtime.js";
import { isHumanDraft } from "./game-workspace-types.js";
import { HeroWelcomeFrame } from "./hero-welcome-frame.js";
import { I18nContext, LOCALE_NAMESPACE, message, UiError } from "./i18n.js";
import { en, zh } from "./locales/index.js";
import { CreativeSplitBridge } from "./session-workbench.js";
import type { Passage } from "./passage.js";
import { MediaRunToolView, ProductionToolView, RoleToolView } from "./tool-cards.js";
import { ReconnectSignalContext, WorkspaceReconnectSignal } from "./use-workspace.js";
import { OhStoryPluginConfig } from "./welcome-guide.js";
import { WorkbenchHeaderToggle } from "./workbench-launcher.js";
import { createWorkbenchStore, useWorkbenchMemoryCache, WorkbenchMemoryContext, type WorkbenchMemory, type WorkbenchSlotProps } from "./workbench-memory.js";

export const name = "oh-story";
export const inject = ["slots", "sessions", "conversation", "remoteAccess"];

const MAX_SESSION_MEMORY = 32;

type WorkbenchSeatProps = PropsRuntime<"shell.overlay"> & PropsRenderSlots<"oh-story.workspace">;

function WorkbenchSeat({ SessionProvider, renderSlot }: WorkbenchSeatProps) {
  const memory = useWorkbenchMemoryCache();
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent): void => {
      if (memory.hasUnsavedDrafts()) event.preventDefault();
    };
    globalThis.addEventListener("beforeunload", warn);
    return () => { globalThis.removeEventListener("beforeunload", warn); };
  }, [memory]);
  return <SessionProvider>{renderSlot("oh-story.workspace", {})}</SessionProvider>;
}

/** Register only official DSH surfaces; the split bridge never replaces Chat. */
export function apply(context: ClientContext, config: ClientConfig): void {
  // Everything that outlives a render belongs to this plugin instance: a reload, a second
  // instance or a test gets its own welcome form, mode choices, Session memory and file targets.
  const runtime = createClientRuntime();
  const memory = new SessionMemoryCache<WorkbenchMemory>(MAX_SESSION_MEMORY, (entry) => Object.values(entry.buffers).some(isHumanDraft));
  const reconnect = new WorkspaceReconnectSignal();
  context.on("connection/reset", () => { reconnect.emit(); });
  const controller = runtime.welcome;
  context.effect(() => controller.connectHost(config.welcomeGuide));
  // Optional, and never awaited by the slots below: without it everything is Chinese, and one that comes
  // later or switches language re-renders the surfaces in place, with their drafts and iframes.
  context.inject(["locale"], (child) => {
    child.effect(() => child.locale.register(LOCALE_NAMESPACE, { zh, en }));
    child.effect(() => runtime.i18n.connect(child.locale));
  });
  context.inject(["jobs"], (child) => {
    // One Context type serves both sides here, and there `jobs` is the Host's registry.
    child.effect(() => runtime.jobs.connect(child.jobs as unknown as IJobs));
  });
  context.inject(["contextMenus"], (child) => {
    child.effect(() => runtime.notifications.connect((child as unknown as { readonly contextMenus: DshNotifications }).contextMenus));
  });
  context.inject(["sidebarRight"], (child) => {
    child.effect(() => runtime.fileViewer.connect((child as unknown as { readonly sidebarRight: DshSidebar }).sidebarRight));
  });
  const withRuntime = (node: ReactNode): ReactNode => <ClientRuntimeContext.Provider value={runtime}>
    <I18nContext.Provider value={runtime.i18n}>
      <ReconnectSignalContext.Provider value={reconnect}>
        <WorkbenchMemoryContext.Provider value={memory}>{node}</WorkbenchMemoryContext.Provider>
      </ReconnectSignalContext.Provider>
    </I18nContext.Provider>
  </ClientRuntimeContext.Provider>;
  // Viewers of a shared Session run this plugin too, but the Host answers its `/api/oh-story` routes
  // to the owner only. They hold no Workspace file access either, so that answer tells them apart.
  context.remoteAccess.whenAccess("workspaceFiles/list", function* () {
    const forms = context.inject(["configForms"], (child) => {
      child.effect(() => controller.connectForm(child.configForms.get("oh-story")));
    });
    yield () => { void forms.dispose(); };
    yield runtime.shortcuts.listen();
    const shortcuts = context.inject(["shortcuts"], (child) => {
      child.effect(() => runtime.shortcuts.connect(child.shortcuts));
    });
    yield () => { void shortcuts.dispose(); };
    yield context.slots.inject("plugins.bundle.config", () => context.slots.register({
      name: "plugins.bundle.config",
      key: "@oh-story/dsh"
    }, ({ view }) => withRuntime(<OhStoryPluginConfig view={view} controller={controller} />)));
    yield context.slots.inject("conversation.hero.frame", () => context.slots.register({
      name: "conversation.hero.frame",
      id: "oh-story-welcome"
    }, (props: { readonly hero: boolean; readonly children?: ReactNode }) => withRuntime(<HeroWelcomeFrame {...props} />)));
    yield context.slots.inject("conversation.session.header.utilities", () => context.slots.register({
      name: "conversation.session.header.utilities",
      id: "oh-story-workbench",
      // Right after DSH's session panel toggle (-10).
      order: -9
    }, ({ sessionId }) => withRuntime(<WorkbenchHeaderToggle sessionId={sessionId} />)));
    yield context.slots.inject("shell.overlay", () => {
      const disposeSeat = context.slots.register({
        name: "shell.overlay",
        id: "oh-story-workspace",
        order: -100,
        children: { "oh-story.workspace": { kind: "single", scope: "session" } }
      }, (props: WorkbenchSeatProps) => withRuntime(<WorkbenchSeat {...props} />));
      const disposeWorkbench = context.slots.register({
        name: "oh-story.workspace",
        store: createWorkbenchStore,
        inject: (sessionId) => {
          const binding = (context.sessions as unknown as ISessions).binding(sessionId);
          const conversation = binding?.ctx.get("conversation");
          if (binding === undefined || conversation === undefined) {
            return {
              sendProductionPrompt: () => Promise.reject(new UiError(message("shell.session.unavailable"))),
              focusProductionChat: () => false,
              appendToChat: () => false,
              onChatSent: () => () => undefined,
              onDraftCleared: () => () => undefined,
              onNextReference: () => () => undefined,
              cancelProduction: () => Promise.reject(new UiError(message("shell.session.unavailable"))),
              removeQueuedProduction: () => Promise.reject(new UiError(message("shell.session.unavailable")))
            };
          }
          return {
            sendProductionPrompt: (prompt: string) => conversation.send(prompt),
            focusProductionChat: (prompt?: string, mention?: string, passage?: Passage) => focusChatContext(runtime.i18n.getSnapshot(), conversation.input, binding, prompt, mention, passage),
            appendToChat: (prompt: string) => appendToChat(conversation.input, binding, prompt),
            onChatSent: (sent: () => void) => onChatSent(conversation.input, binding, sent),
            onDraftCleared: (cleared: (draft: string) => void, filled?: string) => onDraftCleared(conversation.input, binding, cleared, filled),
            onNextReference: (added: () => void) => onNextReference(conversation.input, binding, added),
            cancelProduction: () => conversation.cancel(),
            removeQueuedProduction: (itemId: string) => conversation.updateQueue(itemId as Parameters<IConversation["updateQueue"]>[0], { kind: "remove" })
          };
        }
      }, (props: WorkbenchSlotProps) => withRuntime(<CreativeSplitBridge {...props} />));
      return [disposeSeat, disposeWorkbench];
    });
  });
  context.slots.inject("tool.call.toolview", () => context.slots.register({
    name: "tool.call.toolview",
    key: "oh_story_role"
  }, (props: ToolCallViewProps) => withRuntime(<RoleToolView {...props} />)));
  context.slots.inject("tool.call.toolview", () => context.slots.register({
    name: "tool.call.toolview",
    key: "oh_story_media_run"
  }, (props: ToolCallViewProps) => withRuntime(<MediaRunToolView {...props} />)));
  context.slots.inject("tool.call.toolview", () => context.slots.register({
    name: "tool.call.toolview",
    key: OH_STORY_PRODUCTION_TOOL_NAME
  }, (props: ToolCallViewProps) => withRuntime(<ProductionToolView {...props} />)));
}
