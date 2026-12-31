/**
 * The single ledger of every DSH DOM hook the plugin touches: selectors, `data-*` attributes and
 * `--dsh-*` CSS variables that DSH renders, with the DSH file that renders each one on every
 * supported host line. `scripts/check-dsh-boundary.ts` fails `pnpm verify` when such a literal
 * appears anywhere else in the plugin source, its stylesheets or the packaged smoke, when the
 * lines recorded here are not those of `dsh-hosts.json`, or when an installed DSH package no
 * longer names the hook in the recorded file.
 *
 * The plugin's own stylesheets never name a DSH selector. The workbench bridge tags the few DSH
 * elements it lays out with plugin-owned attributes ({@link OWNED}); `plugin.css` selects those.
 */

/** One ledger row: the literal exactly as the plugin writes it, and where DSH renders it. */
export interface DshDomHook {
  readonly literal: string;
  readonly kind: "selector" | "attribute" | "css-variable";
  /**
   * Per `dsh-hosts.json` line id, the file that renders the hook, as a path inside the `@deepseek-ai`
   * scope (`<package>/src/…`); `null` when the line lacks the hook.
   */
  readonly source: Readonly<Record<string, string | null>>;
  /** Whether DSH documents the hook as a styling or scripting contract (README/docs), not just renders it. */
  readonly documented: boolean;
  /** Only the packaged smoke reads it; the shipped plugin does not. */
  readonly smokeOnly?: true;
}

/**
 * The hook is in the same file on every supported line. Marked free of side effects, so that the
 * browser bundle leaves the ledger out: only the repository's checks read it.
 */
/* @__NO_SIDE_EFFECTS__ */
function sameFile(path: string): DshDomHook["source"] {
  return { default: path, alpha: path };
}

const CONTENT_TSX = "dsh-client-ui-conversation/src/client/skeleton/ConversationContent.tsx";

/** The Conversation body; one per Conversation occurrence (main column or an embedded chat). */
export const CONVERSATION_CONTENT = "[data-conversation-content]";
/** The Session id on the Conversation body. Not documented; DSH's own e2e harness reads it. */
export const CONVERSATION_SESSION_ATTRIBUTE = "data-conversation-session";
/** `main` or `embedded` on the Conversation body (documented). */
export const CONVERSATION_VARIANT_ATTRIBUTE = "data-conversation-variant";
/** The Conversation body's own scrollport. */
export const CONVERSATION_SCROLL = "[data-conversation-scroll]";
/** The renderer's anchor around the `conversation.session` slot: the plugin's portal target. */
export const SESSION_SLOT = "[data-slot=\"conversation.session\"]";
/** The sticky Composer seat inside the scrollport. */
export const COMPOSER_SEAT = "[data-composer-seat]";
/** Chat's transcript column; step-process groups nest further flows marked as process content. */
export const CHAT_FLOW = "[data-chat-flow]";
export const STEP_PROCESS_CONTENT = "[data-step-process-content]";
/** Chat's top-level transcript column only. */
export const TOP_CHAT_FLOW = `${CHAT_FLOW}:not(${STEP_PROCESS_CONTENT})`;
/** The two strips beside the transcript that resize its column. */
export const WIDTH_HANDLE = "[data-width-handle]";
/** The Composer seat height DSH publishes on the scrollport. */
export const COMPOSER_HEIGHT_VARIABLE = "--dsh-composer-height";
/**
 * The end padding DSH gives the scrollport while something beside the transcript asks for room
 * (`ui-conversation/README.md#end-reserve`). The docked Session panel asks for it by default
 * (`dsh.sessionPanel.pinned` defaults to on), which shifts the centred transcript into the start
 * gutter. The workbench replaces that column geometry, so its open scrollport cancels the inset
 * for itself and every descendant (the Chat aside layer reaches back across it).
 */
export const CHAT_END_INSET_VARIABLE = "--dsh-chat-end-inset";
/** How far DSH's 字号大小 is from its 14px default, and the size of a tool row's text that follows from it (`ui-theme/README.md`). */
export const CONTENT_FONT_DELTA_VARIABLE = "--dsh-content-font-delta";
export const SECONDARY_FONT_SIZE_VARIABLE = "--dsh-content-font-size-secondary";

/**
 * The renderer's `<style>` for one `meta().stylesheets` entry: `data-plugin` names the package and
 * `data-path` the stylesheet key (ui-renderer README "module styles").
 */
export const MODULE_STYLE_PLUGIN_ATTRIBUTE = "data-plugin";
export const MODULE_STYLE_PATH_ATTRIBUTE = "data-path";

/** Smoke-only hooks: rows and process groups of the transcript, and the first-run onboarding overlay. */
export const CHAT_FLOW_KEY = "[data-chat-flow-key]";
export const CHAT_RUNNING = "[data-chat-running]";
export const STEP_PROCESS = "[data-step-process]";
/** An Agent Mode program's row, which folds the rows of the calls it made. */
export const PROGRAM_CALL = "[data-program-call]";
export const ONBOARDING_OVERLAY = "[class*=\"onboardingOverlay\"]";
/** The docked Session panel's probe while it asks the Conversation body for an end reserve. */
export const SESSION_PANEL_RESERVE_PROBE = "[data-session-panel-reserve]";

export const DSH_DOM_CONTRACT: readonly DshDomHook[] = [
  { literal: CONVERSATION_CONTENT, kind: "selector", source: sameFile(CONTENT_TSX), documented: true },
  { literal: CONVERSATION_SESSION_ATTRIBUTE, kind: "attribute", source: sameFile(CONTENT_TSX), documented: false },
  { literal: CONVERSATION_VARIANT_ATTRIBUTE, kind: "attribute", source: sameFile(CONTENT_TSX), documented: true },
  { literal: CONVERSATION_SCROLL, kind: "selector", source: sameFile(CONTENT_TSX), documented: true },
  { literal: SESSION_SLOT, kind: "selector", source: sameFile("dsh-client-ui-renderer/src/client/scoped-slots.tsx"), documented: true },
  { literal: COMPOSER_SEAT, kind: "selector", source: sameFile(CONTENT_TSX), documented: false },
  { literal: CHAT_FLOW, kind: "selector", source: sameFile("dsh-client-ui-chat/src/client/chat/ChatView.tsx"), documented: false },
  { literal: WIDTH_HANDLE, kind: "selector", source: sameFile("dsh-client-ui-conversation/src/client/skeleton/ConversationWidthControls.tsx"), documented: false },
  { literal: STEP_PROCESS_CONTENT, kind: "selector", source: sameFile("dsh-client-ui-chat/src/client/chat/ChatGroupSeat.tsx"), documented: false },
  { literal: COMPOSER_HEIGHT_VARIABLE, kind: "css-variable", source: sameFile("dsh-client-ui-conversation/src/client/skeleton/ConversationRoot.module.css"), documented: true },
  { literal: CHAT_END_INSET_VARIABLE, kind: "css-variable", source: sameFile("dsh-client-ui-conversation/src/client/skeleton/ConversationRoot.module.css"), documented: true },
  { literal: CONTENT_FONT_DELTA_VARIABLE, kind: "css-variable", source: sameFile("dsh-client-ui-theme/src/styles/gradient-shadow-text.css"), documented: true },
  { literal: SECONDARY_FONT_SIZE_VARIABLE, kind: "css-variable", source: sameFile("dsh-client-ui-theme/src/styles/gradient-shadow-text.css"), documented: true },
  { literal: MODULE_STYLE_PLUGIN_ATTRIBUTE, kind: "attribute", source: sameFile("dsh-client-ui-renderer/src/client/styles/document-styles.ts"), documented: true },
  { literal: MODULE_STYLE_PATH_ATTRIBUTE, kind: "attribute", source: sameFile("dsh-client-ui-renderer/src/client/styles/document-styles.ts"), documented: true },
  { literal: CHAT_FLOW_KEY, kind: "selector", smokeOnly: true, source: sameFile("dsh-client-ui-chat/src/client/chat/ChatNodeSeat.tsx"), documented: false },
  { literal: CHAT_RUNNING, kind: "selector", smokeOnly: true, source: sameFile("dsh-client-ui-chat/src/client/chat/RunningStatus.tsx"), documented: false },
  { literal: STEP_PROCESS, kind: "selector", smokeOnly: true, source: sameFile("dsh-client-ui-chat/src/client/chat/ChatGroupSeat.tsx"), documented: false },
  { literal: PROGRAM_CALL, kind: "selector", smokeOnly: true, source: sameFile("dsh-client-ui-tool/src/client/tool/components/ProgramCallRow.tsx"), documented: false },
  { literal: SESSION_PANEL_RESERVE_PROBE, kind: "selector", smokeOnly: true, source: sameFile("dsh-client-ui-session-panel/src/client/SessionPanel.tsx"), documented: false },
  { literal: ONBOARDING_OVERLAY, kind: "selector", smokeOnly: true, source: sameFile("dsh-client-ui-settings-account/src/client/OnboardingSurface.tsx"), documented: false }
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
  chatFlow: "data-oh-story-chat-flow",
  /** On DSH's column width strips while the workbench is open. */
  widthHandle: "data-oh-story-width-handle"
} as const;

/** `[attr]` for a plugin-owned attribute. */
export function owned(attribute: (typeof OWNED)[keyof typeof OWNED]): string {
  return `[${attribute}]`;
}

/**
 * Whether this Conversation body is the main occurrence (not an embedded subagent chat),
 * declared by DSH via the documented `data-conversation-variant` attribute.
 */
export function isMainConversation(content: Element): boolean {
  return content.getAttribute(CONVERSATION_VARIANT_ATTRIBUTE) === "main";
}

/** The Session id a Conversation body renders, or `undefined` outside one. */
export function conversationSessionOf(element: Element): string | undefined {
  return element.closest(CONVERSATION_CONTENT)?.getAttribute(CONVERSATION_SESSION_ATTRIBUTE) ?? undefined;
}

/**
 * The `conversation.session` slot anchor inside this Session's main Conversation scrollport.
 * DSH wraps the scrollport in the `conversation.hero.frame` slot, so it is a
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

/** The column width strips of the Conversation body this scrollport belongs to. */
export function widthHandlesOf(scroller: Element): readonly Element[] {
  return [...scroller.closest(CONVERSATION_CONTENT)?.querySelectorAll(WIDTH_HANDLE) ?? []];
}

/** Whether an event target sits inside a Composer seat (its shortcuts belong to DSH). */
export function insideComposer(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(COMPOSER_SEAT) !== null;
}

/** The `<style>` the renderer installed for one of a package's `meta().stylesheets`, when it did. */
export function moduleStylesheet(doc: Document, plugin: string, path: string): HTMLStyleElement | null {
  return doc.querySelector<HTMLStyleElement>(`style[${MODULE_STYLE_PLUGIN_ATTRIBUTE}="${CSS.escape(plugin)}"][${MODULE_STYLE_PATH_ATTRIBUTE}="${CSS.escape(path)}"]`);
}
