/**
 * The single ledger of every DSH DOM hook the plugin touches: selectors, `data-*` attributes and
 * `--dsh-*` CSS variables that DSH renders, with the DSH source that renders each one on every
 * supported host line. `scripts/check-dsh-boundary.ts` fails `pnpm verify` when such a literal
 * appears anywhere else in the plugin source, its stylesheets or the packaged smoke, so a DSH
 * structure change has exactly one place to be re-verified.
 *
 * The plugin's own stylesheets never name a DSH selector. The workbench bridge tags the few DSH
 * elements it lays out with plugin-owned attributes ({@link OWNED}); `plugin.css` selects those.
 *
 * Line keys: `rc5` = 0.2.2-rc.5, `alpha4` = 0.2.3-alpha.4, `rc1` = 0.3.0-rc.1. Paths are relative to
 * the DeepSeek Harness repository at the matching `dsh-v<version>` tag.
 */

/** Where one hook is rendered (or documented) on each host line; `null` means the line lacks it. */
export interface DshDomSource {
  readonly rc5: string | null;
  readonly alpha4: string | null;
  readonly rc1: string | null;
  /** Whether DSH documents the hook as a styling or scripting contract (README/docs), not just renders it. */
  readonly documented: boolean;
}

/** One ledger row: the literal exactly as the plugin writes it, and where DSH renders it. */
export interface DshDomHook {
  readonly literal: string;
  readonly kind: "selector" | "attribute" | "css-variable";
  readonly source: DshDomSource;
  /** Only the packaged smoke reads it; the shipped plugin does not. */
  readonly smokeOnly?: true;
}

const CONTENT_TSX = "packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx";

/** The Conversation body; one per Conversation occurrence (main column or an embedded chat). */
export const CONVERSATION_CONTENT = "[data-conversation-content]";
/** The Session id on the Conversation body. Not documented on any line; DSH's own e2e harness reads it. */
export const CONVERSATION_SESSION_ATTRIBUTE = "data-conversation-session";
/** `main` or `embedded` on the Conversation body (documented from 0.2.3-alpha.4, absent on 0.2.2-rc.5). */
export const CONVERSATION_VARIANT_ATTRIBUTE = "data-conversation-variant";
/** The Conversation body's own scrollport. */
export const CONVERSATION_SCROLL = "[data-conversation-scroll]";
/** The renderer's anchor around the `conversation.session` slot: the plugin's portal target. */
export const SESSION_SLOT = "[data-slot=\"conversation.session\"]";
/** The sticky Composer seat inside the scrollport. */
export const COMPOSER_SEAT = "[data-composer-seat]";
/** The right-sidebar subagent chat that embeds a second Conversation (0.2.2-rc.5 compat path only). */
export const SIDEBAR_CHAT = "[data-sidebar-chat]";
/** Chat's transcript column; step-process groups nest further flows marked as process content. */
export const CHAT_FLOW = "[data-chat-flow]";
export const STEP_PROCESS_CONTENT = "[data-step-process-content]";
/** Chat's top-level transcript column only. */
export const TOP_CHAT_FLOW = `${CHAT_FLOW}:not(${STEP_PROCESS_CONTENT})`;
/** The Composer seat height DSH publishes on the scrollport. */
export const COMPOSER_HEIGHT_VARIABLE = "--dsh-composer-height";
/**
 * The end padding DSH gives the scrollport while something beside the transcript asks for room
 * (`ui-conversation/README.md#end-reserve`). The docked Session panel asks for it by default
 * (`dsh.sessionPanel.pinned` defaults to on), which shifts the centred transcript into the start
 * gutter. The workbench replaces that column geometry, so its open scrollport cancels the inset
 * for itself and every descendant (the Chat aside layer reaches back across it). Absent on 0.2.2-rc.5.
 */
export const CHAT_END_INSET_VARIABLE = "--dsh-chat-end-inset";

/**
 * The renderer's `<style>` for one `meta().stylesheets` entry: `data-plugin` names the package and
 * `data-path` the stylesheet key (ui-renderer README "module styles", 0.2.3-alpha.4 and later).
 */
export const MODULE_STYLE_PLUGIN_ATTRIBUTE = "data-plugin";
export const MODULE_STYLE_PATH_ATTRIBUTE = "data-path";

/** Smoke-only hooks: rows and process groups of the transcript, and the first-run onboarding overlay. */
export const CHAT_FLOW_KEY = "[data-chat-flow-key]";
export const CHAT_RUNNING = "[data-chat-running]";
export const STEP_PROCESS = "[data-step-process]";
export const ONBOARDING_OVERLAY = "[class*=\"onboardingOverlay\"]";
/** The docked Session panel's probe while it asks the Conversation body for an end reserve (0.2.3-alpha.4+). */
export const SESSION_PANEL_RESERVE_PROBE = "[data-session-panel-reserve]";

export const DSH_DOM_CONTRACT: readonly DshDomHook[] = [
  { literal: CONVERSATION_CONTENT, kind: "selector", source: { rc5: `${CONTENT_TSX}:194`, alpha4: `${CONTENT_TSX}:219`, rc1: `${CONTENT_TSX}:219`, documented: true } },
  { literal: CONVERSATION_SESSION_ATTRIBUTE, kind: "attribute", source: { rc5: `${CONTENT_TSX}:195`, alpha4: `${CONTENT_TSX}:221`, rc1: `${CONTENT_TSX}:221`, documented: false } },
  { literal: CONVERSATION_VARIANT_ATTRIBUTE, kind: "attribute", source: { rc5: null, alpha4: `${CONTENT_TSX}:220 (ui-conversation/README.md#end-reserve)`, rc1: `${CONTENT_TSX}:220 (ui-conversation/README.md#end-reserve)`, documented: true } },
  { literal: CONVERSATION_SCROLL, kind: "selector", source: { rc5: `${CONTENT_TSX}:202`, alpha4: `${CONTENT_TSX}:228`, rc1: `${CONTENT_TSX}:228`, documented: true } },
  { literal: SESSION_SLOT, kind: "selector", source: { rc5: "packages/client/ui-renderer/src/client/scoped-slots.tsx:1348 (docs/subsystems/slots.md#slot-style-ownership)", alpha4: "packages/client/ui-renderer/src/client/scoped-slots.tsx:1442", rc1: "packages/client/ui-renderer/src/client/scoped-slots.tsx:1442", documented: true } },
  { literal: COMPOSER_SEAT, kind: "selector", source: { rc5: `${CONTENT_TSX}:185`, alpha4: `${CONTENT_TSX}:210`, rc1: `${CONTENT_TSX}:210`, documented: false } },
  { literal: SIDEBAR_CHAT, kind: "selector", source: { rc5: "packages/client/ui-subagent/src/client/sidebar-chat/index.tsx:156", alpha4: null, rc1: null, documented: false } },
  { literal: CHAT_FLOW, kind: "selector", source: { rc5: "packages/client/ui-chat/src/client/chat/ChatView.tsx:244", alpha4: "packages/client/ui-chat/src/client/chat/ChatView.tsx:257", rc1: "packages/client/ui-chat/src/client/chat/ChatView.tsx:260", documented: false } },
  { literal: STEP_PROCESS_CONTENT, kind: "selector", source: { rc5: "packages/client/ui-chat/src/client/chat/ChatGroupSeat.tsx:202", alpha4: "packages/client/ui-chat/src/client/chat/ChatGroupSeat.tsx:206", rc1: "packages/client/ui-chat/src/client/chat/ChatGroupSeat.tsx:206", documented: false } },
  { literal: COMPOSER_HEIGHT_VARIABLE, kind: "css-variable", source: { rc5: `${CONTENT_TSX}:59`, alpha4: "packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css:526 (@property)", rc1: "packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css:526 (@property)", documented: true } },
  { literal: CHAT_END_INSET_VARIABLE, kind: "css-variable", source: { rc5: null, alpha4: "packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css:510 (@property), :610 (scrollport padding-inline-end); ui-session-panel/src/client/SessionPanel.module.css:59 (reserve request)", rc1: "packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css:510 (@property), :610 (scrollport padding-inline-end); ui-session-panel/src/client/SessionPanel.module.css:59 (reserve request)", documented: true } },
  { literal: MODULE_STYLE_PLUGIN_ATTRIBUTE, kind: "attribute", source: { rc5: null, alpha4: "packages/client/ui-renderer/src/client/styles/document-styles.ts:169 (ui-renderer/README.md:63)", rc1: "packages/client/ui-renderer/src/client/styles/document-styles.ts:169 (ui-renderer/README.md:63)", documented: true } },
  { literal: MODULE_STYLE_PATH_ATTRIBUTE, kind: "attribute", source: { rc5: null, alpha4: "packages/client/ui-renderer/src/client/styles/document-styles.ts:170 (ui-renderer/README.md:63)", rc1: "packages/client/ui-renderer/src/client/styles/document-styles.ts:170 (ui-renderer/README.md:63)", documented: true } },
  { literal: CHAT_FLOW_KEY, kind: "selector", smokeOnly: true, source: { rc5: "packages/client/ui-chat/src/client/chat/ChatNodeSeat.tsx:157", alpha4: "packages/client/ui-chat/src/client/chat/ChatNodeSeat.tsx:167", rc1: "packages/client/ui-chat/src/client/chat/ChatNodeSeat.tsx:167", documented: false } },
  { literal: CHAT_RUNNING, kind: "selector", smokeOnly: true, source: { rc5: "packages/client/ui-chat/src/client/chat/RunningStatus.tsx:37", alpha4: "packages/client/ui-chat/src/client/chat/RunningStatus.tsx:37", rc1: "packages/client/ui-chat/src/client/chat/RunningStatus.tsx:37", documented: false } },
  { literal: STEP_PROCESS, kind: "selector", smokeOnly: true, source: { rc5: "packages/client/ui-chat/src/client/chat/ChatGroupSeat.tsx:194", alpha4: "packages/client/ui-chat/src/client/chat/ChatGroupSeat.tsx:198", rc1: "packages/client/ui-chat/src/client/chat/ChatGroupSeat.tsx:198", documented: false } },
  { literal: SESSION_PANEL_RESERVE_PROBE, kind: "selector", smokeOnly: true, source: { rc5: null, alpha4: "packages/client/ui-session-panel/src/client/SessionPanel.tsx:266", rc1: "packages/client/ui-session-panel/src/client/SessionPanel.tsx:289", documented: false } },
  { literal: ONBOARDING_OVERLAY, kind: "selector", smokeOnly: true, source: { rc5: "packages/client/ui-settings-account/src/client/OnboardingSurface.tsx:37", alpha4: "packages/client/ui-settings-account/src/client/OnboardingSurface.tsx:37", rc1: "packages/client/ui-settings-account/src/client/OnboardingSurface.tsx:37", documented: false } }
];

/**
 * Plugin-owned attributes the bridge writes on DSH elements it lays out, so the plugin's
 * stylesheets and tests never select DSH structure themselves.
 */
export const OWNED = {
  /** On the scrollport while the workbench is mounted beside it. */
  scroller: "data-oh-story-scroller",
  /** On the scrollport while the workbench is open; replaces every ancestor `:has()` rule. */
  open: "data-oh-story-open",
  /** On the `conversation.session` slot anchor the workbench portals into. */
  sessionSlot: "data-oh-story-session-slot",
  /** On the Composer seat while the workbench is open. */
  composer: "data-oh-story-composer",
  /** On Chat's top-level transcript column while the workbench is open. */
  chatFlow: "data-oh-story-chat-flow"
} as const;

/** `[attr]` for a plugin-owned attribute. */
export function owned(attribute: (typeof OWNED)[keyof typeof OWNED]): string {
  return `[${attribute}]`;
}

/**
 * Whether this Conversation body is the main occurrence (not an embedded subagent chat).
 *
 * 0.2.3-alpha.4 and 0.3.0-rc.1 state it with the documented `data-conversation-variant`.
 * 0.2.2-rc.5 renders no variant; there the embedded occurrence sits inside the right sidebar's
 * `[data-sidebar-chat]`. Exit condition: drop the second branch with 0.2.2 support.
 */
export function isMainConversation(content: Element): boolean {
  const variant = content.getAttribute(CONVERSATION_VARIANT_ATTRIBUTE);
  if (variant !== null) return variant === "main";
  return content.closest(SIDEBAR_CHAT) === null;
}

/** The Session id a Conversation body renders, or `undefined` outside one. */
export function conversationSessionOf(element: Element): string | undefined {
  return element.closest(CONVERSATION_CONTENT)?.getAttribute(CONVERSATION_SESSION_ATTRIBUTE) ?? undefined;
}

/**
 * The `conversation.session` slot anchor inside this Session's main Conversation scrollport.
 * 0.2.2-rc.2 and later wrap the scrollport in the `conversation.hero.frame` slot, so it is a
 * descendant of the body, not a child.
 */
export function findSessionSlot(root: ParentNode, sessionId: string): HTMLElement | undefined {
  for (const content of root.querySelectorAll<HTMLElement>(`${CONVERSATION_CONTENT}[${CONVERSATION_SESSION_ATTRIBUTE}="${CSS.escape(sessionId)}"]`)) {
    if (!isMainConversation(content)) continue;
    const slot = content.querySelector<HTMLElement>(`${CONVERSATION_SCROLL} > ${SESSION_SLOT}`);
    if (slot !== null) return slot;
  }
  return undefined;
}

/** The Composer seat that is a direct child of this scrollport. */
export function composerSeatOf(scroller: Element): HTMLElement | null {
  return scroller.querySelector<HTMLElement>(`:scope > ${COMPOSER_SEAT}`);
}

/** Chat's top-level transcript column inside this scrollport. */
export function topChatFlowOf(scroller: Element): HTMLElement | null {
  return scroller.querySelector<HTMLElement>(TOP_CHAT_FLOW);
}

/** Whether an event target sits inside a Composer seat (its shortcuts belong to DSH). */
export function insideComposer(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(COMPOSER_SEAT) !== null;
}

/** The `<style>` the renderer installed for one of a package's `meta().stylesheets`, when it did. */
export function moduleStylesheet(doc: Document, plugin: string, path: string): HTMLStyleElement | null {
  return doc.querySelector<HTMLStyleElement>(`style[${MODULE_STYLE_PLUGIN_ATTRIBUTE}="${CSS.escape(plugin)}"][${MODULE_STYLE_PATH_ATTRIBUTE}="${CSS.escape(path)}"]`);
}
