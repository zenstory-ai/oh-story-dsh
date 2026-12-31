import { stat } from "node:fs/promises";
import { posix, win32 } from "node:path";
import type { SubprocessRuntime } from "@deepseek-ai/dsh-subprocess";

const PROBE_TIMEOUT_MS = 5_000;
const PROBE_OUTPUT_BYTES = 4 * 1_024 * 1_024;

/** Run one probe command and return its combined output, or `undefined` when it cannot run or fails. */
export type CommandProbe = (command: string, args: readonly string[]) => Promise<string | undefined>;

export interface PythonProbe { readonly ok: boolean; readonly version?: string | undefined; readonly minimum: string }

/** A Python version floor as `[major, minor]`. */
export type PythonFloor = readonly [major: number, minor: number];
/** Every bundled Drama script declares `MINIMUM_PYTHON = (3, 9)`. */
export const DRAMA_PYTHON: PythonFloor = [3, 9];
/** video-recap-skills documents Python 3.10 or newer. */
export const VIDEO_PYTHON: PythonFloor = [3, 10];

/**
 * Probe through DSH's `ctx.subprocess`, the seam DSH's own tools spawn through: the child gets DSH's
 * scrubbed environment and managed process range, so the probe sees what DSH's children see. The
 * service and its spawn contract are identical on 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.1.
 */
export function subprocessCommandOutput(subprocess: SubprocessRuntime, cwd = process.cwd()): CommandProbe {
  return async (command, args) => {
    const abort = new AbortController();
    const timer = setTimeout(() => { abort.abort(); }, PROBE_TIMEOUT_MS);
    try {
      const handle = subprocess.spawn({
        argv: [command, ...args],
        cwd,
        stdio: { stdin: "ignore", stdout: { maxBytes: PROBE_OUTPUT_BYTES }, stderr: { maxBytes: PROBE_OUTPUT_BYTES } },
        graceMs: 1_000,
        signal: abort.signal
      });
      const outcome = await handle.done;
      if (abort.signal.aborted || outcome.exitCode !== 0) return undefined;
      const stdout = handle.collected.stdout?.readFrom(0).text ?? "";
      const stderr = handle.collected.stderr?.readFrom(0).text ?? "";
      return `${stdout}${stderr}`.trim();
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * The probe a Host plugin context should use. Without DSH's subprocess service nothing is available:
 * `oh_story_media_run`, the only thing that starts these programs, needs the same service.
 */
export function hostCommandProbe(subprocess: SubprocessRuntime | undefined): CommandProbe {
  return subprocess === undefined ? () => Promise.resolve(undefined) : subprocessCommandOutput(subprocess);
}

/** Whether a program is on the PATH that DSH gives its children, looked up without starting it. */
export type CommandLookup = (command: string) => Promise<boolean>;

export function hostCommandLookup(subprocess: SubprocessRuntime | undefined): CommandLookup {
  return async (command) => subprocess !== undefined
    && await subprocess.resolveExecutable(command, undefined, AbortSignal.timeout(PROBE_TIMEOUT_MS)).then(() => true, () => false);
}

/** Each upstream Skill set has its own floor, so the caller names the one it runs. */
export function pythonVersion(value: string | undefined, floor: PythonFloor): PythonProbe {
  const minimum = `${String(floor[0])}.${String(floor[1])}`;
  const match = /Python\s+(\d+)\.(\d+)(?:\.(\d+))?/u.exec(value ?? "");
  if (match === null) return { ok: false, minimum };
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return { ok: major > floor[0] || (major === floor[0] && minor >= floor[1]), version: match[0].replace(/^Python\s+/u, ""), minimum };
}

/**
 * The interpreter the host will run upstream scripts with. The first command
 * that meets the version floor wins; an interpreter that answers but is too old
 * is reported only when nothing better exists, so `python3` at 3.9 does not hide
 * `python` at 3.12. The command is written into the adapter config's argv, so
 * this is the same choice everywhere the plugin starts Python.
 */
export async function hostPython(
  floor: PythonFloor,
  probe: CommandProbe,
  platform: NodeJS.Platform = process.platform
): Promise<{ readonly command: string; readonly probe: PythonProbe }> {
  const candidates: readonly { readonly command: string; readonly args: readonly string[] }[] = platform === "win32"
    ? [
        { command: "python3", args: [] },
        { command: "python", args: [] },
        { command: "py", args: ["-3"] }
      ]
    : [
        { command: "python3", args: [] },
        { command: "python", args: [] }
      ];
  let fallback: { readonly command: string; readonly probe: PythonProbe } | undefined;
  for (const candidate of candidates) {
    const parsed = pythonVersion(await probe(candidate.command, [...candidate.args, "--version"]), floor);
    if (parsed.ok) return { command: candidate.command, probe: parsed };
    if (parsed.version !== undefined) fallback ??= { command: candidate.command, probe: parsed };
  }
  return fallback ?? { command: "python3", probe: { ok: false, minimum: pythonVersion(undefined, floor).minimum } };
}

/** Windows runners search the Session cwd before PATH for bare executable names. Restrict
 * media probes, scripts and generated adapter commands to absolute host PATH entries. */
export function mediaPythonPaths(name: string, searchPath: string, platform: NodeJS.Platform): string[] {
  const windows = platform === "win32";
  const paths = windows ? win32 : posix;
  const candidates = new Set<string>();
  for (const entry of searchPath.split(paths.delimiter)) {
    const root = windows ? entry.replace(/^"|"$/gu, "") : entry;
    if (!paths.isAbsolute(root) || (windows && paths.parse(root).root.length < 3)) continue;
    candidates.add(paths.join(root, windows ? name + ".exe" : name));
  }
  return [...candidates];
}

/** Where `mediaPython` looks; a test names another machine. */
export interface PythonSearchHost {
  readonly platform: NodeJS.Platform;
  readonly searchPath: string;
  readonly isFile: (path: string) => Promise<boolean>;
}

/**
 * macOS ships `/usr/bin/python3` as a stub: without the developer tools, running it opens a system
 * dialog that asks to install them. `xcode-select -p` fails in exactly that state and opens nothing.
 */
const MACOS_PYTHON_STUB = "/usr/bin/python3";

export async function mediaPython(floor: PythonFloor, probe: CommandProbe, host: PythonSearchHost = {
  platform: process.platform,
  searchPath: process.env.PATH ?? "",
  isFile: (path) => stat(path).then((info) => info.isFile(), () => false)
}) {
  const resolved = new Map<string, string>();
  const result = await hostPython(floor, async (name, args) => {
    for (const path of mediaPythonPaths(name, host.searchPath, host.platform)) {
      if (!await host.isFile(path)) continue;
      if (host.platform === "darwin" && path === MACOS_PYTHON_STUB && await probe("/usr/bin/xcode-select", ["-p"]) === undefined) continue;
      const output = await probe(path, args);
      if (pythonVersion(output, floor).version === undefined) continue;
      resolved.set(name, path);
      return output;
    }
    return undefined;
  }, host.platform);
  return { command: resolved.get(result.command), probe: result.probe };
}
