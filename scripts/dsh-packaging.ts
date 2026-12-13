/**
 * Packaging contracts between the built plugin and the DSH host, checked at build time:
 * which host packages the Host bundle shares with DSH (peers), which module-table entries the
 * browser bundle requests, and the hand-written client registration banner.
 */
import { runInNewContext } from "node:vm";

/**
 * The shell's frozen module table (`@deepseek-ai/dsh-client-web` `PLATFORM_MODULES`), identical on
 * dsh-v0.2.2-rc.5, dsh-v0.2.3-alpha.4 and dsh-v0.3.0-rc.1. A client bundle may require these
 * without declaring them; anything else must be listed in `dsh.client.external`.
 */
export const CLIENT_BASELINE_MODULES: readonly string[] = [
  "react", "react/jsx-runtime", "react-dom", "react-dom/client", "@deepseek-ai/cordis",
  "zod", "@tanstack/react-virtual",
  "@deepseek-ai/dsh-client-store",
  "@deepseek-ai/dsh-client-ui-slots",
  "@deepseek-ai/dsh-client-ui-primitives",
  "@deepseek-ai/dsh-client-ui-dockkit"
];

/** Compressed tarball budget, checked by the packaged smoke on the exact tarball CI publishes (~2.3 MB today). */
export const TARBALL_BYTES_BUDGET = 3_500_000;

export interface PluginManifest {
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly dsh?: { readonly client?: { readonly inject?: readonly string[]; readonly external?: readonly string[] } };
}

/** Package name of a bare specifier (`@scope/name/sub` → `@scope/name`), or undefined for node:/relative. */
export function packageOf(specifier: string): string | undefined {
  if (specifier.startsWith("node:") || specifier.startsWith(".") || specifier.startsWith("/")) return undefined;
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/** Bare packages an ESM bundle imports at runtime (static, side-effect, re-export and dynamic forms). */
export function bundleValueImports(source: string): Set<string> {
  const packages = new Set<string>();
  const patterns = [
    /^\s*import\s+(?!type\b)[^"';]*?\bfrom\s*["']([^"']+)["']/gmu,
    /^\s*import\s*["']([^"']+)["']/gmu,
    /^\s*export\s+(?!type\b)[^"';]*?\bfrom\s*["']([^"']+)["']/gmu,
    /\bimport\(\s*["']([^"']+)["']\s*\)/gu
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const name = match[1] === undefined ? undefined : packageOf(match[1]);
      if (name !== undefined) packages.add(name);
    }
  }
  return packages;
}

/**
 * A peer is a package the Host bundle loads from the running DSH and must share an instance with.
 * Every declared peer must be value-imported by the bundle, and every external package the bundle
 * value-imports must be a peer (otherwise a linked checkout would load its own copy).
 */
export function peerViolations(hostBundle: string, manifest: PluginManifest): string[] {
  const imported = bundleValueImports(hostBundle);
  const peers = new Set(Object.keys(manifest.peerDependencies ?? {}));
  const violations: string[] = [];
  for (const peer of [...peers].sort()) {
    if (!imported.has(peer)) violations.push(`peer ${peer} is never value-imported by lib/index.js; move it to devDependencies`);
  }
  for (const name of [...imported].sort()) {
    if (!peers.has(name)) violations.push(`lib/index.js value-imports ${name}, which is not a declared peer`);
  }
  return violations;
}

/** `@deepseek-ai/*` packages the client source names (types included), as their package roots. */
export function clientSourcePackages(sources: readonly string[]): Set<string> {
  const packages = new Set<string>();
  for (const source of sources) {
    for (const match of source.matchAll(/(?:\bfrom\s*|\bdeclare\s+module\s+|\bimport\s*\(\s*|^\s*import\s+)["'](@deepseek-ai\/[^"']+)["']/gmu)) {
      const name = match[1] === undefined ? undefined : packageOf(match[1]);
      if (name !== undefined) packages.add(name);
    }
  }
  return packages;
}

/**
 * `dsh.client.inject` names the dynamic client rows whose factories must arrive before ours: the
 * DSH client packages whose `/client` contracts the plugin consumes. Baseline modules are seeded by
 * the shell and are not rows; every non-baseline request in the built bundle needs `external`.
 */
export function clientViolations(manifest: PluginManifest, clientRequests: ReadonlySet<string>, sourcePackages: ReadonlySet<string>): string[] {
  const baseline = new Set(CLIENT_BASELINE_MODULES);
  const external = new Set(manifest.dsh?.client?.external ?? []);
  const inject = new Set(manifest.dsh?.client?.inject ?? []);
  const violations: string[] = [];
  for (const request of [...clientRequests].sort()) {
    if (!baseline.has(request) && !external.has(request)) violations.push(`lib/client.js requires ${request}, which is neither a DSH baseline module nor in dsh.client.external`);
  }
  const expected = [...sourcePackages].filter((name) => !baseline.has(name)).sort();
  for (const name of expected) {
    if (!inject.has(name)) violations.push(`client source uses ${name}, missing from dsh.client.inject`);
  }
  for (const name of [...inject].sort()) {
    if (!expected.includes(name)) violations.push(`dsh.client.inject lists ${name}, which the client source never uses${baseline.has(name) ? " (a baseline module, not a client row)" : ""}`);
  }
  return violations;
}

export interface ClientRegistration {
  readonly id: string;
  readonly requests: ReadonlySet<string>;
  readonly exports: Record<string, unknown>;
  /** `meta().stylesheets` text by path, as DSH 0.2.3-alpha.4 and later produce it; empty without `meta`. */
  readonly stylesheets: ReadonlyMap<string, string>;
}

/** A callable, constructible stand-in for any module export the factory touches while loading. */
function permissiveStub(): unknown {
  const target = function stub(): void { /* placeholder module export */ };
  const proxy: unknown = new Proxy(target, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => "" : key === "then" ? undefined : proxy),
    apply: () => proxy,
    construct: () => proxy as object
  });
  return proxy;
}

/**
 * Execute the built browser bundle against a stub `window.__ModuleLoader__`, as DSH's module system
 * does, and materialize its factory with a recording `require`. The banner is hand-written, so this
 * is the build-time proof that it still registers exactly one factory under the package name.
 */
export function evaluateClientRegistration(clientBundle: string): ClientRegistration {
  const registrations: unknown[] = [];
  const window = { __ModuleLoader__: { load: (registration: unknown) => { registrations.push(registration); } } };
  runInNewContext(clientBundle, { window, console }, { filename: "lib/client.js" });
  if (registrations.length !== 1) throw new Error(`lib/client.js registered ${String(registrations.length)} modules with __ModuleLoader__.load; expected exactly one.`);
  const registration = registrations[0] as { id?: unknown; factory?: unknown; meta?: unknown };
  if (typeof registration.id !== "string" || typeof registration.factory !== "function") {
    throw new Error("lib/client.js must register { id: string, factory: (require) => exports } with __ModuleLoader__.load.");
  }
  const requests = new Set<string>();
  const factory = registration.factory as (require: (specifier: string) => unknown) => unknown;
  const exports = factory((specifier) => { requests.add(specifier); return permissiveStub(); });
  if (typeof exports !== "object" || exports === null) throw new Error("lib/client.js factory did not return a module exports object.");
  const stylesheets = new Map<string, string>();
  if (registration.meta !== undefined) {
    if (typeof registration.meta !== "function") throw new Error("lib/client.js registration meta must be a function.");
    const meta = (registration.meta as () => { readonly stylesheets?: Record<string, { readonly text?: unknown }> })();
    for (const [path, descriptor] of Object.entries(meta.stylesheets ?? {})) {
      if (typeof descriptor.text !== "function") throw new Error(`lib/client.js meta stylesheet ${path} has no text producer.`);
      const text = (descriptor.text as (context: { asset(reference: string): string }) => unknown)({ asset: (reference) => reference });
      if (typeof text !== "string") throw new Error(`lib/client.js meta stylesheet ${path} did not produce text.`);
      stylesheets.set(path, text);
    }
  }
  return { id: registration.id, requests, exports: exports as Record<string, unknown>, stylesheets };
}
