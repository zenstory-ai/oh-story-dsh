import type { SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";
import { describe, expect, it } from "vitest";
import { commandOutput, DRAMA_PYTHON, hostCommandProbe, hostPython, mediaPythonPaths, subprocessCommandOutput } from "../src/host-python.js";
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

  it("falls back to execFile only on a Host without the subprocess service", async () => {
    expect(hostCommandProbe(undefined)).toBe(commandOutput);
    const spawned: SubprocessSpawnSpec[] = [];
    const python = await hostPython(DRAMA_PYTHON, hostCommandProbe(dshLikeSubprocess(spawned)));
    // Whatever Python this machine has, the choice was made through the subprocess service.
    expect(spawned.length).toBeGreaterThan(0);
    expect(spawned.every((spec) => spec.argv.at(-1) === "--version")).toBe(true);
    expect(typeof python.command).toBe("string");
  });
});
