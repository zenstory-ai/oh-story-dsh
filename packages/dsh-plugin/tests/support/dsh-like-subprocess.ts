import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { scrubbedParentEnv, type SubprocessRuntime, type SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";

/**
 * A subprocess service that builds the child environment exactly as DSH's local provider does:
 * `childEnv(extra)` = `{ ...scrubbedParentEnv(), ...extra }` (packages/subprocess/subprocess-local/
 * src/spawn.ts, identical on 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.1), with DSH's own exported
 * `scrubbedParentEnv`. Collected output is read back through `collected.*.readFrom(offset)`, and the
 * spec's signal ends the child.
 */
export function dshLikeSubprocess(spawned: SubprocessSpawnSpec[] = []): SubprocessRuntime {
  return {
    spawn(spec: SubprocessSpawnSpec) {
      spawned.push(spec);
      const child = spawn(spec.argv[0]!, spec.argv.slice(1), { cwd: spec.cwd, env: { ...scrubbedParentEnv(), ...spec.env }, stdio: ["ignore", "pipe", "pipe"] });
      spec.signal?.addEventListener("abort", () => { child.kill(); }, { once: true });
      const reader = (stream: Readable) => {
        let captured = Buffer.alloc(0);
        stream.on("data", (chunk: Buffer) => { captured = Buffer.concat([captured, chunk]); });
        return { readFrom: (from: number) => ({ text: captured.subarray(from).toString("utf8"), nextOffset: captured.length, lossy: false }) };
      };
      const collected = { stdout: reader(child.stdout), stderr: reader(child.stderr) };
      const done = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((accept, reject) => {
        child.once("error", reject);
        child.once("close", (exitCode, signal) => { accept({ exitCode, signal }); });
      });
      return {
        stdin: undefined, stdout: undefined, stderr: undefined, control: undefined,
        collected,
        done,
        terminate: () => { child.kill(); },
        waitForExit: async () => { await done; return true; }
      };
    }
  } as unknown as SubprocessRuntime;
}

