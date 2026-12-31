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

/** A failed workbench request; `code` is the route's `oh-story/<reason>` when the body carried one. */
export class WorkspaceRequestError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

/** The JSON body of a workbench request; any other answer throws a {@link WorkspaceRequestError}. */
export async function json<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.toLocaleLowerCase().includes("application/json");
  if (!response.ok) {
    if (isJson) {
      const body = routeErrorBody(await response.json().catch(() => undefined));
      if (body !== undefined) throw new WorkspaceRequestError(response.status, body.message, body.code);
    }
    throw new WorkspaceRequestError(response.status, `请求失败（HTTP ${String(response.status)}）`);
  }
  if (!isJson) {
    throw new WorkspaceRequestError(response.status, `响应不是有效的 JSON（${contentType || "unknown"}）`);
  }
  try {
    return await response.json() as T;
  } catch {
    throw new WorkspaceRequestError(response.status, "无法解析服务端返回的 JSON 数据。");
  }
}
