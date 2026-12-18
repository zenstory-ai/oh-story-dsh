import { useCallback, useLayoutEffect, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useClientRuntime } from "./client-runtime.js";
import { CONVERSATION_CONTENT, CONVERSATION_SESSION_ATTRIBUTE, conversationSessionOf, insideComposer } from "./dsh-dom-contract.js";
import { WelcomeGuide } from "./welcome-guide.js";
import { resolveWelcomeGuideEnabled } from "./workbench-presence.js";

/**
 * Official DSH `conversation.hero.frame` HOC layer: renders WelcomeGuide directly inside
 * the standalone blank-home conversation without any `document.body` MutationObserver or portal,
 * keeping DSH's scrollport a direct flex child of `.body`.
 */
export function HeroWelcomeFrame({ hero, children }: { readonly hero: boolean; readonly children?: ReactNode }) {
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
  useEffect(() => {
    if (hero) welcomeController.ensureFallbackHostConfig();
  }, [hero, welcomeController]);
  const welcomeEnabled = resolveWelcomeGuideEnabled({
    formStatus: welcomeSnapshot.formStatus,
    hostValue: welcomeSnapshot.hostValue,
    writable: welcomeSnapshot.writable,
    optimisticValue: welcomeSnapshot.optimisticValue,
    localPreference: welcomeSnapshot.localPreference,
    workspaceWelcomeGuide: sessionHero.workspaceWelcomeGuide ?? welcomeSnapshot.fallbackHostValue
  });
  const showWelcome = hero && !sessionHero.suppress && welcomeEnabled;
  const [compact, setCompact] = useState(false);
  const [compactPrompt, setCompactPrompt] = useState<string>();
  useEffect(() => {
    setCompact(false);
    setCompactPrompt(undefined);
  }, [sessionId, showWelcome]);
  const handleStartPrompt = useCallback((prompt: string): boolean => {
    const focusChat = sessionHero.focusChat;
    if (focusChat === undefined) return false;
    const filled = focusChat(prompt);
    if (filled) {
      setCompactPrompt(prompt);
      setCompact(true);
    }
    return filled;
  }, [sessionHero.focusChat]);
  useEffect(() => {
    if (!showWelcome || compact) return;
    const content = marker.current?.closest(CONVERSATION_CONTENT);
    if (content === null || content === undefined) return;
    const onInput = (event: Event): void => {
      if (!insideComposer(event.target)) return;
      const target = event.target;
      const text = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
        ? target.value
        : target instanceof HTMLElement
          ? target.textContent ?? ""
          : "";
      if (text.trimStart().startsWith("/")) {
        setCompactPrompt(undefined);
        setCompact(true);
      }
    };
    content.addEventListener("input", onInput, true);
    return () => { content.removeEventListener("input", onInput, true); };
  }, [compact, showWelcome]);
  return <>
    {showWelcome && <WelcomeGuide
      dismissing={welcomeSnapshot.saving}
      error={welcomeSnapshot.error}
      compact={compact}
      compactPrompt={compactPrompt}
      onToggleCompact={setCompact}
      onDismiss={() => { void welcomeController.setEnabled(false); }}
      onStartPrompt={sessionHero.focusChat === undefined ? undefined : handleStartPrompt}
    />}
    <span ref={marker} className="oh-story-bridge-marker" hidden aria-hidden />
    {children}
  </>;
}

