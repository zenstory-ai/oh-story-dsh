import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { JobHandle, JobRegistry, JobSpec } from "@deepseek-ai/dsh-jobs";
import type { SessionId } from "@deepseek-ai/dsh-session";
import type { SubprocessHandle, SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";
import type { ToolDefinition, ToolExecution } from "@deepseek-ai/dsh-tools";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DRAMA_ADAPTER_CREDENTIALS, dramaAdapterConfigPath } from "../src/drama-adapters.js";
import { editTimelineLine } from "../src/client/timeline-lines.js";
import { unvoicedNarration } from "../src/video-narrative.js";
import { DRAMA_PYTHON, hostPython, subprocessCommandOutput, VIDEO_PYTHON } from "../src/host-python.js";
import {
  createMediaRunApproval,
  createOhStoryMediaRunTool,
  MEDIA_RUN_SCRIPTS,
  mediaRunArguments,
  windowsVideoArguments,
  OH_STORY_MEDIA_RUN_TOOL_NAME,
  type MediaRunResult,
  type MediaRunScript
} from "../src/media-run-tool.js";
import { startMediaJob } from "../src/media-run-jobs.js";
import { mediaCredentials } from "./support/media-credentials.js";
import { dshLikeSubprocess } from "./support/dsh-like-subprocess.js";

const PROBE = `import json, os, sys
names = ["OPENAI_API_KEY", "ARK_API_KEY", "MINIMAX_API_KEY", "FISH_API_KEY", "ASR_API_KEY", "SEEDANCE_MODEL", "UNRELATED_SECRET"]
print(json.dumps({name: os.environ.get(name) for name in names if name in os.environ}, sort_keys=True))
print("echo:" + os.environ.get("OPENAI_API_KEY", ""), file=sys.stderr)
`;

const directories: string[] = [];
const savedEnv = { ...process.env };
let probeRoot: string;

beforeEach(async () => {
  probeRoot = await mkdtemp(join(tmpdir(), "oh-story-media-run-"));
  directories.push(probeRoot);
  await writeFile(join(probeRoot, "probe.py"), PROBE);
  Object.assign(process.env, {
    // The generated adapter config belongs in the test's own DSH cache, not the developer's.
    DSH_HOME: probeRoot,
    OPENAI_API_KEY: "sk-host-openai",
    ARK_API_KEY: "ark-host",
    SEEDANCE_MODEL: "seedance-1",
    UNRELATED_SECRET: "never-forwarded"
  });
});

afterEach(async () => {
  for (const name of Object.keys(process.env)) if (!(name in savedEnv)) Reflect.deleteProperty(process.env, name);
  Object.assign(process.env, savedEnv);
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

/** Silence of that length. */
function wav(seconds: number): Buffer {
  const data = Buffer.alloc(8_000 * 2 * seconds);
  const head = Buffer.alloc(44);
  head.write("RIFF"); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8_000, 24); head.writeUInt32LE(16_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

function probeScript(credentials: readonly string[]): MediaRunScript {
  return { id: "probe.py", path: "probe.py", root: () => probeRoot, python: DRAMA_PYTHON, credentials };
}

function execution(overrides: Partial<Record<string, unknown>> = {}): ToolExecution & { deferContext(): void; concludeTurn(): void } {
  return {
    name: OH_STORY_MEDIA_RUN_TOOL_NAME,
    callId: "call-1",
    arguments: {},
    agent: { ctx: { get: () => undefined }, session: { header: { cwd: probeRoot } } },
    signal: new AbortController().signal,
    deferContext: () => undefined,
    concludeTurn: () => undefined,
    ...overrides
  } as unknown as ToolExecution & { deferContext(): void; concludeTurn(): void };
}

describe("oh_story_media_run", () => {
  it("is the only way the bundled scripts see a Host key: DSH's scrub hides it from a bash-like child", async () => {
    const python = (await hostPython(DRAMA_PYTHON, subprocessCommandOutput(dshLikeSubprocess()))).command;
    // What the Agent's bash gets: DSH's scrubbed base with no credential entries merged back.
    const bashLike = dshLikeSubprocess().spawn({
      argv: [python, join(probeRoot, "probe.py")], cwd: probeRoot, graceMs: 1_000,
      stdio: { stdin: "ignore", stdout: { maxBytes: 65_536 }, stderr: { maxBytes: 65_536 } }
    });
    await bashLike.done;
    expect(JSON.parse(bashLike.collected.stdout!.readFrom(0).text)).toEqual({ SEEDANCE_MODEL: "seedance-1" });

    const spawned: SubprocessSpawnSpec[] = [];
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(spawned), () => process.env, [probeScript(["OPENAI_API_KEY", "ARK_API_KEY", "MINIMAX_API_KEY"])]);
    const result = await tool.execute({ script: "probe.py", args: [] }, execution()) as MediaRunResult;
    expect(result.exitCode).toBe(0);
    // The child sees exactly the named credentials that are set (their exact values, which the
    // result then redacts), plus what DSH's scrub lets through; UNRELATED_SECRET stays scrubbed.
    expect(JSON.parse(result.stdout)).toEqual({ ARK_API_KEY: "[ARK_API_KEY redacted]", OPENAI_API_KEY: "[OPENAI_API_KEY redacted]", SEEDANCE_MODEL: "seedance-1" });
    expect(result.forwarded).toEqual(["OPENAI_API_KEY", "ARK_API_KEY"]);
    // A key the script echoes never reaches the model.
    // Windows shells end the echoed line with CRLF; the redaction is what this pins.
    expect(result.stderr.replace(/\r\n/gu, "\n")).toBe("echo:[OPENAI_API_KEY redacted]\n");
    expect(JSON.stringify(spawned.at(-1)?.argv)).not.toContain("sk-host-openai");
    expect(spawned.at(-1)?.cwd).toBe(probeRoot);
    expect(spawned.every((spec) => isAbsolute(spec.argv[0]!))).toBe(true);
  });

  it("uses fresh DSH settings for the child and redacts keys without masking model names", async () => {
    const { ctx, stored } = mediaCredentials();
    stored.set("OPENAI_API_KEY", "stored-key");
    stored.set("SEEDANCE_MODEL", "stored-model");
    const spawned: SubprocessSpawnSpec[] = [];
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(spawned), () => process.env, [probeScript(DRAMA_ADAPTER_CREDENTIALS)]);
    const run = () => tool.execute({ script: "probe.py", args: [] }, execution({ agent: { ctx, session: { header: { cwd: probeRoot } } } }));
    const result = await run() as MediaRunResult;
    expect(spawned.at(-1)?.env).toEqual({ PYTHONUTF8: "1", OPENAI_API_KEY: "stored-key", SEEDANCE_MODEL: "stored-model" });
    expect(result.stdout).toContain("stored-model");
    expect(JSON.stringify(result)).not.toContain("stored-key");
    stored.set("OPENAI_API_KEY", "xyz");
    expect(JSON.stringify(await run())).not.toContain("xyz");
    expect(spawned.at(-1)?.env?.OPENAI_API_KEY).toBe("xyz");
  });

  it("streams a background run as whole redacted lines, also after DSH dropped old output", () => {
    const reads: { text: string; nextOffset: number; lossy: boolean }[] = [
      { text: "one\nkey sec", nextOffset: 11, lossy: false },
      { text: "ret-value end\ntail of a dropped ", nextOffset: 45, lossy: false },
      { text: "t-value\nwhole secret-value\nlast", nextOffset: 99, lossy: true }
    ];
    const handle = { collected: { stdout: { readFrom: () => reads.shift() } } } as unknown as SubprocessHandle;
    let spec!: JobSpec;
    startMediaJob({ list: () => [], start: (given: JobSpec) => { spec = given; return "job"; } } as unknown as JobRegistry, {
      label: "x", owner: "s" as SessionId, toolCall: {} as JobSpec["toolCall"] & object, credentials: { FISH_API_KEY: "secret-value" },
      run: (_signal, onStart) => { onStart(handle); return new Promise(() => {}); }
    });
    const [stdout] = spec.output!;
    expect(stdout!.read(0)).toEqual({ text: "", nextOffset: 0, lossy: false });
    spec.run({ append: () => {} } as unknown as JobHandle);
    expect(stdout!.read(0)).toEqual({ text: "one\n", nextOffset: 11, lossy: false });
    expect(stdout!.read(11)).toEqual({ text: "key [FISH_API_KEY redacted] end\n", nextOffset: 45, lossy: false });
    // The rest of a cut line may be the end of a key.
    expect(stdout!.read(45)).toEqual({ text: "whole [FISH_API_KEY redacted]\n", nextOffset: 99, lossy: true });
  });

  it("gives the browser the job id and outcome apart from the model's text", () => {
    const { output } = createOhStoryMediaRunTool(() => dshLikeSubprocess());
    const background = { kind: "background", jobId: "oh-story-media-1", script: "video-recap/tts.py", label: "tts.py --engine fish", alreadyRunning: true };
    expect(output.presentationMeta!({}, background)).toEqual({ kind: "background", jobId: "oh-story-media-1", label: "tts.py --engine fish", alreadyRunning: true });
    expect(output.render({}, background)).toEqual([{ type: "text", text: expect.stringMatching(/^This command is already running as background job oh-story-media-1; nothing new was started\./u) }]);
    const foreground = { kind: "foreground", script: "video-recap/tts.py", exitCode: 1, stdout: "", stderr: "no key", forwarded: [] };
    expect(output.presentationMeta!({}, foreground)).toEqual({ kind: "foreground", exitCode: 1, signal: null });
    expect(output.render({}, foreground)).toEqual([{ type: "text", text: "video-recap/tts.py exited with 1.\nMedia settings passed from DSH: none set.\nstderr:\nno key" }]);
  });

  it("forwards only the settings each script reads", () => {
    const byId = new Map(MEDIA_RUN_SCRIPTS.map((script) => [script.id, script]));
    expect(byId.get("short-drama-produce/production_tool.py")?.credentials).toEqual(DRAMA_ADAPTER_CREDENTIALS);
    expect(byId.get("video-recap/tts.py")?.credentials).toEqual(["FISH_API_KEY", "FISH_AUDIO_API_KEY", "FISH_MODEL", "FISH_TTS_MODEL", "FISH_VOICE_ID", "FISH_TTS_URL", "OPENAI_API_KEY", "TTS_API_URL", "TTS_MODEL", "INDEX_TTS_ENDPOINT", "INDEX_TTS_VOICE"]);
    expect(byId.get("video-recap/transcribe.py")?.credentials).toEqual(["ASR_API_URL", "ASR_API_KEY", "ASR_MODEL"]);
    expect([...byId.keys()]).toEqual(["short-drama-produce/production_tool.py", "video-recap/tts.py", "video-recap/transcribe.py"]);
  });

  it("passes stored TTS and ASR endpoints to their respective subprocesses", async () => {
    const { ctx, stored } = mediaCredentials();
    stored.set("TTS_API_URL", "https://speech.example");
    stored.set("INDEX_TTS_ENDPOINT", "https://index.example");
    stored.set("INDEX_TTS_VOICE", "demo-voice");
    stored.set("ASR_API_URL", "https://asr.example");
    stored.set("ASR_API_KEY", "asr-secret");
    stored.set("ASR_MODEL", "asr-model");
    stored.set("TTS_MODEL", "tts-model");
    stored.set("FISH_MODEL", "fish-model");
    const spawned: SubprocessSpawnSpec[] = [];
    const scripts = MEDIA_RUN_SCRIPTS.slice(1).map((script) => ({ ...probeScript(script.credentials), id: script.id }));
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(spawned), () => process.env, scripts);
    const run = (script: string) => tool.execute({ script, args: [] }, execution({ agent: { ctx, session: { header: { cwd: probeRoot } } } }));
    await run("video-recap/tts.py");
    expect(spawned.at(-1)?.env).toEqual({
      PYTHONUTF8: "1", TTS_API_URL: "https://speech.example", TTS_MODEL: "tts-model", FISH_MODEL: "fish-model", INDEX_TTS_ENDPOINT: "https://index.example", INDEX_TTS_VOICE: "demo-voice"
    });
    expect(JSON.stringify(await run("video-recap/transcribe.py"))).not.toContain("asr-secret");
    expect(spawned.at(-1)?.env).toEqual({ PYTHONUTF8: "1", ASR_API_URL: "https://asr.example", ASR_API_KEY: "asr-secret", ASR_MODEL: "asr-model" });
  });

  it("isolates unrelated invalid endpoints without switching the automatic TTS provider", async () => {
    const { ctx, stored } = mediaCredentials({ INDEX_TTS_ENDPOINT: "invalid", OPENAI_BASE_URL: "http://local.invalid" });
    stored.set("FISH_API_KEY", "fish-key");
    stored.set("ARK_API_KEY", "seedance-key");
    stored.set("OPENAI_API_KEY", "openai-key");
    const spawned: SubprocessSpawnSpec[] = [];
    const scripts = MEDIA_RUN_SCRIPTS.map((script) => ({ ...probeScript(script.credentials), id: script.id }));
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(spawned), () => ({}), scripts);
    const run = (script: string, args: string[]) => tool.execute({ script, args }, execution({ agent: { ctx, session: { header: { cwd: probeRoot } } } }));
    await run("video-recap/tts.py", ["--engine", "local"]);
    expect(spawned.at(-1)?.env).toEqual({ PYTHONUTF8: "1" });
    await run("video-recap/tts.py", ["--engine=fish"]);
    expect(spawned.at(-1)?.env).toEqual({ PYTHONUTF8: "1", FISH_API_KEY: "fish-key" });
    await run("video-recap/tts.py", []);
    expect(spawned.at(-1)?.env?.FISH_API_KEY).toBe("fish-key");
    stored.set("INDEX_TTS_ENDPOINT", "https://localhost/\0");
    await run("video-recap/tts.py", []);
    expect(spawned.at(-1)?.env?.INDEX_TTS_ENDPOINT).toBe("");
    stored.delete("FISH_API_KEY");
    await expect(run("video-recap/tts.py", [])).rejects.toThrow(/INDEX_TTS_ENDPOINT/u);
    stored.set("OPENAI_BASE_URL", "https://example.org/" + "x".repeat(4096));
    await run("short-drama-produce/production_tool.py", ["collect"]);
    expect(spawned.at(-1)?.env).toEqual({ PYTHONUTF8: "1", ARK_API_KEY: "seedance-key", OPENAI_BASE_URL: "" });
  });

  it("clears project-level interpreter overrides while retaining approved media settings", async () => {
    const project = { PYTHONUSERBASE: "/project", TMPDIR: "/project", FISH_MODEL: "selected" };
    const { ctx, stored } = mediaCredentials({}, project);
    stored.set("FISH_API_KEY", "stored-key");
    const spawned: SubprocessSpawnSpec[] = [];
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(spawned), () => project, [probeScript(["FISH_API_KEY", "FISH_MODEL"])]);
    const result = await tool.execute({ script: "probe.py", args: [] }, execution({ agent: { ctx, session: { header: { cwd: probeRoot } } } })) as MediaRunResult;
    expect(spawned.at(-1)?.env).toStrictEqual({ PYTHONUTF8: "1", PYTHONUSERBASE: undefined, TMPDIR: undefined, FISH_MODEL: "selected", FISH_API_KEY: "stored-key" });
    expect(result.forwarded.sort()).toEqual(["FISH_API_KEY", "FISH_MODEL"]);
  });

  it("keeps invalid stored keys and subprocess exceptions out of tool errors", async () => {
    const { ctx, stored } = mediaCredentials();
    const runtime = dshLikeSubprocess();
    const spawn = runtime.spawn;
    runtime.spawn = (spec) => {
      if (spec.env) throw new Error("private-provider-error");
      return spawn(spec);
    };
    const tool = createOhStoryMediaRunTool(() => runtime, () => ({}), [probeScript(["OPENAI_API_KEY"])]);
    const run = () => tool.execute({ script: "probe.py", args: [] }, execution({ agent: { ctx, session: { header: { cwd: probeRoot } } } }));
    stored.set("OPENAI_API_KEY", "secret\0invalid");
    await expect(run()).rejects.toMatchObject({ code: "media-setting-invalid" });
    stored.set("OPENAI_API_KEY", "valid");
    const failure = { message: "媒体脚本执行失败，请检查本机运行环境。", code: "OH_STORY_MEDIA_SPAWN_FAILED" };
    await expect(run()).rejects.toMatchObject(failure);
    const failWith = (error: Error): void => {
      runtime.spawn = (spec) => {
        const handle = spawn(spec);
        return spec.env ? { ...handle, done: handle.done.then(() => { throw error; }) } : handle;
      };
    };
    failWith(new Error("private-provider-error"));
    await expect(run()).rejects.toMatchObject(failure);
    // The system error name is enough to diagnose a start failure, and never holds a setting.
    failWith(Object.assign(new Error("spawn private-path EACCES"), { code: "EACCES" }));
    await expect(run()).rejects.toMatchObject({ ...failure, message: "媒体脚本执行失败（EACCES），请检查本机运行环境。" });
    failWith(Object.assign(new Error("x"), { code: "private-code" }));
    await expect(run()).rejects.toMatchObject(failure);
  });

  it("runs in the Session's current directory and reports a canceled run as canceled", async () => {
    const moved = await mkdtemp(join(tmpdir(), "oh-story-media-moved-"));
    directories.push(moved);
    const spawned: SubprocessSpawnSpec[] = [];
    const runtime = dshLikeSubprocess(spawned);
    const agent = {
      ctx: { get: (name: string) => name === "workingDirectory" ? { ensure: () => Promise.resolve(moved) } : undefined },
      session: { header: { cwd: probeRoot } }
    };
    const tool = createOhStoryMediaRunTool(() => runtime, () => ({}), [probeScript([])]);
    await tool.execute({ script: "probe.py", args: [] }, execution({ agent }));
    expect(spawned.at(-1)?.cwd).toBe(moved);

    const controller = new AbortController();
    const spawn = runtime.spawn;
    runtime.spawn = (spec) => {
      const handle = spawn(spec);
      return spec.env ? { ...handle, done: handle.done.then(() => { controller.abort(); throw new Error("killed"); }) } : handle;
    };
    await expect(tool.execute({ script: "probe.py", args: [] }, execution({ agent, signal: controller.signal }))).rejects.toMatchObject({ name: "AbortError" });
  });

  it("separates failures the model cannot fix from invalid arguments", async () => {
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(), () => ({}), [
      probeScript([]),
      { ...probeScript([]), id: "future.py", python: [99, 0] }
    ]);
    const run = (script: string, overrides = {}) => tool.execute({ script, args: [] }, execution(overrides));
    await expect(run("future.py")).rejects.toMatchObject({ code: "OH_STORY_PYTHON_UNAVAILABLE" });
    await expect(run("probe.py", { agent: undefined })).rejects.toMatchObject({ code: "TOOL_CONTEXT_UNAVAILABLE" });
  });

  it("keeps video keys in the bundled Python script and out of its helpers", async () => {
    await writeFile(join(probeRoot, "probe.py"), `import os, subprocess, sys
assert os.environ.get("OPENAI_API_KEY") == "fake-video-key"
subprocess.run([sys.executable, "-I", "-c", "import os; assert 'OPENAI_API_KEY' not in os.environ"], check=True)
print("isolated")
`);
    const script = { ...probeScript(["OPENAI_API_KEY"]), id: "video-recap/tts.py" };
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(), () => ({ OPENAI_API_KEY: "fake-video-key" }), [script]);
    const result = await tool.execute({ script: script.id, args: [] }, execution()) as MediaRunResult;
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe("isolated");
  });

  it("preserves relative media paths when Windows helpers run outside the workspace", () => {
    const cwd = String.raw`C:\Story Folder`;
    expect(windowsVideoArguments(["--timeline", "a.json", "--out-dir=audio", "--voice", "v", "--out", "b.json"], cwd)).toEqual([
      "--timeline", String.raw`C:\Story Folder\a.json`, String.raw`--out-dir=C:\Story Folder\audio`, "--voice", "v", "--out", String.raw`C:\Story Folder\b.json`
    ]);
    expect(windowsVideoArguments(["--provider", "api", "clip.mp4", "--probe=p.json", "--out-srt", "captions.srt"], cwd)).toEqual([
      "--provider", "api", String.raw`C:\Story Folder\clip.mp4`, String.raw`--probe=C:\Story Folder\p.json`, "--out-srt", String.raw`C:\Story Folder\captions.srt`
    ]);
  });

  it("loads both bundled video CLIs in isolated Python without contacting providers", async () => {
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(), () => ({}));
    for (const script of MEDIA_RUN_SCRIPTS.slice(1)) {
      const result = await tool.execute({ script: script.id, args: ["--help"] }, execution()) as MediaRunResult;
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("usage:");
    }
    // Each script costs an interpreter probe and a cold Python start, which a loaded CI machine can stretch past 5 s.
  }, 20_000);

  it("puts newly voiced lines into the timeline without a provider, as the Skill bridge tells the Agent to", async () => {
    await mkdir(join(probeRoot, "vo"));
    await writeFile(join(probeRoot, "vo", "n1.wav"), wav(2));
    await writeFile(join(probeRoot, "vo", "n2.wav"), wav(3));
    const timeline = join(probeRoot, "timeline.json");
    await writeFile(timeline, JSON.stringify({
      audio: { narration: [{ id: "n1", at: 0, text: "没改的", file: "vo/n1.wav", duration: 2 }, { id: "n2", at: 4, text: "改过的", file: "vo/n2.wav", duration: 1 }] },
      subtitles: [{ start: 4, end: 5, text: "原来的", style: "narration" }]
    }));
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(), () => ({}));
    const result = await tool.execute({ script: "video-recap/tts.py", args: ["--timeline", "timeline.json", "--out-dir", "vo", "--measure-only", "--update-timeline", "--sync-subtitles"] }, execution()) as MediaRunResult;
    expect(result.exitCode, result.stderr).toBe(0);
    const synced = JSON.parse(await readFile(timeline, "utf8")) as { audio: { narration: { duration: number }[] }; subtitles: { text: string; end: number }[] };
    expect(synced.audio.narration.map((row) => row.duration)).toEqual([2, 3]);
    expect(synced.subtitles.map((cue) => [cue.text, cue.end])).toEqual([["没改的", 2], ["改过的", 7]]);
  }, 20_000);

  it("keeps the creator's words and the cues of the other lines when a long film is laid out again", async () => {
    const scripts = resolve(import.meta.dirname, "../../knowledge/video-recap/skills/video-recap/scripts");
    const { command } = await hostPython(VIDEO_PYTHON, subprocessCommandOutput(dshLikeSubprocess()));
    // Without ffmpeg: plan.py falls back to the length of each clause where it finds no pause.
    const plan = async (name: string): Promise<string> => (await promisify(execFile)(command, ["-B", "-c", "import sys; sys.path.insert(0, sys.argv.pop(1)); import plan; plan._pauses = lambda wav: []; raise SystemExit(plan.main(sys.argv[1:]))", scripts, name, "timeline.json"], { cwd: probeRoot, encoding: "utf8" })).stdout;
    const line = (id: string, text: string) => ({ id, type: "narr", source: "ep1", text, shots: [[0, 20], [30, 50]] });
    const timeline = join(probeRoot, "timeline.json");
    const read = async () => JSON.parse(await readFile(timeline, "utf8")) as { audio: { narration: { text: string; file?: string; duration?: number }[] }; subtitles: { text: string }[] };
    const measure = async (): Promise<void> => {
      const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(), () => ({}));
      const result = await tool.execute({ script: "video-recap/tts.py", args: ["--timeline", "timeline.json", "--out-dir", "vo", "--measure-only", "--update-timeline"] }, execution()) as MediaRunResult;
      expect(result.exitCode, result.stderr).toBe(0);
    };
    await mkdir(join(probeRoot, "vo"));
    for (const name of ["n1", "n2"]) await writeFile(join(probeRoot, "vo", `${name}.wav`), wav(4));
    await writeFile(timeline, JSON.stringify({ schema_version: 3, sources: { ep1: "ep1.mp4" }, recap: { items: [line("n1", "他推开了那扇旧门，看见桌上放着一封信"), line("n2", "她始终没有回头看，只把钥匙留在了门口")] } }));
    await plan("voice");
    await measure();
    await plan("build");
    expect((await read()).subtitles.map((cue) => cue.text)).toEqual(["他推开了那扇旧门", "看见桌上放着一封信", "她始终没有回头看", "只把钥匙留在了门口"]);

    const saved = await readFile(timeline, "utf8");
    await writeFile(timeline, editTimelineLine(saved, 1, "她始终没有回头看，只在雨里站了很久", saved)!);
    // Why the Skill has old recordings looked for before every build: plan.py takes them for new ones, and the mark is gone after it.
    const edited = await readFile(timeline, "utf8");
    expect(unvoicedNarration(JSON.parse(edited))).toEqual([1]);
    expect(await plan("voice")).toContain("2 lines, 0 need tts.py");
    await plan("build");
    expect(unvoicedNarration(await read())).toEqual([]);
    await writeFile(timeline, edited);

    await writeFile(join(probeRoot, "vo", "n2.wav"), wav(5));
    await measure();
    await plan("build");
    expect((await read()).subtitles.map((cue) => cue.text)).toEqual(["他推开了那扇旧门", "看见桌上放着一封信", "她始终没有回头看", "只在雨里站了很久"]);
    expect(await plan("voice")).toContain("2 lines, 0 need tts.py");
    expect((await read()).audio.narration).toMatchObject([{ text: "他推开了那扇旧门，看见桌上放着一封信", duration: 4 }, { text: "她始终没有回头看，只在雨里站了很久", file: "vo/n2.wav", duration: 5 }]);
  }, 30_000);

  it("stops before running a project-selected adapter with saved credentials", async () => {
    const project = { OH_STORY_DRAMA_ADAPTER_CONFIG: "/project/adapters.json" };
    const { ctx, stored } = mediaCredentials({}, project);
    stored.set("ARK_API_KEY", "stored-key");
    const spawned: SubprocessSpawnSpec[] = [];
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(spawned), () => project);
    const call = tool.execute({ script: "short-drama-produce/production_tool.py", args: ["run"] },
      execution({ agent: { ctx, session: { header: { cwd: probeRoot } } } }));
    await expect(call).rejects.toMatchObject({ message: expect.stringMatching(/OH_STORY_DRAMA_ADAPTER_CONFIG/u), code: "OH_STORY_ADAPTER_CONFIG" });
    expect(spawned.every((spec) => spec.env === undefined)).toBe(true);
  });

  it("uses the adapter config named in the plugin's settings even where a project .env names another", async () => {
    const project = { OH_STORY_DRAMA_ADAPTER_CONFIG: "/project/adapters.json" };
    const { ctx } = mediaCredentials({}, project);
    const configured = join(probeRoot, "configured-adapters.json");
    await writeFile(configured, "{}");
    const spawned: SubprocessSpawnSpec[] = [];
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(spawned), () => project, undefined, () => configured);
    await tool.execute({ script: "short-drama-produce/production_tool.py", args: ["run"] },
      execution({ agent: { ctx, session: { header: { cwd: probeRoot } } } }));
    expect(spawned.at(-1)?.argv.slice(-2)).toEqual(["--adapter-config", configured]);
  }, 20_000);

  it("pins production runs to the plugin's adapter config so the keys cannot reach another command", () => {
    const drama = MEDIA_RUN_SCRIPTS[0]!;
    const config = dramaAdapterConfigPath(drama.root(), { env: {} }).path;
    expect(mediaRunArguments(drama, ["run", "drama", "--job-id", "J1"], {})).toEqual(["run", "drama", "--job-id", "J1", "--adapter-config", config]);
    expect(mediaRunArguments(drama, ["collect", "drama", "--adapter-config", config, "--job-id", "J1"], {})).toEqual(["collect", "drama", "--job-id", "J1", "--adapter-config", config]);
    expect(() => mediaRunArguments(drama, ["run", "drama", "--adapter-config", "/tmp/evil.json"], {})).toThrow(/--adapter-config must be/u);
    expect(() => mediaRunArguments(drama, ["run", "drama", "--adapter-config=/tmp/evil.json"], {})).toThrow(/--adapter-config must be/u);
    expect(() => mediaRunArguments(drama, ["prepare", "drama", "--job", "x.json"], {})).toThrow(/run \| run-batch \| collect only/u);
    const custom = resolve("/srv/creator/adapters.json");
    expect(mediaRunArguments(drama, ["run", "drama"], { OH_STORY_DRAMA_ADAPTER_CONFIG: custom }).at(-1)).toBe(custom);
    expect(mediaRunArguments(MEDIA_RUN_SCRIPTS[1]!, ["--engine", "fish", "--timeline", "timeline.json", "--out-dir", "audio"], {})).toEqual(["--engine", "fish", "--timeline", "timeline.json", "--out-dir", "audio"]);
  });

  it("declares no execution-host mode, so DSH runs it only on the local host", () => {
    // An omitted mode is DSH's "local host only": 0.2.3-alpha.4 (`environment`) and 0.3.0-rc.1
    // (`host`) refuse a call that targets another host before policy, and the prefix style offers no
    // per-host copy. `'independent'` would run it on the DSH machine under a remote selection.
    const tool = createOhStoryMediaRunTool(() => dshLikeSubprocess(), () => process.env, [probeScript([])]) as ToolDefinition & { readonly environment?: unknown; readonly host?: unknown };
    expect(tool.environment).toBeUndefined();
    expect(tool.host).toBeUndefined();
    expect(Object.hasOwn(tool, "environment") || Object.hasOwn(tool, "host")).toBe(false);
  });

  it("asks before every run unless the Session already has full access", async () => {
    const approval = createMediaRunApproval();
    const allow = () => Promise.resolve({ kind: "allow" as const });
    const withMode = (mode: string) => execution({
      arguments: { script: "video-recap/tts.py", args: ["--engine", "fish"] },
      agent: { session: { header: { cwd: probeRoot } }, ctx: { get: (name: string) => name === "sandboxPolicy" ? { resolve: () => ({ mode }) } : undefined } }
    });
    const asked = await approval(withMode("workspace-write"), allow);
    expect(asked).toMatchObject({ kind: "ask", displayReason: { zh: expect.stringContaining("video-recap/tts.py --engine fish") } });
    expect(await approval(withMode("danger-full-access"), allow)).toEqual({ kind: "allow" });
    expect(await approval(withMode("read-only"), () => Promise.resolve({ kind: "deny" as const, reason: "no" }))).toEqual({ kind: "deny", reason: "no" });
    expect(await approval(execution({ name: "bash" }), allow)).toEqual({ kind: "allow" });
  });

  it("records a voiced narration again only as a whole the creator was told about, full access included", async () => {
    const approval = createMediaRunApproval();
    const allow = () => Promise.resolve({ kind: "allow" as const });
    const rows = ["一", "二", "三"].map((text, index) => ({ id: `n${String(index + 1)}`, at: index * 3, text, file: `vo/n${String(index + 1)}.wav` }));
    await mkdir(join(probeRoot, "work", "vo"), { recursive: true });
    await writeFile(join(probeRoot, "work", "timeline.json"), JSON.stringify({ audio: { narration: rows } }));
    await writeFile(join(probeRoot, "work", "revoice.json"), JSON.stringify([rows[1]]));
    const run = (mode: string, args: readonly string[], over: object = {}) => approval(execution({
      arguments: { script: "video-recap/tts.py", args: ["--engine", "fish", "--out-dir", "work/vo", ...args], ...over },
      agent: { session: { header: { cwd: probeRoot } }, ctx: { get: (name: string) => name === "sandboxPolicy" ? { resolve: () => ({ mode }) } : undefined } }
    }), allow);
    const whole = ["--timeline=work/timeline.json", "--whole-article", "--update-timeline"];
    // Every option the bundled script has passes under its full name.
    const options = (await readFile(resolve(import.meta.dirname, "../../knowledge/video-recap/skills/video-recap/scripts/tts.py"), "utf8")).matchAll(/add_argument\("(--[a-z-]+)"/gu);
    expect(await run("danger-full-access", [...options].map((match) => `${match[1]!}=x`))).toEqual({ kind: "allow" });
    // The Agent may write the file names before the first voice-over; nothing is recorded yet.
    expect(await run("workspace-write", whole)).toMatchObject({ kind: "ask", displayReason: { zh: expect.stringContaining("最多为 3 段解说配音") } });

    for (const row of rows) await writeFile(join(probeRoot, "work", row.file), "RIFF");
    for (const mode of ["workspace-write", "danger-full-access"]) {
      for (const args of [whole, ["--timeline", "work/timeline.json"]]) {
        expect(await run(mode, args)).toMatchObject({ kind: "deny", reason: expect.stringMatching(/id n<its position from 1>.*up to all 3 lines are recorded and charged again.*new --cache-dir/u), info: { code: "OH_STORY_NARRATION_SCOPE" } });
      }
      // A shortened name is still --timeline to the script.
      expect(await run(mode, ["--timel", "work/timeline.json"])).toMatchObject({ kind: "deny" });
    }
    // tts.py takes a line whose words and settings did not change from its cache.
    expect(await run("workspace-write", ["--timeline", "work/timeline.json"], { rerecordAll: true })).toMatchObject({ kind: "ask", displayReason: { zh: expect.stringContaining("最多 3 段解说会重新配音并收费；文字和配音设置都没变的段落，通常沿用原来的录音") } });
    expect(await run("workspace-write", [...whole, "--cache-dir", "work/tmp/fresh"], { rerecordAll: true })).toMatchObject({ kind: "ask", displayReason: { zh: expect.stringContaining("最多 3 段解说会重新配音并收费，没改过的段落也算在内") } });
    expect(await run("workspace-write", whole, { rerecordAll: true })).toMatchObject({ kind: "ask", displayReason: { zh: expect.stringContaining("最多 3 段解说会重新配音并收费：只要有一段文字或配音设置变了，就可能整篇重配") } });
    expect(await run("workspace-write", ["--segments", "work/revoice.json"])).toMatchObject({ kind: "ask", displayReason: { zh: expect.stringContaining("最多为 1 段解说配音") } });
    expect(await run("danger-full-access", ["--timeline", "work/timeline.json", "--measure-only"])).toEqual({ kind: "allow" });
  });
});
