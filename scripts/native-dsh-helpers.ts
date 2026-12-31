import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Cross-platform pnpm execution (uses cmd.exe on Windows where pnpm is pnpm.cmd). */
export function runPnpm(
  cwd: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  stdio: "pipe" | "inherit" = "pipe"
): void {
  const command = process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : "pnpm";
  const finalArgs = process.platform === "win32" ? ["/d", "/s", "/c", "pnpm", ...args] : [...args];
  const result = spawnSync(command, finalArgs, { cwd, env, encoding: "utf8", stdio });
  if (result.status !== 0) {
    throw new Error(
      `Command failed: pnpm ${args.join(" ")}\n${result.error?.message ?? ""}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`
    );
  }
}

/** Exact WebSocket route carrying every Typert Remote stream. */
export const REMOTE_STREAM_MUX_PATH = "/api/remote.mux";

export interface HistoryEvent {
  readonly seq: number;
  readonly type: string;
  readonly data: unknown;
}

interface HistoryRecord {
  readonly type: string;
  readonly event: HistoryEvent;
}

let dshAuthCookie: string | undefined;

/** `dsh web` prints its signed entry as `dsh web: <origin>/?token=…` on every supported line. */
const DSH_WEB_ENTRY = /dsh web: (?<origin>https?:\/\/[^\s/?#]+)\/\?token=[A-Za-z0-9_.-]+/u;

/**
 * The origin and signed entry URL `dsh web` printed, or undefined before it has printed one. The
 * Host binds `--port 0` itself and prints the bound port (webserver `getOrigin()` reads the
 * listener's port on 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.1), so nothing can take the port
 * between choosing and binding it.
 */
export function parseDshWebEntry(output: string): { readonly origin: string; readonly tokenUrl: string } | undefined {
  const match = DSH_WEB_ENTRY.exec(output);
  const origin = match?.groups?.origin;
  return match === null || origin === undefined ? undefined : { origin, tokenUrl: match[0].slice("dsh web: ".length) };
}

export interface DshWeb {
  readonly child: ChildProcess;
  readonly origin: string;
  readonly tokenUrl: string;
}

/** The plugins `dsh web` reported as not running, with DSH's reason. */
export function inactiveDshEntries(output: string): readonly string[] {
  const [, report] = /^dsh: warning: \d+ (?:entry|entries) did not activate\n([\s\S]*)/mu.exec(output) ?? [];
  return report === undefined ? [] : [...report.matchAll(/^\S+ \(@?[\w./-]+\): .+$/gmu)].map(([line]) => line);
}

/**
 * Start `dsh web` on a port the Host binds itself, wait for its signed entry URL and exchange the
 * one-time token for the session cookie every later request carries. A Host that exits first fails
 * at once with its output instead of waiting out the timeout.
 */
export async function startDshWeb(dshBin: string, cwd: string, env: NodeJS.ProcessEnv, logs: string[]): Promise<DshWeb> {
  const child = spawn(process.execPath, [dshBin, "web", "--no-open", "--port", "0"], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => logs.push(chunk.toString("utf8")));
  child.stderr?.on("data", (chunk: Buffer) => logs.push(chunk.toString("utf8")));
  try {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`dsh web exited (${String(child.exitCode ?? child.signalCode)}) before printing its URL:\n${logs.join("").slice(-4_000)}`);
      }
      const entry = parseDshWebEntry(logs.join(""));
      if (entry !== undefined) {
        // DSH still serves without them, and what they do then fails far from the cause.
        const inactive = inactiveDshEntries(logs.join(""));
        if (inactive.length > 0) throw new Error(`dsh web started without some of its plugins:\n${inactive.join("\n")}`);
        await authorizeDsh(entry.tokenUrl);
        return { child, ...entry };
      }
      await new Promise((accept) => setTimeout(accept, 100));
    }
    throw new Error(`Timed out waiting for dsh web to print its URL:\n${logs.join("").slice(-4_000)}`);
  } catch (error) {
    await stopDshProcess(child);
    throw error;
  }
}

/**
 * DSH 0.1.2 gates Web and `/api` behind a session cookie. Exchange the one-time token the CLI
 * prints at startup for that cookie; the browser authorizes itself with the same URL, the way a
 * user would.
 */
async function authorizeDsh(tokenUrl: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(tokenUrl, { redirect: "manual" });
      const cookie = response.headers.getSetCookie().map((entry) => entry.split(";", 1)[0]).join("; ");
      if (cookie !== "") {
        dshAuthCookie = cookie;
        return;
      }
      lastError = new Error(`HTTP ${String(response.status)} without a session cookie`);
    } catch (error) { lastError = error; }
    await new Promise((accept) => setTimeout(accept, 150));
  }
  throw new Error(`DSH did not exchange its entry token for a session cookie: ${String(lastError)}`);
}

/**
 * Companion packages a DSH version is tested with when its own ranges have since picked up releases
 * that break it. The Cordis packages below release together and do not work in a mix, so all of them
 * are named. DSH 0.4.1-alpha.1 accepts their `alpha.2` (2026-12-31), with which its `approval` plugin
 * fails at startup: DSH then refuses every call that needs the creator's consent.
 */
const COMPANION_PINS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "0.4.1-alpha.1": {
    "@deepseek-ai/cordis": "4.3.1-alpha.1",
    "@deepseek-ai/cordis-plugin-group": "1.3.1-alpha.1",
    "@deepseek-ai/cordis-plugin-include": "1.3.1-alpha.1",
    "@deepseek-ai/cordis-plugin-loader": "1.3.1-alpha.1",
    "@deepseek-ai/cordis-plugin-timer": "1.4.1-alpha.1",
    "@deepseek-ai/cosmokit": "1.11.1-alpha.1",
    "@deepseek-ai/schemastery": "3.21.1-alpha.1"
  }
};

/**
 * The temporary install's workspace file. pnpm 11's default 24-hour `minimumReleaseAge` stays on
 * (the repository's cooldown policy, notes/testing/2026-11-21); only the DeepSeek Harness packages
 * under test are exempt, because a host line is tested the day it is published. Leaving
 * `minimumReleaseAge` unset keeps pnpm's non-strict default: a too-fresh transitive release falls
 * back to an older matching version instead of failing. The packed plugin is not installed here:
 * `dsh plugin add` takes it as a local tarball.
 */
export function dshInstallWorkspace(version: string): string {
  const pinned = COMPANION_PINS[version];
  return [
    "packages:", "  - .", "nodeLinker: hoisted",
    "minimumReleaseAgeExclude:", "  - '@deepseek-ai/*'",
    "allowBuilds:",
    "  '@deepseek-ai/dsh-subprocess-local': true", "  '@google/genai': false", "  koffi: true",
    "  node-addon-require-builtin: false", "  node-pty: true", "  protobufjs: false",
    ...pinned === undefined ? [] : ["overrides:", ...Object.entries(pinned).map(([name, range]) => `  '${name}': ${range}`)], ""
  ].join("\n");
}

/**
 * Install `@deepseek-ai/dsh@<version>` into `installation` and return its CLI entry. The store
 * usually holds the packages already, so the offline install runs first; when it cannot resolve,
 * the online install runs and the offline failure is reported rather than dropped.
 */
export async function installDsh(repositoryRoot: string, installation: string, version: string): Promise<string> {
  await mkdir(installation, { recursive: true });
  await writeFile(join(installation, "package.json"), `${JSON.stringify({ private: true, dependencies: { "@deepseek-ai/dsh": version } }, null, 2)}\n`);
  await writeFile(join(installation, "pnpm-workspace.yaml"), dshInstallWorkspace(version));
  try { runPnpm(repositoryRoot, ["--dir", installation, "install", "--offline"]); }
  catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).split("\n").find((line) => /ERR_PNPM|ERR!/u.test(line)) ?? "offline resolution failed";
    process.stderr.write(`DSH ${version}: offline install unavailable (${reason.trim()}); installing from the registry.\n`);
    runPnpm(repositoryRoot, ["--dir", installation, "install"]);
  }
  return join(installation, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
}

/** SemVer precedence with numeric prerelease identifiers (build metadata ignored); negative when `left` sorts first. */
export function compareVersions(left: string, right: string): number {
  const parse = (version: string): { readonly core: number[]; readonly pre: string[] } => {
    const withoutBuild = version.split("+", 1)[0] ?? "";
    const dash = withoutBuild.indexOf("-");
    const main = dash < 0 ? withoutBuild : withoutBuild.slice(0, dash);
    const pre = dash < 0 ? "" : withoutBuild.slice(dash + 1);
    return { core: main.split(".").map((part) => Number.parseInt(part, 10)), pre: pre === "" ? [] : pre.split(".") };
  };
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < 3; index += 1) {
    const difference = (a.core[index] ?? 0) - (b.core[index] ?? 0);
    if (difference !== 0) return difference;
  }
  // A release sorts after every prerelease of the same version.
  if (a.pre.length === 0 || b.pre.length === 0) return b.pre.length - a.pre.length;
  for (let index = 0; index < Math.max(a.pre.length, b.pre.length); index += 1) {
    const x = a.pre[index];
    const y = b.pre[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const numericX = /^\d+$/u.test(x);
    const numericY = /^\d+$/u.test(y);
    if (numericX && numericY) {
      const difference = Number(x) - Number(y);
      if (difference !== 0) return difference;
    } else if (numericX !== numericY) return numericX ? -1 : 1;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** True when the DSH under test is `minimum` or newer, so a version-scoped branch names a boundary rather than a prefix. */
export function dshAtLeast(version: string, minimum: string): boolean {
  return compareVersions(version, minimum) >= 0;
}

/**
 * DSH 0.1.7 creates its first-use workspace under the account's Documents folder, outside
 * DSH_HOME. Point it into the temporary root so a run never writes to the real home.
 */
export async function isolateFirstUseWorkspace(dshHome: string, documents: string): Promise<void> {
  await mkdir(documents, { recursive: true });
  await writeFile(
    join(dshHome, "profiles", "web", "cordis.patch.yml"),
    `- id: workspace-controller\n  config:\n    documentsDirectory: ${JSON.stringify(documents)}\n`
  );
}

/** Current session cookie obtained by {@link startDshWeb}, for raw HTTP contract checks. */
export function dshAuthCookieHeader(): string {
  return dshAuthCookie ?? "";
}

/** Every request to DSH carries the session cookie obtained by {@link startDshWeb}. */
export async function dshFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  return fetch(input, { ...init, headers: { ...init.headers as Record<string, string>, cookie: dshAuthCookie ?? "" } });
}

/**
 * DSH 0.1.2 addresses Remotes as `<namespace>/<method>` and carries the call in
 * a single `args` field, so the wire method must equal the endpoint path.
 */
export async function rpc<T>(origin: string, endpoint: string, args: object, rpcPrefix = "oh-story"): Promise<T> {
  const rpcId = `${rpcPrefix}-${crypto.randomUUID()}`;
  const deadline = Date.now() + 15_000;
  while (true) {
    const response = await dshFetch(`${origin}/api/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "client-request", rpcId, method: endpoint, payload: { args } })
    });
    const body = await response.text();
    if (response.status === 404 && body.trim() === "not found" && Date.now() < deadline) {
      await new Promise((accept) => setTimeout(accept, 100));
      continue;
    }
    let envelope: {
      readonly rpcId: string;
      readonly result:
        | { readonly ok: true; readonly value: T }
        | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } };
    };
    try { envelope = JSON.parse(body) as typeof envelope; }
    catch { throw new Error(`DSH ${endpoint} returned HTTP ${String(response.status)} with a non-JSON body: ${body.slice(0, 200)}`); }
    if (!response.ok || envelope.rpcId !== rpcId || !envelope.result.ok) {
      throw new Error(`DSH ${endpoint} failed: ${JSON.stringify(envelope)}`);
    }
    return envelope.result.value;
  }
}

/** One provider group of the Host model catalog. */
export interface ModelCatalogGroups {
  readonly groups: readonly { readonly id: string; readonly models: readonly { readonly id: string }[] }[];
}

/**
 * Read the Host model catalog via the settings-controller `models/catalog` Remote.
 */
export function modelCatalog(origin: string): Promise<ModelCatalogGroups> {
  return rpc<ModelCatalogGroups>(origin, "models/catalog", {});
}

/**
 * `session.history` is gone: the durable log now arrives as the opening
 * snapshot of the `session/follow` stream, multiplexed over one WebSocket.
 */
export async function sessionEvents(origin: string, sessionId: string): Promise<readonly HistoryEvent[]> {
  const address = `${origin.replace(/^http/u, "ws")}${REMOTE_STREAM_MUX_PATH}`;
  // Node's WebSocket takes request headers through an option its DOM types omit.
  const socket = new WebSocket(address, { headers: { cookie: dshAuthCookie ?? "" } } as unknown as string[]);
  let stalled: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<readonly HistoryEvent[]>((accept, reject) => {
      const streamId = crypto.randomUUID();
      stalled = setTimeout(() => { reject(new Error("DSH session/follow produced no opening snapshot.")); }, 30_000);
      socket.addEventListener("error", () => { reject(new Error("DSH session/follow stream failed to open.")); });
      socket.addEventListener("close", () => { reject(new Error("DSH closed session/follow before the opening snapshot.")); });
      socket.addEventListener("open", () => {
        socket.send(JSON.stringify({
          type: "open",
          streamId,
          endpoint: "session/follow",
          payload: { args: { request: { address: { kind: "session", sessionId }, maxMessages: 1_000 } } }
        }));
      });
      socket.addEventListener("message", (message: MessageEvent) => {
        const frame = JSON.parse(String(message.data)) as {
          readonly type: string;
          readonly streamId: string;
          readonly value?: { readonly type: string; readonly records?: readonly HistoryRecord[] };
          readonly error?: { readonly message: string };
        };
        if (frame.streamId !== streamId) return;
        if (frame.type === "error") { reject(new Error(`DSH session/follow failed: ${frame.error?.message ?? "unknown"}`)); return; }
        if (frame.type !== "item" || frame.value?.type !== "snapshot") return;
        accept((frame.value.records ?? []).filter((record) => record.type === "event").map((record) => record.event));
      });
    });
  } finally {
    clearTimeout(stalled);
    socket.close();
  }
}

export async function stopDshProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGINT");
  await Promise.race([
    new Promise<void>((accept) => child.once("exit", () => accept())),
    new Promise<void>((accept) => setTimeout(accept, 3_000))
  ]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}
