import { useEffect, useRef, type ReactNode } from "react";
import type { DramaAdapterModality } from "../drama-adapters.js";
import type { DramaPreflight } from "./drama-production-view.js";
import { GENERATION_SERVICE_NAME } from "./production-prompts.js";
import { useStableCallback } from "./use-stable-callback.js";
import { endpoint, isWalkingTabs, onEscape } from "./workbench-ui.js";

export type GenerationModality = Exclude<DramaAdapterModality, "tts">;

/** The check must never hold a click up: past this the message is sent as if it had not run. */
const CHECK_TIMEOUT_MS = 4000;

/** Asks the host now, so a service connected a moment ago counts. Only a certain "none" holds the message back. */
export async function generationServiceMissing(sessionId: string, modality: GenerationModality): Promise<boolean> {
  try {
    const response = await fetch(endpoint("drama-preflight", sessionId), { signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    if (!response.ok) return false;
    const { adapters, adapterConfig } = await response.json() as DramaPreflight;
    // A config file the creator brought may name services this summary does not list.
    return adapterConfig.generated && !adapters.some((adapter) => adapter.modality === modality && adapter.configured);
  } catch {
    return false;
  }
}

/** Renders what an order waits for beside its button. `card` tells apart cards that order the same thing. */
export type OrderNoteFor = (key: string, card?: string) => ReactNode;

/** Away from its button the note names the order (`subject`) and has a button to put it away; Escape does so anywhere. */
export function ServiceNote({ modality, subject, trigger, onConnect, onProceed, onCancel }: {
  readonly modality: GenerationModality;
  readonly subject?: string | undefined;
  /** The button that was pressed, if it is still there. */
  readonly trigger: Element | null;
  readonly onConnect: () => void;
  readonly onProceed: () => void;
  readonly onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const before = useRef<Element | null>(null);
  const text = `${subject === undefined ? "" : `${subject}还没发出：`}还没连接${GENERATION_SERVICE_NAME[modality]}生成服务`;
  // The pressed button was disabled while the check ran, which dropped the keyboard focus.
  useEffect(() => {
    before.current = document.activeElement;
    if (!isWalkingTabs()) ref.current?.focus({ preventScroll: true });
  }, []);
  const cancel = useStableCallback(() => {
    // Safari does not focus a button on a click, which leaves the body.
    const target = [trigger, before.current].find((element) => element instanceof HTMLElement && element.isConnected && element !== document.body);
    onCancel();
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  });
  useEffect(() => onEscape(() => ref.current, cancel), [cancel]);
  return <div
    ref={ref}
    className="oh-drama-service-note"
    role="group"
    aria-label={text}
    tabIndex={-1}
    onPointerDown={(event) => { event.stopPropagation(); }}
  >
    <span>{text}</span>
    <button type="button" onClick={onConnect}>去连接</button>
    <button type="button" onClick={onProceed}>发给 AI 继续准备</button>
    {subject !== undefined && <button type="button" onClick={cancel}>取消</button>}
  </div>;
}
