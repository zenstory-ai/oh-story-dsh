/**
 * Every place where the plugin bridges a difference between the supported DeepSeek Harness host
 * lines (see `dsh-hosts.json`): 0.2.2-rc.5 (the default line, whose types the workspace compiles
 * against), 0.2.3-alpha.4 and 0.3.0-rc.1. `pnpm typecheck:hosts` compiles `src` against each
 * line's own types, so a shim here must type-check on all of them.
 *
 * Each shim names the line that needs it and the condition that retires it. Anything DSH types
 * identically on every supported line is imported directly where it is used, not wrapped here.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Context } from "@deepseek-ai/cordis";
import type { WebRoute } from "@deepseek-ai/dsh-host-webserver";
import type { SessionHeader } from "@deepseek-ai/dsh-session";
import type { ToolDefinition, ToolExecution } from "@deepseek-ai/dsh-tools";

/**
 * Mark a tool `independent` of the Session's selected execution host. DSH 0.2.3-alpha.4 lets a
 * Session run tools on another host and refuses a tool without a host mode there before policy
 * (`ENVIRONMENT_UNSUPPORTED`; `HOST_UNSUPPORTED` on 0.3.0+). The plugin's tools spawn a child,
 * read files bundled with the plugin, or return a UI intent, so none of them depends on the target
 * machine — DSH marks its own spawn and skill tools the same way.
 *
 * Lines: 0.2.3-alpha.4 reads `environment`, 0.3.0-rc.1 reads `host`, 0.2.2-rc.5 declares neither
 * and ignores both. The fields are assigned after `defineTool` because the 0.2.2-rc.5 option types
 * reject them.
 * Exit: once 0.3 is the oldest supported line, pass `host: 'independent'` to `defineTool` and
 * delete this helper.
 */
export function independentTool(definition: ToolDefinition): ToolDefinition {
  return Object.assign(definition, { environment: "independent" as const, host: "independent" as const });
}

/** The cross-line view of one tool call: fields that exist only on newer lines are optional. */
type CrossLineExecution = ToolExecution & {
  /** DSH 0.2.3-alpha.4: the execution host a call is bound to. */
  readonly environment?: unknown;
  /** DSH 0.3.0+: the same target under its renamed field. */
  readonly host?: unknown;
  /** DSH 0.2.3-alpha.4+: the resolved definition; absent on 0.2.2-rc.5. */
  readonly definition?: DerivedDefinition;
};

interface DerivedDefinition {
  readonly name: string;
  readonly origin?: DerivedDefinition;
}

/**
 * True when DSH bound this call to a non-local execution host. Its file tools then act on that
 * host's files, so host-side checks would judge files other than the ones being written.
 *
 * Lines: `exec.environment` on 0.2.3-alpha.4, `exec.host` on 0.3.0-rc.1; 0.2.2-rc.5 has no
 * execution hosts, so every call is local there.
 * Exit: once 0.3 is the oldest supported line, read the typed `exec.host` directly.
 */
export function boundToEnvironment(exec: ToolExecution): boolean {
  const target = exec as CrossLineExecution;
  return target.environment !== undefined || target.host !== undefined;
}

/**
 * The name of the tool a call runs, before any host registry renamed a copy of it. DSH's exec-host
 * `prefix` style offers per-host copies such as `build_write` whose `definition.origin` names the
 * definition they were derived from; name-based checks follow that chain instead of parsing the
 * prefix, whose separator is configurable. Calls without a resolved definition keep `exec.name`.
 *
 * Lines: `exec.definition` and `definition.origin` exist from 0.2.3-alpha.4; 0.2.2-rc.5 has neither
 * and never renames tools.
 * Exit: once 0.2.2 is dropped, read the typed `exec.definition` directly.
 */
export function baseToolName(exec: ToolExecution): string {
  let definition = (exec as CrossLineExecution).definition;
  if (definition === undefined) return exec.name;
  for (let depth = 0; definition.origin !== undefined && depth < 16; depth += 1) definition = definition.origin;
  return definition.name;
}

/**
 * Whether a Session must never get the creative editor: subagent and side children, and any child
 * that records a parent — except a rewind child, which names its archived source as
 * `parentSession` but is an ordinary Session.
 *
 * Lines: 0.2.2-rc.5 types `origin` as `'subagent'` only; 0.2.3-alpha.4 adds `'side'`; 0.3.0-rc.1
 * adds `'rewind'` (a rewind child left by 0.3.0-alpha.1 already carried it). The value is widened
 * to `string` so the newer origins compare on every line.
 * Exit: once 0.3 is the oldest supported line, compare the typed `SessionOrigin` directly.
 */
export function isChildSessionHeader(header: SessionHeader): boolean {
  const origin: string | undefined = header.origin;
  return origin === "subagent" || origin === "side" || (header.parentSession !== undefined && origin !== "rewind");
}

/** One `webServer` route that the Host serves without DSH browser authentication. */
export type AnonymousWebRoute = WebRoute & { readonly auth: "anonymous" };

/**
 * Register a route that must answer requests without DSH's browser session, such as sandboxed
 * game previews that carry their own capability token.
 *
 * Lines: 0.2.3-alpha.4 added `WebRoute.auth` and requires authentication when it is omitted;
 * 0.2.2-rc.5 has no route authentication (every named route is anonymous) and ignores the field.
 * Exit: once 0.2.2 is dropped, register `{ ..., auth: 'anonymous' }` on `context.webServer` inline.
 */
export function registerAnonymousWebRoute(context: Context, route: AnonymousWebRoute): () => void {
  return context.webServer.register(route);
}

/** A `webserver/request` waterfall listener. */
export type WebServerRequestListener = (request: IncomingMessage, response: ServerResponse, next: () => Promise<void>) => Promise<void>;

/**
 * Listen on `webserver/request`, the waterfall every HTTP request passes before
 * `webserver/authorize` and named routes.
 *
 * Lines: the event exists from 0.2.3-alpha.4; 0.2.2-rc.5 neither declares nor emits it, so the
 * listener is inert there (that line has no pre-route authorization to work around).
 * Exit: once 0.2.2 is dropped, call `context.on('webserver/request', listener)` directly.
 */
export function onWebServerRequest(context: Context, listener: WebServerRequestListener): void {
  (context.on as (event: string, listener: WebServerRequestListener) => () => void)("webserver/request", listener);
}

/**
 * Whether the Host's browser renderer installs each client registration's `meta().stylesheets` as a
 * `<style data-plugin data-path>` before any component mounts, so the index-injected
 * `<link id="oh-story-workbench-css">` would only download the same 150 KB a second time.
 *
 * Lines: the renderer's module styles (`ui-renderer/src/client/styles/document-styles.ts`) ship
 * from 0.2.3-alpha.4; 0.2.2-rc.5's loader ignores `meta`. The capability is client-side, so the Host
 * reads its marker from the same release of `client-modules`: the `clientModules` service gained
 * `graphFor(principal)` (the per-Peer boot graph) in 0.2.3-alpha.4 and keeps it on 0.3.0-rc.1; on
 * 0.2.2-rc.5 it has only `graph()`. A wrong answer costs one unstyled first paint, never an
 * unstyled workbench: the client links the stylesheet itself whenever no module `<style>` exists.
 * Exit: once 0.2.2 is dropped, delete the index injection, this helper and the CSS route.
 */
export function hostInstallsModuleStylesheets(context: Context): boolean {
  const lookup = (context as { readonly get?: (name: string) => unknown }).get;
  if (typeof lookup !== "function") return false;
  const modules = lookup.call(context, "clientModules") as { readonly graphFor?: unknown } | undefined;
  return typeof modules?.graphFor === "function";
}
