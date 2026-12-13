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
