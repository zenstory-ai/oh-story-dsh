/**
 * `oh_story_media_run`: run one bundled upstream provider script with the Host's provider
 * credentials in its environment.
 *
 * DSH scrubs every `*KEY*`/`*SECRET*`/`*TOKEN*`/`*PASSWORD*` variable from the children it starts,
 * the Agent's bash included (`credential-env.ts`), so `production_tool.py run`, `tts.py --engine
 * fish` or `transcribe.py --provider api` started from bash never see the key the creator exported.
 * DSH's subprocess seam keeps an explicitly supplied `env` entry after its scrub
 * (`SubprocessSpawnSpec.env`, identical on 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.1), so this tool
 * spawns through `ctx.subprocess` and supplies exactly the named credentials the bundled scripts
 * read. The values never enter tool arguments, results (any echo is redacted), project files or
 * the adapter config; only the child process sees them.
 *
 * The tool runs only allowlisted bundled scripts, and production runs use the plugin's adapter
 * config, so the credentials cannot be steered to an arbitrary command. It runs on the DSH machine
 * outside the shell sandbox, so every call is an approval request unless the Session already runs
 * with full access, the same line DSH's bash draws for an unsandboxed command.
 *
 * The definition deliberately declares no execution-host mode (`environment` on 0.2.3-alpha.4,
 * `host` on 0.3.0-rc.1): an omitted mode means "local host only", and DSH's tool pipeline refuses a
 * call that targets another host with `ENVIRONMENT_UNSUPPORTED` / `HOST_UNSUPPORTED` before policy
 * (`resolveCallEnvironment` / `resolveCallHost` in `core/tools/src/pipeline.ts`), while the prefix
 * style never offers a per-host copy of it. The keys exist only on the local DSH process and the
 * project files may live on the remote host, so the tool must never run under a remote selection.
 * 0.2.2-rc.5 has no execution hosts, so every call there is local.
 */
import { access, readFile } from "node:fs/promises";
import { basename, dirname, join, resolve, win32 } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-sandbox-policy";
import type { SubprocessHandle, SubprocessRuntime } from "@deepseek-ai/dsh-subprocess";
import { defineTool, ToolArgsError, ToolContextUnavailableError, type PreToolDecision, type ToolDefinition, type ToolErrorInfo, type ToolExecution } from "@deepseek-ai/dsh-tools";
import { OH_STORY_MEDIA_RUN_TOOL_NAME, redactCredentials } from "./credential-env.js";
import { DRAMA_ADAPTER_CREDENTIALS, dramaAdapterConfigPath, ensureDramaAdapterConfig } from "./drama-adapters.js";
import { DRAMA_PYTHON, mediaPython, subprocessCommandOutput, VIDEO_PYTHON, type PythonFloor } from "./host-python.js";
import { backgroundJobs, startMediaJob } from "./media-run-jobs.js";
import { ASR_SETTINGS, mediaChildEnv, projectAdapterConfig, resolveMediaSettings, TTS_SETTINGS } from "./media-credentials.js";
import { defaultDramaSkillRoot, defaultVideoRecapSkillRoot } from "./skill-provider.js";
import { OhStoryToolError } from "./tool-error.js";
import { ensureSessionWorkingDirectory, sessionWorkingDirectory } from "./working-directory.js";

export { OH_STORY_MEDIA_RUN_TOOL_NAME };

const DRAMA_RUN_COMMANDS = ["run", "run-batch", "collect"] as const;
const OUTPUT_BYTES = 64 * 1_024;
const GRACE_MS = 5_000;

export interface MediaRunScript {
  readonly id: string;
  /** Path below the Skill-set root. */
  readonly path: string;
  readonly root: () => string;
  readonly python: PythonFloor;
  readonly credentials: readonly string[];
}

export const MEDIA_RUN_SCRIPTS: readonly MediaRunScript[] = [
  {
    id: "short-drama-produce/production_tool.py",
    path: "short-drama-produce/scripts/production_tool.py",
    root: defaultDramaSkillRoot,
    python: DRAMA_PYTHON,
    credentials: DRAMA_ADAPTER_CREDENTIALS
  },
  {
    id: "video-recap/tts.py",
    path: "video-recap/scripts/tts.py",
    root: defaultVideoRecapSkillRoot,
    python: VIDEO_PYTHON,
    credentials: TTS_SETTINGS
  },
  {
    id: "video-recap/transcribe.py",
    path: "video-recap/scripts/transcribe.py",
    root: defaultVideoRecapSkillRoot,
    python: VIDEO_PYTHON,
    credentials: ASR_SETTINGS
  }
];

/**
 * The argument list the script actually receives. Drama runs are limited to the adapter-calling
 * subcommands and always use the plugin's adapter config (the creator's own config when the
 * `dramaAdapterConfig` setting, passed as `configured`, or `OH_STORY_DRAMA_ADAPTER_CONFIG` names
 * one): a model-chosen config is an argv that would run with
 * the credentials, so any other path is refused.
 */
export function mediaRunArguments(script: MediaRunScript, args: readonly string[], env: NodeJS.ProcessEnv = process.env, configured?: string): string[] {
  if (args.some((value) => value.includes("\0"))) throw new ToolArgsError(["Arguments may not contain NUL characters."]);
  if (script.id !== "short-drama-produce/production_tool.py") return [...args];
  const command = args[0];
  if (command === undefined || !(DRAMA_RUN_COMMANDS as readonly string[]).includes(command)) {
    throw new ToolArgsError([`${OH_STORY_MEDIA_RUN_TOOL_NAME} runs production_tool.py ${DRAMA_RUN_COMMANDS.join(" | ")} only; run prepare, confirm, status and audit in the shell.`]);
  }
  const config = dramaAdapterConfigPath(script.root(), { env, configured }).path;
  const out: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index]!;
    if (value === "--adapter-config") {
      const given = args[index + 1];
      if (given !== config) throw new ToolArgsError([`--adapter-config must be ${config}.`]);
      index += 1;
      continue;
    }
    if (value.startsWith("--adapter-config=")) {
      if (value.slice("--adapter-config=".length) !== config) throw new ToolArgsError([`--adapter-config must be ${config}.`]);
      continue;
    }
    out.push(value);
  }
  return [...out, "--adapter-config", config];
}

function scriptById(scripts: readonly MediaRunScript[], id: string): MediaRunScript {
  const script = scripts.find((candidate) => candidate.id === id);
  if (script === undefined) throw new ToolArgsError([`Unknown script ${id}.`]);
  return script;
}

// The bundled video scripts use os.environ, while their subprocess.run helpers inherit the
// native environment. os.unsetenv intentionally leaves Python's existing mapping unchanged.
// Isolated mode keeps the workspace off sys.path. Only the bundled script directory is added.
const VIDEO_ENTRY = `import os, runpy, sys
for name in tuple(os.environ):
    if name.endswith("_API_KEY"):
        os.unsetenv(name)
sys.argv.pop(0)
sys.path.insert(0, os.path.dirname(sys.argv[0]))
runpy.run_path(sys.argv[0], run_name="__main__")`;

const VIDEO_PATH_OPTIONS = new Set(["--timeline", "--segments", "--out-dir", "--cache-dir", "--out", "--srt", "--probe", "--digest", "--out-srt"]);
const VIDEO_SWITCHES = new Set(["-h", "--help", "--", "--whole-article", "--measure-only", "--update-timeline", "--sync-subtitles"]);
const VIDEO_VALUE_OPTIONS = new Set(["--engine", "--voice", "--speed", "--temperature", "--top-p", "--provider", "--lang", "--pause-gap", "--block-minutes"]);

/** Windows searches cwd before PATH for helpers such as ffmpeg. Run in the installed Skill
 * directory and anchor all file arguments to the Session, including transcribe's positional input. */
export function windowsVideoArguments(args: readonly string[], cwd: string): string[] {
  let next: "path" | "value" | undefined;
  let positional = false;
  return args.map((arg) => {
    if (next !== undefined) {
      const path = next === "path";
      next = undefined;
      if (path && (!arg || arg.startsWith("-"))) throw new ToolArgsError(["视频文件参数缺少路径。"]);
      return path ? win32.resolve(cwd, arg) : arg;
    }
    if (positional || !arg.startsWith("-")) return win32.resolve(cwd, arg);
    if (arg === "--") positional = true;
    const separator = arg.indexOf("=");
    const flag = separator < 0 ? arg : arg.slice(0, separator);
    if (VIDEO_PATH_OPTIONS.has(flag)) {
      if (separator >= 0) return flag + "=" + win32.resolve(cwd, arg.slice(separator + 1));
      next = "path";
    } else if (VIDEO_VALUE_OPTIONS.has(flag)) {
      if (separator < 0) next = "value";
    } else if (!VIDEO_SWITCHES.has(arg)) {
      throw new ToolArgsError(["请使用视频脚本支持的完整参数名。"]);
    }
    return arg;
  });
}

/** The value a script would take for `flag`: the last one given, as argparse does. */
function optionValue(args: readonly string[], flag: string): string | undefined {
  const index = args.findLastIndex((arg) => arg === flag || arg.startsWith(flag + "="));
  return index < 0 ? undefined : args[index] === flag ? args[index + 1] : args[index]?.slice(flag.length + 1);
}

/** What a `tts.py` run gives the provider: how many lines, and how many of them its timeline has a recording of. */
interface NarrationRun {
  readonly lines: number;
  readonly recorded: number;
}

async function narrationRun(args: readonly string[], cwd: string): Promise<NarrationRun | undefined> {
  if (args.includes("--measure-only")) return undefined;
  const timeline = optionValue(args, "--timeline");
  const path = timeline ?? optionValue(args, "--segments");
  if (path === undefined) return undefined;
  const file = resolve(cwd, path);
  let rows: unknown;
  try {
    const document = JSON.parse(await readFile(file, "utf8")) as { readonly audio?: { readonly narration?: unknown }; readonly segments?: unknown } | null;
    rows = timeline !== undefined ? document?.audio?.narration : Array.isArray(document) ? document : document?.segments;
  } catch {
    // The script reports a missing or broken file itself, before it sends anything.
    return undefined;
  }
  if (!Array.isArray(rows)) return undefined;
  const recorded = timeline === undefined ? [] : await Promise.all(rows.map(async (row: { readonly file?: unknown } | null) => {
    const voice = row?.file;
    if (typeof voice !== "string" || voice === "") return false;
    return Promise.any([dirname(file), cwd].map((base) => access(resolve(base, voice)))).then(() => true, () => false);
  }));
  return { lines: rows.length, recorded: recorded.filter(Boolean).length };
}

const NARRATION_DENIAL: ToolErrorInfo = { name: "OhStoryPolicy", code: "OH_STORY_NARRATION_SCOPE" };

/** Limit explicit engine choices to their own settings. Leave automatic selection to the script. */
function settingsForRun(script: MediaRunScript, args: readonly string[]) {
  const names = script.credentials;
  if (script.id === "short-drama-produce/production_tool.py") return { names, mode: "drama" as const };
  if (script.id === "video-recap/tts.py") {
    switch (optionValue(args, "--engine")) {
      case "local": return { names: [] };
      case "fish": return { names: names.filter((name) => name.startsWith("FISH_")) };
      case "indextts": return { names: names.filter((name) => name.startsWith("INDEX_TTS_")) };
      case "openai": return { names: names.filter((name) => name === "OPENAI_API_KEY" || name.startsWith("TTS_")) };
      default: return { names, mode: "tts-auto" as const };
    }
  }
  if (script.id === "video-recap/transcribe.py" && ["srt", "embedded", "whisper"].includes(optionValue(args, "--provider") ?? "")) return { names: [] };
  return { names };
}

export interface MediaRunResult {
  readonly script: string;
  /** Absent when the process ended on a signal. */
  readonly exitCode?: number;
  readonly signal?: string;
  readonly stdout: string;
  readonly stderr: string;
  /** Credential names forwarded into the child (never their values). */
  readonly forwarded: string[];
}

export type MediaRunOutput =
  | { readonly kind: "background"; readonly jobId: string; readonly script: string; readonly label: string; readonly alreadyRunning: boolean }
  | { readonly kind: "foreground" } & MediaRunResult;

function tail(text: string, lossy: boolean): string {
  return lossy ? `[earlier output truncated]\n${text}` : text;
}

function renderMediaRun(value: MediaRunOutput): string {
  if (value.kind === "background") {
    const state = value.alreadyRunning ? `This command is already running as background job ${value.jobId}; nothing new was started.` : `started background job ${value.jobId}.`;
    return `${state} The provider may already be charging for it. A notice arrives when it finishes; do not run the same command again. If nothing else is left to do, end your turn.`;
  }
  return [
    `${value.script} exited with ${value.exitCode === undefined ? `signal ${value.signal ?? "unknown"}` : String(value.exitCode)}.`,
    `Media settings passed from DSH: ${value.forwarded.length === 0 ? "none set" : value.forwarded.join(", ")}.`,
    value.stdout === "" ? "" : `stdout:\n${value.stdout}`,
    value.stderr === "" ? "" : `stderr:\n${value.stderr}`
  ].filter((line) => line !== "").join("\n");
}

/** A checked run that has not started yet. */
interface PreparedMediaRun {
  readonly script: string;
  readonly credentials: Readonly<Record<string, string>>;
  readonly spawn: (signal: AbortSignal) => SubprocessHandle;
}

async function runMedia(run: PreparedMediaRun, signal: AbortSignal, onStart?: (handle: SubprocessHandle) => void): Promise<MediaRunResult> {
  try {
    const handle = run.spawn(signal);
    onStart?.(handle);
    const outcome = await handle.done;
    const stdout = handle.collected.stdout?.readFrom(0);
    const stderr = handle.collected.stderr?.readFrom(0);
    return {
      script: run.script,
      ...(outcome.exitCode === null ? {} : { exitCode: outcome.exitCode }),
      ...(outcome.signal === null ? {} : { signal: outcome.signal }),
      stdout: redactCredentials(tail(stdout?.text ?? "", stdout?.lossy ?? false), run.credentials),
      stderr: redactCredentials(tail(stderr?.text ?? "", stderr?.lossy ?? false), run.credentials),
      forwarded: Object.keys(run.credentials)
    };
  } catch (error) {
    signal.throwIfAborted();
    // Node and provider exceptions can contain the child environment; only the system error name is safe.
    const code = (error as { readonly code?: unknown } | null)?.code;
    const reason = typeof code === "string" && /^E[A-Z0-9]+$/u.test(code) ? `（${code}）` : "";
    throw new OhStoryToolError(`媒体脚本执行失败${reason}，请检查本机运行环境。`, "OH_STORY_MEDIA_SPAWN_FAILED");
  }
}

export function createOhStoryMediaRunTool(
  subprocess: () => SubprocessRuntime,
  env: () => NodeJS.ProcessEnv = () => process.env,
  scripts: readonly MediaRunScript[] = MEDIA_RUN_SCRIPTS,
  adapterConfig: () => string | undefined = () => undefined
): ToolDefinition {
  /** Every check that can refuse the run; nothing has started when this fails. */
  const prepare = async (args: { readonly script: string; readonly args: readonly string[] }, exec: ToolExecution): Promise<PreparedMediaRun> => {
    const cwd = exec.agent === undefined ? undefined : await ensureSessionWorkingDirectory(exec.agent.ctx, exec.agent, exec.signal);
    if (cwd === undefined) throw new ToolContextUnavailableError(`${OH_STORY_MEDIA_RUN_TOOL_NAME} requires a Session with a working directory.`);
    const script = scriptById(scripts, args.script);
    const hostEnv = env();
    const ctx = exec.agent?.ctx;
    const { names, mode } = settingsForRun(script, args.args);
    const configured = adapterConfig();
    if (mode === "drama" && configured === undefined && await projectAdapterConfig(ctx, hostEnv)) {
      throw new OhStoryToolError("请在插件配置 dramaAdapterConfig 中填写，或在启动 DSH 前显式设置 OH_STORY_DRAMA_ADAPTER_CONFIG，不能由项目 .env 指定适配器。", "OH_STORY_ADAPTER_CONFIG");
    }
    const video = script.id === "video-recap/tts.py" || script.id === "video-recap/transcribe.py";
    const windowsVideo = video && process.platform === "win32";
    const argsForScript = mediaRunArguments(script, args.args, hostEnv, configured);
    const argv = windowsVideo ? windowsVideoArguments(argsForScript, cwd) : argsForScript;
    const runtime = subprocess();
    const python = await mediaPython(script.python, subprocessCommandOutput(runtime, cwd));
    const { command } = python;
    if (!python.probe.ok || command === undefined) {
      throw new OhStoryToolError(`Python ${python.probe.minimum}+ was not found on the DSH machine (python3/python${process.platform === "win32" ? "/py" : ""}).`, "OH_STORY_PYTHON_UNAVAILABLE");
    }
    if (mode === "drama") {
      const config = await ensureDramaAdapterConfig(script.root(), { python: command, env: hostEnv, configured });
      if (!config.ok || config.path !== argv.at(-1)) throw new OhStoryToolError("无法确认短剧适配器配置。", "OH_STORY_ADAPTER_CONFIG");
    }
    const credentials = await resolveMediaSettings(ctx, names, hostEnv, mode);
    const childEnv = await mediaChildEnv(ctx, hostEnv, credentials);
    return {
      script: script.id,
      credentials,
      spawn: (signal) => runtime.spawn({
        argv: [command, ...(video ? ["-I", "-B", "-X", "utf8", "-c", VIDEO_ENTRY] : []), join(script.root(), script.path), ...argv],
        cwd: windowsVideo ? script.root() : cwd,
        stdio: { stdin: "ignore", stdout: { maxBytes: OUTPUT_BYTES }, stderr: { maxBytes: OUTPUT_BYTES } },
        graceMs: GRACE_MS,
        signal,
        // A report in Chinese must not end a paid run: Windows writes to a pipe in its own code page. Isolated Python reads -X instead.
        env: { ...childEnv, PYTHONUTF8: "1" }
      })
    };
  };
  return defineTool({
    name: OH_STORY_MEDIA_RUN_TOOL_NAME,
    description: `Run a bundled provider script that needs the creator's API keys: short-drama-produce/production_tool.py (run, run-batch, collect), video-recap/tts.py, or video-recap/transcribe.py. DSH removes *KEY*/*SECRET*/*TOKEN*/*PASSWORD* variables from shell commands, so these scripts cannot see the creator's keys when run in the shell; this tool starts them on the DSH machine with the media settings saved in DSH or supplied by the launch environment, in the Session's working directory. Pass the script's own arguments; production runs always use the bundled adapter config. Keys never appear in the arguments or the result. Run prepare/confirm/status/audit and every key-free script in the shell as usual. The script normally runs as a background job: the call returns a job id at once and a notice arrives when it finishes. Stopping the turn does not stop it. job_kill stops only the local process; it does not cancel or refund what the provider already accepted. After a killed, failed or interrupted run, never just run it again: check the output files, and for production_tool.py run audit, then collect. A result with kind foreground is already finished; for that case, and for the approval wait, set timeoutMs to 600000 when you call this tool from a run_code program, and run one script per program.`,
    parameters: {
      script: { type: "string", required: true, enum: scripts.map((candidate) => candidate.id), description: "The bundled script to run." },
      args: { type: "array", required: true, items: { type: "string" }, description: "The script's own arguments, exactly as on its command line (project paths relative to the Session's working directory)." },
      rerecordAll: { type: "boolean", description: "Only for video-recap/tts.py on a timeline whose narration is already recorded: up to every line is recorded and charged again. Pass true only after you told the creator how many lines that is and that all may be charged again, and they agreed in this conversation." }
    },
    output: {
      schema: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            properties: {
              kind: { type: "string", required: true, const: "background" },
              jobId: { type: "string", required: true },
              script: { type: "string", required: true },
              label: { type: "string", required: true },
              alreadyRunning: { type: "boolean", required: true }
            }
          },
          {
            type: "object",
            additionalProperties: false,
            properties: {
              kind: { type: "string", required: true, const: "foreground" },
              script: { type: "string", required: true },
              exitCode: { type: "integer" },
              signal: { type: "string" },
              stdout: { type: "string", required: true },
              stderr: { type: "string", required: true },
              forwarded: { type: "array", required: true, items: { type: "string" } }
            }
          }
        ]
      },
      render: (_args, value) => [{ type: "text", text: renderMediaRun(value) }],
      // The browser gets the rendered text and this, not the value itself.
      presentationMeta: (_args, value) => value.kind === "background"
        ? { kind: value.kind, jobId: value.jobId, label: value.label, alreadyRunning: value.alreadyRunning }
        : { kind: value.kind, exitCode: value.exitCode ?? null, signal: value.signal ?? null }
    },
    isConcurrencySafe: () => false,
    async execute(args, exec): Promise<MediaRunOutput> {
      const run = await prepare(args, exec);
      exec.signal.throwIfAborted();
      const { agent } = exec;
      const jobs = agent === undefined ? undefined : backgroundJobs(agent);
      if (agent !== undefined && jobs !== undefined) {
        const label = redactCredentials([basename(args.script), ...args.args].join(" ").replace(/\s+/gu, " ").trim(), run.credentials);
        try {
          const job = startMediaJob(jobs, {
            label,
            owner: agent.id,
            toolCall: { callId: exec.callId, rootCallId: exec.rootCallId },
            credentials: run.credentials,
            run: (signal, onStart) => runMedia(run, signal, onStart)
          });
          return { kind: "background", jobId: job.jobId, script: run.script, label, alreadyRunning: job.alreadyRunning };
        } catch (error) {
          // An Agent preset without DSH's job tools (minimal, chat) could not report the result later.
          if ((error as { readonly code?: unknown }).code !== "JOB_CONTROLLER_UNAVAILABLE") {
            throw new OhStoryToolError(`${label} was not started and nothing was submitted: ${(error as Error).message}`, "OH_STORY_MEDIA_NOT_STARTED");
          }
        }
      }
      return { kind: "foreground", ...await runMedia(run, exec.signal) };
    }
  });
}

/**
 * A recorded narration is never recorded again as a whole on a plain call, full access included: the
 * Agent has to say `rerecordAll`, which it may only after telling the creator. The approval of a
 * voice-over names the number of lines.
 *
 * Every call is escalated to an approval unless the Session runs with full access: the script runs
 * outside the shell sandbox with credentials, exactly what DSH's bash asks about. `ask` is part of
 * `PreToolDecision` on all three lines; a `never` approval policy turns it into a rejection, as it
 * does for bash.
 */
export function createMediaRunApproval() {
  return async (exec: ToolExecution, next: () => Promise<PreToolDecision>): Promise<PreToolDecision> => {
    if (exec.name !== OH_STORY_MEDIA_RUN_TOOL_NAME) return next();
    const args = exec.arguments as { readonly script?: unknown; readonly args?: unknown; readonly rerecordAll?: unknown } | undefined;
    const argv = Array.isArray(args?.args) ? args.args.map(String) : [];
    const { agent } = exec;
    const cwd = agent === undefined ? undefined : sessionWorkingDirectory(agent.ctx, agent);
    let narration: NarrationRun | undefined;
    if (args?.script === "video-recap/tts.py" && cwd !== undefined) {
      // argparse also takes shortened names, which would slip past the look at --timeline.
      const unknown = argv.find((arg) => arg.startsWith("--") && ![VIDEO_PATH_OPTIONS, VIDEO_SWITCHES, VIDEO_VALUE_OPTIONS].some((names) => names.has(arg.split("=", 1)[0]!)));
      if (unknown !== undefined) return { kind: "deny", reason: `Write the tts.py option ${unknown} by its full name. Nothing was started.`, info: NARRATION_DENIAL };
      narration = await narrationRun(argv, cwd);
      if (narration !== undefined && narration.recorded > 0 && args.rerecordAll !== true) {
        return {
          kind: "deny",
          reason: `Nothing was started. ${narration.recorded} of the ${narration.lines} narration lines in this timeline are already recorded, and this run can record and charge for all of them again. To voice only new or edited lines, copy those rows of audio.narration[] with their id into a JSON list (give a row without one the id n<its position from 1> in the timeline first), pass it as --segments with the same --out-dir, engine, voice and speed, then run tts.py --timeline … --measure-only --update-timeline in the shell; how the subtitles follow is in the video-recap Skill. To run the whole narration, first tell the creator that up to all ${narration.lines} lines are recorded and charged again; once they agree, repeat this call with rerecordAll: true. Lines whose words and settings did not change come from the cache: fresh takes of them need a new --cache-dir.`,
          info: NARRATION_DENIAL
        };
      }
    }
    const decision = await next();
    if (decision.kind !== "allow") return decision;
    const session = exec.agent?.session;
    const mode = session === undefined ? undefined : exec.agent?.ctx.get("sandboxPolicy")?.resolve({ session }).mode;
    if (mode === "danger-full-access") return decision;
    const command = [typeof args?.script === "string" ? args.script : "?", ...argv].join(" ");
    const again = (narration?.recorded ?? 0) > 0;
    // tts.py takes unchanged lines from its cache, unless it is given another one; --whole-article sends all of them as soon as one is new.
    const reuse = optionValue(argv, "--cache-dir") !== undefined ? { en: ", unchanged lines included.", zh: "，没改过的段落也算在内。" }
      : argv.includes("--whole-article") ? { en: " if any line or voice setting changed; otherwise the recordings are normally kept.", zh: "：只要有一段文字或配音设置变了，就可能整篇重配；都没变时，通常沿用原来的录音。" }
        : { en: "; lines whose words and voice settings did not change normally keep their recording.", zh: "；文字和配音设置都没变的段落，通常沿用原来的录音。" };
    const scope = narration === undefined ? { en: "", zh: "" } : again
      ? { en: ` Up to ${narration.lines} narration lines may be recorded and charged again${reuse.en}`, zh: `最多 ${narration.lines} 段解说会重新配音并收费${reuse.zh}` }
      : { en: ` It voices up to ${narration.lines} narration lines.`, zh: `最多为 ${narration.lines} 段解说配音。` };
    return {
      kind: "ask",
      reason: `Run ${command} on the DSH machine with the creator's provider keys, outside the shell sandbox.${scope.en}`,
      displayReason: {
        en: `Run ${command} on this machine with your provider API keys (outside the shell sandbox).${scope.en}`,
        zh: `在本机用你的供应商 API Key 运行 ${command}（不经过 shell 沙箱）。${scope.zh}`
      }
    };
  };
}

/** Register the tool and its approval while DSH's subprocess service is composed. */
export function registerOhStoryMediaRunTool(context: Context, adapterConfig?: () => string | undefined): void {
  void context.inject(["subprocess"], (child) => {
    child.tools.register(createOhStoryMediaRunTool(() => child.subprocess, undefined, undefined, adapterConfig));
    child.on("tools/pre-execute", createMediaRunApproval());
  });
}
