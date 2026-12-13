import { spawn } from "node:child_process";
import { scrubbedParentEnv, type SubprocessRuntime, type SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";

/**
 * A subprocess service that builds the child environment exactly as DSH's local provider does:
 * `childEnv(extra)` = `{ ...scrubbedParentEnv(), ...extra }` (packages/subprocess/subprocess-local/
 * src/spawn.ts, identical on 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.1), with DSH's own exported
 * `scrubbedParentEnv`. Collected output is read back through `collected.*.readFrom(0)`.
 */
export function dshLikeSubprocess(spawned: SubprocessSpawnSpec[] = []): SubprocessRuntime {
  return {
    spawn(spec: SubprocessSpawnSpec) {
      spawned.push(spec);
      const child = spawn(spec.argv[0]!, spec.argv.slice(1), { cwd: spec.cwd, env: { ...scrubbedParentEnv(), ...spec.env }, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
      child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
      const done = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((accept, reject) => {
        child.once("error", reject);
        child.once("close", (exitCode, signal) => { accept({ exitCode, signal }); });
      });
      const reader = (read: () => string) => ({ readFrom: () => ({ text: read(), nextOffset: read().length, lossy: false }) });
      return {
        stdin: undefined, stdout: undefined, stderr: undefined, control: undefined,
        collected: { stdout: reader(() => stdout), stderr: reader(() => stderr) },
        done,
        terminate: () => { child.kill(); },
        waitForExit: async () => { await done; return true; }
      };
    }
  } as unknown as SubprocessRuntime;
}

