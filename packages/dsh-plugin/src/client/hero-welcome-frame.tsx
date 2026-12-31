import { useCallback, useLayoutEffect, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useClientRuntime } from "./client-runtime.js";
import { CONVERSATION_CONTENT, CONVERSATION_SESSION_ATTRIBUTE, conversationSessionOf, insideComposer } from "./dsh-dom-contract.js";
import { useI18n } from "./i18n.js";
import { LooseChaptersOffer, WelcomeGuide } from "./welcome-guide.js";
import { WorkbenchNotice } from "./workbench-notice.js";
import { resolveWelcomeGuideEnabled } from "./workbench-presence.js";

/**
 * Official DSH `conversation.hero.frame` HOC layer: renders WelcomeGuide directly inside
 * the standalone blank-home conversation without any `document.body` MutationObserver or portal,
 * keeping DSH's scrollport a direct flex child of `.body`.
 */
export function HeroWelcomeFrame({ hero, children }: { readonly hero: boolean; readonly children?: ReactNode }) {
  const { t, text } = useI18n();
  const runtime = useClientRuntime();
  const welcomeController = runtime.welcome;
  const welcomeSnapshot = useSyncExternalStore(welcomeController.subscribe, welcomeController.getSnapshot, welcomeController.getSnapshot);
  // The frame's props carry no Session on any supported line, so it reads the Session of the
  // Conversation it renders in, and only that Session's welcome state.
  const marker = useRef<HTMLSpanElement>(null);
  const [sessionId, setSessionId] = useState<string>();
  useLayoutEffect(() => {
    const content = marker.current?.parentElement ?? null;
    if (content === null) return;
    const read = (): void => { setSessionId(conversationSessionOf(content)); };
    read();
    const watched = content.closest(CONVERSATION_CONTENT);
    if (watched === null) return;
    const observer = new MutationObserver(read);
    observer.observe(watched, { attributes: true, attributeFilter: [CONVERSATION_SESSION_ATTRIBUTE] });
    return () => { observer.disconnect(); };
  }, []);
  const heroWelcome = runtime.heroWelcome;
  const getSessionHero = useCallback(() => heroWelcome.get(sessionId), [heroWelcome, sessionId]);
  const sessionHero = useSyncExternalStore(heroWelcome.subscribe, getSessionHero, getSessionHero);
  const showWelcome = hero && !sessionHero.suppress && resolveWelcomeGuideEnabled(welcomeSnapshot);
  const [compact, setCompact] = useState(false);
  const [compactPrompt, setCompactPrompt] = useState<string>();
  useEffect(() => {
    setCompact(false);
    setCompactPrompt(undefined);
  }, [sessionId, showWelcome]);
  const { focusChat, onDraftCleared, looseChapters = 0 } = sessionHero;
  useEffect(() => compactPrompt === undefined ? undefined : onDraftCleared?.((draft) => {
    // DSH's command menu needs the room, as below.
    setCompact(draft.trimStart().startsWith("/"));
    setCompactPrompt(undefined);
  }, compactPrompt), [compactPrompt, onDraftCleared]);
  const [closed, setClosed] = useState(false);
  useEffect(() => { setClosed(false); }, [sessionId]);
  useEffect(() => {
    if (showWelcome && !welcomeSnapshot.saving) setClosed(false);
  }, [showWelcome, welcomeSnapshot.saving]);
  const dismiss = async (): Promise<void> => {
    if (!await welcomeController.setEnabled(false)) return;
    const shown = runtime.notifications.show(t("shell.welcome.closed"), {
      label: t("shared.undo"),
      failureLabel: t("shell.welcome.undoFailed"),
      run: async () => { if (!await welcomeController.setEnabled(true)) throw new Error("welcomeGuide was not restored."); }
    });
    setClosed(!shown);
  };
  const handleStartPrompt = useCallback((prompt: string): boolean => {
    if (focusChat === undefined) return false;
    const filled = focusChat(prompt);
    if (filled) {
      setCompactPrompt(prompt);
      setCompact(true);
    }
    return filled;
  }, [focusChat]);
  useEffect(() => {
    if (!showWelcome || compact) return;
    const content = marker.current?.closest(CONVERSATION_CONTENT);
    if (content === null || content === undefined) return;
    const onInput = (event: Event): void => {
      if (!insideComposer(event.target)) return;
      const target = event.target;
      const draft = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
        ? target.value
        : target instanceof HTMLElement
          ? target.textContent ?? ""
          : "";
      if (draft.trimStart().startsWith("/")) {
        setCompactPrompt(undefined);
        setCompact(true);
      }
    };
    content.addEventListener("input", onInput, true);
    return () => { content.removeEventListener("input", onInput, true); };
  }, [compact, showWelcome]);
  return <>
    {showWelcome && <WelcomeGuide
      key={sessionId}
      dismissing={welcomeSnapshot.saving}
      error={welcomeSnapshot.error}
      compact={compact}
      compactPrompt={compactPrompt}
      looseChapters={looseChapters}
      onToggleCompact={setCompact}
      // Until the settings form has loaded, where the choice would be stored is unknown.
      onDismiss={welcomeSnapshot.formLoading ? undefined : () => { void dismiss(); }}
      onStartPrompt={focusChat === undefined ? undefined : handleStartPrompt}
      onDraftCleared={onDraftCleared}
    />}
    {closed && hero && !sessionHero.suppress && !showWelcome && <div className="oh-story-welcome-closed">
      <WorkbenchNotice
        role="status"
        message={welcomeSnapshot.error === undefined ? t("shell.welcome.closed") : text(welcomeSnapshot.error)}
        action={{ label: t("shared.undo"), busy: welcomeSnapshot.saving, onAction: () => { void welcomeController.setEnabled(true); } }}
      />
    </div>}
    {/* An undelivered setting may still bring the card, which says the same. */}
    {hero && !sessionHero.suppress && !showWelcome && welcomeSnapshot.hostValue !== undefined && looseChapters > 0
      && <LooseChaptersOffer key={sessionId} looseChapters={looseChapters} onStartPrompt={focusChat} onDraftCleared={onDraftCleared} />}
    <span ref={marker} className="oh-story-bridge-marker" hidden aria-hidden />
    {children}
  </>;
}

