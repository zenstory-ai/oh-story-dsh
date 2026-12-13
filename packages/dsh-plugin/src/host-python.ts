import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { SubprocessRuntime } from "@deepseek-ai/dsh-subprocess";

const execFileAsync = promisify(execFile);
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

/** Probe with Node's `execFile`: the fallback for a Host composed without DSH's subprocess service. */
export async function commandOutput(command: string, args: readonly string[]): Promise<string | undefined> {
  try {
    const { stdout, stderr } = await execFileAsync(command, [...args], { encoding: "utf8", timeout: PROBE_TIMEOUT_MS, maxBuffer: PROBE_OUTPUT_BYTES });
    return `${stdout}${stderr}`.trim();
  } catch { return undefined; }
}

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

/** The probe a Host plugin context should use: DSH's subprocess service when composed, else `execFile`. */
export function hostCommandProbe(subprocess: SubprocessRuntime | undefined): CommandProbe {
  return subprocess === undefined ? commandOutput : subprocessCommandOutput(subprocess);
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
  probe: CommandProbe = commandOutput,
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
