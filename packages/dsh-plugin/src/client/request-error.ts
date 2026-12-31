/**
 * The plugin's routes answer every failure as `{ code: "oh-story/<reason>", message }`
 * (`WorkspaceErrorBody` in `workspace-route.ts`). `code` is stable for decisions; `message` is
 * Chinese text the workbench shows as is.
 */
export interface RouteErrorBody {
  readonly code: string;
  readonly message: string;
}

/** The route error carried by a parsed JSON body, or undefined when the body is not one. */
export function routeErrorBody(value: unknown): RouteErrorBody | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { code, message } = value as { readonly code?: unknown; readonly message?: unknown };
  return typeof code === "string" && code.startsWith("oh-story/") && typeof message === "string" && message.trim() !== ""
    ? { code, message }
    : undefined;
}

/**
 * A failed workbench request. `message` is plain text the workbench may show and `fault` the HTTP or
 * JSON reason behind it. `code` is the route's `oh-story/<reason>` when the body carried one.
 */
export class WorkspaceRequestError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string, readonly fault = `HTTP ${String(status)}`) { super(message); }
}

/** Why a request failed, for a notice's 详情: a plain sentence, then the technical reason. */
export function failureDetail(reason: unknown): string {
  if (reason instanceof WorkspaceRequestError) return `${reason.message}（${reason.fault}）`;
  // fetch() rejects with the browser's own English text when no answer arrives at all.
  return `连不上 DSH，请确认它还在运行。（${reason instanceof Error ? reason.message : String(reason)}）`;
}

function statusMessage(status: number): string {
  if (status === 401 || status === 403) return "DSH 没有允许这次请求，请刷新页面再试。";
  if (status === 404) return "要找的内容不在了。";
  return "DSH 没能完成这次请求，请稍后重试。";
}

/** The JSON body of a workbench request; any other answer throws a {@link WorkspaceRequestError}. */
export async function json<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.toLocaleLowerCase().includes("application/json");
  if (!response.ok) {
    const body = isJson ? routeErrorBody(await response.json().catch(() => undefined)) : undefined;
    throw body === undefined
      ? new WorkspaceRequestError(response.status, statusMessage(response.status))
      : new WorkspaceRequestError(response.status, body.message, body.code, `${body.code}，HTTP ${String(response.status)}`);
  }
  const unreadable = (fault: string): WorkspaceRequestError => new WorkspaceRequestError(response.status, "DSH 返回的内容读不出来，请刷新页面再试。", undefined, fault);
  if (!isJson) throw unreadable(`不是 JSON：${contentType || "没有类型"}`);
  try {
    return await response.json() as T;
  } catch {
    throw unreadable("JSON 不完整");
  }
}
