import { useEffect, useRef, type ReactNode } from "react";
import type { DramaAdapterModality } from "../drama-adapters.js";
import type { DramaPreflight } from "./drama-production-view.js";
import { endpoint } from "./workbench-ui.js";

export type GenerationModality = Exclude<DramaAdapterModality, "tts">;

const SERVICE_NAME: Readonly<Record<GenerationModality, string>> = { image: "图片", video: "视频", music: "配乐" };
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

/** Renders the line beside the button that was pressed, or nothing. */
export type ServiceNoteFor = (key: string) => ReactNode;

/** Away from its button the note names the order and can be put away. */
export function ServiceNote({ modality, subject, onConnect, onProceed, onCancel }: {
  readonly modality: GenerationModality;
  readonly subject?: string | undefined;
  readonly onConnect: () => void;
  readonly onProceed: () => void;
  readonly onCancel?: (() => void) | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const text = `${subject === undefined ? "" : `${subject}还没发出：`}还没连接${SERVICE_NAME[modality]}生成服务`;
  // The pressed button was disabled while the check ran, which dropped the keyboard focus.
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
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
    <button type="button" onClick={onProceed}>仍然继续</button>
    {onCancel !== undefined && <button type="button" onClick={onCancel}>取消</button>}
  </div>;
}
