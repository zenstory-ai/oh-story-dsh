import type { SubprocessRuntime, SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";
import { describe, expect, it } from "vitest";
import { DRAMA_PYTHON, hostCommandLookup, hostCommandProbe, mediaPython, mediaPythonPaths, subprocessCommandOutput } from "../src/host-python.js";
import { dshLikeSubprocess } from "./support/dsh-like-subprocess.js";

describe("Host probes", () => {
  it("never searches the Session directory for media interpreters", () => {
    const path = String.raw`.;C:relative;\relative;"C:\Program Files\Python";;D:\Python;D:\Python`;
    expect(mediaPythonPaths("python", path, "win32")).toEqual([
      String.raw`C:\Program Files\Python\python.exe`, String.raw`D:\Python\python.exe`
    ]);
    expect(mediaPythonPaths("python3", ".:/usr/bin:local/bin::/opt/bin", "linux")).toEqual(["/usr/bin/python3", "/opt/bin/python3"]);
  });

  it("run through DSH's subprocess service when the Host composes one, in the scrubbed environment DSH's children get", async () => {
    const spawned: SubprocessSpawnSpec[] = [];
    const probe = hostCommandProbe(dshLikeSubprocess(spawned));
    const previous = process.env.OH_STORY_PROBE_TOKEN;
    process.env.OH_STORY_PROBE_TOKEN = "host-only";
    try {
      const output = await probe(process.execPath, ["-e", "console.log(process.env.OH_STORY_PROBE_TOKEN ?? 'scrubbed')"]);
      expect(output).toBe("scrubbed");
    } finally {
      if (previous === undefined) Reflect.deleteProperty(process.env, "OH_STORY_PROBE_TOKEN");
      else process.env.OH_STORY_PROBE_TOKEN = previous;
    }
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.argv[0]).toBe(process.execPath);
    expect(spawned[0]?.env).toBeUndefined();
    expect(spawned[0]?.stdio.stdin).toBe("ignore");
  });

  it("reports a failing or missing command as unavailable instead of throwing", async () => {
    const probe = subprocessCommandOutput(dshLikeSubprocess());
    expect(await probe(process.execPath, ["-e", "process.exit(3)"])).toBeUndefined();
    expect(await probe("oh-story-no-such-command", [])).toBeUndefined();
  });

  it("find nothing on a Host without the subprocess service", async () => {
    expect(await hostCommandProbe(undefined)(process.execPath, ["--version"])).toBeUndefined();
    expect(await hostCommandLookup(undefined)("node")).toBe(false);
  });

  it("look a program up through DSH without starting it", async () => {
    const lookups: string[] = [];
    const subprocess = {
      resolveExecutable: (name: string) => {
        lookups.push(name);
        return name === "whisper" ? Promise.resolve("/usr/local/bin/whisper") : Promise.reject(new Error("not found"));
      }
    } as unknown as SubprocessRuntime;
    const has = hostCommandLookup(subprocess);
    expect([await has("whisper"), await has("espeak")]).toEqual([true, false]);
    expect(lookups).toEqual(["whisper", "espeak"]);
  });

  it("never start Apple's python3 stub while the developer tools it asks for are missing", async () => {
    const host = { platform: "darwin" as const, searchPath: "/usr/bin:/opt/homebrew/bin", isFile: () => Promise.resolve(true) };
    const run = async (tools: string | undefined, installed: readonly string[]) => {
      const calls: string[] = [];
      const python = await mediaPython(DRAMA_PYTHON, (command, args) => {
        calls.push([command, ...args].join(" "));
        return Promise.resolve(command === "/usr/bin/xcode-select" ? tools : installed.includes(command) ? "Python 3.9.6" : undefined);
      }, host);
      return { calls, command: python.command };
    };
    const missing = await run(undefined, ["/usr/bin/python3", "/opt/homebrew/bin/python3"]);
    expect(missing).toEqual({ calls: ["/usr/bin/xcode-select -p", "/opt/homebrew/bin/python3 --version"], command: "/opt/homebrew/bin/python3" });
    expect((await run("/Library/Developer/CommandLineTools", ["/usr/bin/python3"])).command).toBe("/usr/bin/python3");
  });
});
