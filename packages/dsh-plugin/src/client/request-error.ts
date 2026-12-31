import type { HostText } from "../host-text.js";
import { errorText, message, UiError, type UiText } from "./i18n.js";

/**
 * The plugin's routes answer every failure as `{ code: "oh-story/<reason>", message }`
 * (`WorkspaceErrorBody` in `workspace-route.ts`). `code` is stable for decisions; `message` is
 * text for the person at the workbench.
 */
export interface RouteErrorBody {
  readonly code: string;
  readonly message: string | HostText;
}

const filled = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

function hostText(value: unknown): value is HostText {
  if (typeof value !== "object" || value === null) return false;
  const { en, zh } = value as { readonly en?: unknown; readonly zh?: unknown };
  return filled(en) && filled(zh);
}

/** The route error carried by a parsed JSON body, or undefined when the body is not one. */
export function routeErrorBody(value: unknown): RouteErrorBody | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { code, message } = value as { readonly code?: unknown; readonly message?: unknown };
  return typeof code === "string" && code.startsWith("oh-story/") && (filled(message) || hostText(message))
    ? { code, message }
    : undefined;
}

/**
 * A failed workbench request. `text` is what the workbench may show and `fault` the HTTP or JSON
 * reason behind it. `code` is the route's `oh-story/<reason>` when the body carried one.
 */
export class WorkspaceRequestError extends UiError {
  constructor(readonly status: number, text: UiText, readonly code?: string, readonly fault: UiText = `HTTP ${String(status)}`) { super(text); }
}

/** Why a request failed, for a notice's 详情: a plain sentence, then the technical reason. */
export function failureDetail(reason: unknown): UiText {
  if (reason instanceof WorkspaceRequestError) return message("shared.detail.reason", { message: reason.text, reason: reason.fault });
  // fetch() rejects with the browser's own English text when no answer arrives at all.
  return message("shared.detail.reason", { message: message("shared.request.unreachable"), reason: errorText(reason) });
}

function statusMessage(status: number): UiText {
  if (status === 401 || status === 403) return message("shared.request.denied");
  if (status === 404) return message("shared.request.notFound");
  return message("shared.request.failed");
}

/** The JSON body of a workbench request; any other answer throws a {@link WorkspaceRequestError}. */
export async function json<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.toLocaleLowerCase().includes("application/json");
  if (!response.ok) {
    const body = isJson ? routeErrorBody(await response.json().catch(() => undefined)) : undefined;
    throw body === undefined
      ? new WorkspaceRequestError(response.status, statusMessage(response.status))
      : new WorkspaceRequestError(response.status, body.message, body.code, message("shared.request.fault.code", { code: body.code, status: response.status }));
  }
  const unreadable = (fault: UiText): WorkspaceRequestError => new WorkspaceRequestError(response.status, message("shared.request.unreadable"), undefined, fault);
  if (!isJson) throw unreadable(message("shared.request.fault.notJson", { type: contentType || message("shared.request.fault.noType") }));
  try {
    return await response.json() as T;
  } catch {
    throw unreadable(message("shared.request.fault.brokenJson"));
  }
}
