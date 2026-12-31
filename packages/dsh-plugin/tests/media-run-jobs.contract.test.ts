import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type { JobId, JobOutcome } from "@deepseek-ai/dsh-jobs";
import type { SessionId } from "@deepseek-ai/dsh-session";
import type { SubprocessRuntime, SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess";
import type { ToolRunContext } from "@deepseek-ai/dsh-tools";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackgroundWork } from "../src/background-work.js";
import { backgroundWorkProjection } from "../src/background-work-projection.js";
import { DRAMA_PYTHON } from "../src/host-python.js";
import { registerLostWorkNotice } from "../src/lost-work.js";
import { MEDIA_JOB_KIND } from "../src/media-run-jobs.js";
import { createOhStoryMediaRunTool, OH_STORY_MEDIA_RUN_TOOL_NAME, registerOhStoryMediaRunTool, type MediaRunOutput, type MediaRunScript } from "../src/media-run-tool.js";
import { delivered, DshHost, prompt, removeHosts, toolResults, type DshHostOptions } from "./support/dsh-host.js";
import { dshLikeSubprocess } from "./support/dsh-like-subprocess.js";

/** Counts its starts, prints a key in two pieces, then waits for `<gate>` (or exits when it has none). */
const FAKE_PROVIDER = `import os, sys, time
with open("starts.log", "a") as log: log.write("start\\n")
key = os.environ["ARK_API_KEY"]
sys.stdout.write("submitted " + key[:4]); sys.stdout.flush()
time.sleep(0.4)
sys.stdout.write(key[4:] + "\\n"); sys.stdout.flush()
gate = sys.argv[1]
while gate != "none" and not os.path.exists(gate): time.sleep(0.02)
print("saved clip.mp4")
sys.exit(int(sys.argv[2]) if len(sys.argv) > 2 else 0)
`;
const KEY = "ark-secret-value";

let scripts: string;
const hosts: DshHost[] = [];
beforeEach(async () => {
  scripts = await mkdtemp(join(tmpdir(), "oh-story-media-job-"));
  await writeFile(join(scripts, "fake_provider.py"), FAKE_PROVIDER);
});
afterEach(async () => {
  await removeHosts(hosts.splice(0));
  await rm(scripts, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const script = (): MediaRunScript => ({ id: "fake/fake_provider.py", path: "fake_provider.py", root: () => scripts, python: DRAMA_PYTHON, credentials: ["ARK_API_KEY"] });

async function start(options: Partial<DshHostOptions> & { readonly subprocess?: SubprocessRuntime; readonly env?: () => NodeJS.ProcessEnv } = {}): Promise<DshHost> {
  const host = await DshHost.start({
    model: () => "ok",
    setup: (context) => {
      context.tools.register(createOhStoryMediaRunTool(() => options.subprocess ?? dshLikeSubprocess(), options.env ?? (() => ({ ARK_API_KEY: KEY })), [script()]));
    },
    ...options
  });
  hosts.push(host);
  return host;
}

function run(host: DshHost, agent: Agent, args: readonly string[], signal = new AbortController().signal): Promise<MediaRunOutput> {
  const callId = "call" as ToolRunContext["callId"];
  return host.context.tools.getRegistration(OH_STORY_MEDIA_RUN_TOOL_NAME)!.execute({ script: "fake/fake_provider.py", args }, {
    agent, signal, callId, rootCallId: callId, name: OH_STORY_MEDIA_RUN_TOOL_NAME, arguments: {},
    token: Symbol("tool") as ToolRunContext["token"], deferContext: vi.fn(), concludeTurn: vi.fn()
  } as ToolRunContext) as Promise<MediaRunOutput>;
}

const starts = async (host: DshHost): Promise<number> => existsSync(join(host.root, "starts.log")) ? (await readFile(join(host.root, "starts.log"), "utf8")).split("\n").length - 1 : 0;
const open = (host: DshHost, gate: string): Promise<void> => writeFile(join(host.root, gate), "");
const jobs = (host: DshHost, agent: Agent) => host.context.jobs.list(agent.id);
/** What the browser is told, from the log DSH really wrote. */
const work = async (agent: Agent): Promise<BackgroundWork> => (await agent.session.readEvents()).reduce(backgroundWorkProjection.apply, backgroundWorkProjection.init(agent.session.header)).work;

describe("oh_story_media_run as a DSH background job", () => {
  it("returns at once, outlives the turn, and wakes the idle Session with its redacted output", async () => {
    const seen: string[] = [];
    const host = await start({
      model: ({ messages }) => {
        const last = messages.at(-1)!;
        seen.push(JSON.stringify(last.content));
        return last.role === "user" && JSON.stringify(last.content).includes("make the clip")
          ? [{ tool: OH_STORY_MEDIA_RUN_TOOL_NAME, args: { script: "fake/fake_provider.py", args: ["gate"] } }]
          : "done";
      }
    });
    const { agent } = await host.open();
    await prompt(agent, "make the clip");
    // The turn is over and the paid run still goes on.
    expect(jobs(host, agent)).toEqual([expect.objectContaining({ kind: MEDIA_JOB_KIND, label: "fake_provider.py gate", status: "running" })]);
    const { id } = jobs(host, agent)[0]!;
    expect(await toolResults(agent)).toEqual([expect.stringMatching(new RegExp(`^started background job ${id}\\. The provider may already be charging for it\\..*do not run the same command again.*end your turn\\.$`, "u"))]);
    await open(host, "gate");
    await vi.waitFor(async () => { expect(seen.at(-1)).toContain(`background job ${id} (`); }, { timeout: 5_000 });
    await agent.whenIdle();
    const notice = (await delivered(agent)).find((message) => message.kind === "tool-jobs")!;
    // DSH cuts the last line feed only, which leaves a Windows script's carriage return.
    expect(notice.text.replaceAll("\r\n", "\n").trimEnd()).toBe(`background job ${id} (${MEDIA_JOB_KIND}: fake_provider.py gate) finished [status: completed, exit code: 0]. Output:\nMedia settings passed from DSH: ARK_API_KEY.\nsubmitted [ARK_API_KEY redacted]\nsaved clip.mp4`);
    // Nothing DSH stored holds the key, not even the half the script printed first.
    expect(JSON.stringify(await agent.session.readEvents())).not.toContain("ark-");
    expect(await starts(host)).toBe(1);
  }, 20_000);

  it("keeps running when the call is stopped after the start, and does not start when it is stopped before", async () => {
    let checking = (): void => {};
    const host = await start({ env: () => { checking(); return { ARK_API_KEY: KEY }; } });
    const { agent } = await host.open();
    const controller = new AbortController();
    const result = await run(host, agent, ["gate"], controller.signal);
    expect(result).toMatchObject({ kind: "background", script: "fake/fake_provider.py", label: "fake_provider.py gate", alreadyRunning: false });
    controller.abort();
    await vi.waitFor(async () => { expect(await starts(host)).toBe(1); }, { timeout: 5_000 });
    expect(jobs(host, agent)[0]?.status).toBe("running");

    const stopped = new AbortController();
    checking = () => { stopped.abort(); };
    await expect(run(host, agent, ["other"], stopped.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(jobs(host, agent)).toHaveLength(1);
  }, 20_000);

  it("returns the live job for the same command instead of paying twice", async () => {
    const host = await start();
    const { agent } = await host.open();
    const both = await Promise.all([run(host, agent, ["gate"]), run(host, agent, ["gate"])]);
    expect(both.map((result) => result.kind === "background" && result.alreadyRunning).sort()).toEqual([false, true]);
    expect(jobs(host, agent)).toHaveLength(1);
    await open(host, "gate");
    await vi.waitFor(() => { expect(jobs(host, agent)[0]?.status).toBe("completed"); }, { timeout: 5_000 });
    expect(await starts(host)).toBe(1);
    // A finished run does not block a later one the creator wants.
    expect(await run(host, agent, ["gate"])).toMatchObject({ kind: "background", alreadyRunning: false });
  }, 20_000);

  it("starts nothing beside a run that is still being stopped, and does not promise its result", async () => {
    const real = dshLikeSubprocess();
    let exit = (): void => {};
    const exited = new Promise<void>((accept) => { exit = accept; });
    const host = await start({ subprocess: { spawn: (spec: SubprocessSpawnSpec) => {
      const handle = real.spawn(spec);
      // A provider script that needs a while to react to the stop.
      return spec.env === undefined ? handle : new Proxy(handle, { get: (target, key) => key === "done" ? target.done.then(async (outcome) => { await exited; return outcome; }) : Reflect.get(target, key) as unknown });
    } } as unknown as SubprocessRuntime });
    const { agent } = await host.open();
    const first = await run(host, agent, ["never"]);
    if (first.kind !== "background") throw new Error("expected a background job");
    await vi.waitFor(async () => { expect(await starts(host)).toBe(1); }, { timeout: 5_000 });
    host.context.jobs.kill(first.jobId as JobId, agent.id);
    expect(jobs(host, agent)[0]?.status).toBe("stopping");
    await expect(run(host, agent, ["never"])).rejects.toMatchObject({
      code: "OH_STORY_MEDIA_NOT_STARTED", message: expect.stringMatching(new RegExp(`was not started and nothing was submitted: its previous run, background job ${first.jobId}, is still being stopped\\. Wait .* may already have charged`, "u"))
    });
    expect(jobs(host, agent)).toHaveLength(1);
    exit();
    await vi.waitFor(() => { expect(jobs(host, agent)[0]?.status).toBe("killed"); }, { timeout: 5_000 });
    expect(await run(host, agent, ["never"])).toMatchObject({ kind: "background", alreadyRunning: false });
  }, 20_000);

  it("reports a failing script, a killed run and a failed start by their own status", async () => {
    let refuse = false;
    const real = dshLikeSubprocess();
    const host = await start({ subprocess: { spawn: (spec: SubprocessSpawnSpec) => {
      if (refuse && spec.env !== undefined) throw Object.assign(new Error(`cannot start with ${KEY}`), { code: "EACCES" });
      return real.spawn(spec);
    } } as unknown as SubprocessRuntime });
    const { agent } = await host.open();
    const outcome = async (args: string[], act?: (id: string) => void) => {
      const result = await run(host, agent, args);
      if (result.kind !== "background") throw new Error("expected a background job");
      act?.(result.jobId);
      const job = () => jobs(host, agent).find((candidate) => candidate.id === result.jobId)!;
      await vi.waitFor(() => { expect(job().status).not.toMatch(/running|stopping/u); }, { timeout: 5_000 });
      return job();
    };
    expect(await outcome(["none", "3"])).toMatchObject({ status: "completed", detail: "exit code: 3", exitCode: 3 });
    expect(await outcome(["never"], (id) => { host.context.jobs.kill(id as JobId, agent.id); })).toMatchObject({ status: "killed" });
    refuse = true;
    expect(await outcome(["none"])).toMatchObject({ status: "failed", detail: "媒体脚本执行失败（EACCES），请检查本机运行环境。" });
    expect((await work(agent)).media).toEqual([["none 3", "failed"], ["never", "stopped"], ["none", "failed"]]
      .map(([args, ended]) => expect.objectContaining({ label: `fake_provider.py ${args!}`, outcome: ended })));
    expect(JSON.stringify(await agent.session.readEvents())).not.toContain(KEY);
  }, 30_000);

  it("starts nothing when DSH refuses the job or an argument is invalid", async () => {
    const host = await start();
    const { agent } = await host.open();
    for (let index = 0; index < 10; index += 1) {
      let settle!: () => void;
      const done = new Promise<JobOutcome>((accept) => { settle = () => { accept({ status: "killed" }); }; });
      host.context.jobs.start({ kind: "bash", label: `busy ${index}`, owner: agent.id, run: () => ({ cancel: settle, done }) });
    }
    await expect(run(host, agent, ["none"])).rejects.toMatchObject({ code: "OH_STORY_MEDIA_NOT_STARTED", message: expect.stringMatching(/was not started and nothing was submitted: background job limit reached/u) });
    await expect(run(host, agent, ["a\0b"])).rejects.toMatchObject({ code: "INVALID_ARGS" });
    expect(jobs(host, agent)).toHaveLength(10);
    expect(await starts(host)).toBe(0);
  }, 20_000);

  it.each([
    ["the host is not DSH Web and may exit after the turn", { web: false }],
    ["the Agent preset has no job tools to report the result", { jobTools: false }]
  ])("finishes within the call when %s", async (_reason, options) => {
    const host = await start(options);
    const { agent } = await host.open();
    expect(await run(host, agent, ["none"])).toMatchObject({ kind: "foreground", exitCode: 0, stdout: expect.stringContaining("saved clip.mp4") });
    expect(jobs(host, agent)).toEqual([]);
    expect(await starts(host)).toBe(1);
  }, 20_000);

  it("finishes within the call for a subagent, whose jobs die with it", async () => {
    const results: string[] = [];
    const host = await start({
      model: ({ messages }) => {
        const last = messages.at(-1)!;
        if (last.role === "user") return [{ tool: OH_STORY_MEDIA_RUN_TOOL_NAME, args: { script: "fake/fake_provider.py", args: ["none"] } }];
        results.push(JSON.stringify(last.content));
        return "ok";
      }
    });
    const { agent } = await host.open();
    const child = await host.context.subagents.startActivation({
      provider: "spawn", label: "child", parent: agent, prompt: [{ type: "text", text: "child task" }], delivery: "caller", signal: new AbortController().signal
    });
    await expect(child.result).resolves.toMatchObject({ stopReason: "completed" });
    await child.dispose();
    expect(results[0]).toContain("fake/fake_provider.py exited with 0");
    expect(await starts(host)).toBe(1);
  }, 20_000);

  it("asks for approval before any job exists", async () => {
    const host = await start({
      model: ({ messages }) => messages.at(-1)!.role === "user" ? [{ tool: OH_STORY_MEDIA_RUN_TOOL_NAME, args: { script: "video-recap/tts.py", args: ["--help"] } }] : "ok",
      setup: (context) => {
        context.provide("subprocess", dshLikeSubprocess() as never);
        registerOhStoryMediaRunTool(context);
      }
    });
    const { agent } = await host.open();
    await prompt(agent, "speak");
    // Nobody can approve in this host, so the call is refused.
    expect((await toolResults(agent))[0]).toMatch(/approval|provider keys/iu);
    expect(jobs(host, agent)).toEqual([]);
  }, 20_000);
});

describe("a media job whose end the model missed", () => {
  const notices = async (agent: Agent) => (await delivered(agent)).filter((message) => message.kind === "oh-story-lost-work").map((message) => message.text);
  const background = async (host: DshHost, agent: Agent, args: readonly string[]): Promise<string> => {
    const result = await run(host, agent, args);
    if (result.kind !== "background") throw new Error("expected a background job");
    return result.jobId;
  };
  const ended = (host: DshHost, agent: Agent, id: string, status = "completed") => vi.waitFor(() => { expect(jobs(host, agent).find((job) => job.id === id)?.status).toBe(status); }, { timeout: 5_000 });

  it("is reported once after a restart, with the next prompt and without starting a turn", async () => {
    const first = await start();
    const { agent } = await first.open();
    const { id } = agent.session;
    const running = await background(first, agent, ["gate"]);
    const finished = await background(first, agent, ["none"]);
    await ended(first, agent, finished);
    await agent.whenIdle();
    await first.close();

    const requests: string[] = [];
    const model: DshHostOptions["model"] = ({ messages }) => { requests.push(JSON.stringify(messages)); return "ok"; };
    const second = await start({ root: first.root, setup: registerLostWorkNotice, model });
    const reopened = (await second.open(id)).agent;
    expect(requests).toEqual([]);
    await prompt(reopened, "continue");
    const [notice, ...others] = await notices(reopened);
    expect(others).toEqual([]);
    // This host closes its storage before the script has stopped, so the log looks the same as after a kill.
    expect(notice).toContain(`could record how these media jobs ended: ${running} (fake_provider.py gate). Their scripts may still be running outside DSH`);
    expect(notice).toMatch(/Do not run them again yet\. First look in the shell for a process that still runs the script.*Finding none proves nothing when the command ran in DSH's sandbox.*do not say that the script has stopped: ask the creator to look for it in the system's process list.*audit.*collect --job-id/u);
    expect(notice).not.toContain("None of them is running");
    expect(notice).not.toContain(finished);
    expect((await work(reopened)).media).toEqual([
      { jobId: running, label: "fake_provider.py gate", outcome: "lost" },
      { jobId: finished, label: "fake_provider.py none", outcome: "finished" }
    ]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain(running);
    await second.close();

    const third = await start({ root: first.root, setup: registerLostWorkNotice });
    const again = (await third.open(id)).agent;
    await prompt(again, "continue");
    expect(await notices(again)).toHaveLength(1);
  }, 40_000);

  it("is reported in the very turn in which the creator asks about the job by its ID", async () => {
    const first = await start();
    const opened = await first.open();
    const { id } = opened.agent.session;
    // One end is recorded because the Session closes first; the other is not, because the host does.
    const interrupted = await background(first, opened.agent, ["never"]);
    await opened.dispose();
    const lost = await background(first, (await first.open(id)).agent, ["gate"]);
    await first.close();

    const second = await start({ root: first.root, setup: registerLostWorkNotice });
    const { agent } = await second.open(id);
    await prompt(agent, `任务 ${interrupted} 和 ${lost} 完成了吗？`);
    expect((await delivered(agent)).map(({ kind }) => kind)).toEqual(["oh-story-lost-work", "user"]);
    const [notice] = await notices(agent);
    expect(notice).toContain(`closed or archived: ${interrupted} (fake_provider.py never), interrupted.`);
    expect(notice).toContain(`could record how these media jobs ended: ${lost} (fake_provider.py gate).`);
    await prompt(agent, `那 ${lost} 呢？`);
    expect(await notices(agent)).toHaveLength(1);
  }, 40_000);

  it("is reported when only the Session was closed, also by a plugin that is loaded later", async () => {
    const host = await start();
    const opened = await host.open();
    const { id } = opened.agent.session;
    const job = await background(host, opened.agent, ["gate"]);
    await opened.dispose();
    const { agent } = await host.open(id);
    await host.context.plugin({ name: "lost-work", apply: registerLostWorkNotice });
    await prompt(agent, "continue");
    await prompt(agent, "and now?");
    const [notice, ...others] = await notices(agent);
    expect(others).toEqual([]);
    expect(notice).toContain(`closed or archived: ${job} (fake_provider.py gate), interrupted. None of them is running now`);
    expect(notice).toMatch(/may already have charged.*Do not run them again yet.*audit.*collect --job-id/u);
    expect((await work(agent)).media).toEqual([{ jobId: job, label: "fake_provider.py gate", outcome: "interrupted" }]);
  }, 20_000);

  it("is reported when the finished job's notice was dropped, and not when the model read the result or stopped the job", async () => {
    let release!: () => void;
    const blocked = new Promise<string>((accept) => { release = () => { accept("ok"); }; });
    let read = "";
    let stop = "";
    const host = await start({ model: ({ messages }) => {
      const last = messages.at(-1)!;
      if (last.role === "user" && JSON.stringify(last.content).includes("read it")) return [{ tool: "job_output", args: { job_id: read, wait: true } }];
      if (last.role === "user" && JSON.stringify(last.content).includes("stop it")) return [{ tool: "job_kill", args: { job_id: stop } }];
      return last.role === "user" && JSON.stringify(last.content).includes("think") ? blocked : "ok";
    } });
    const opened = await host.open();
    const { agent } = opened;
    const { id } = agent.session;
    read = await background(host, agent, ["gate"]);
    const reading = prompt(agent, "read it");
    await open(host, "gate");
    await reading;
    stop = await background(host, agent, ["never"]);
    await prompt(agent, "stop it");
    await ended(host, agent, stop, "killed");
    const thinking = prompt(agent, "think");
    const unread = await background(host, agent, ["none"]);
    await ended(host, agent, unread);
    // The creator stops this one in DSH's job panel; the model did not see that.
    const stopped = await background(host, agent, ["never"]);
    host.context.jobs.kill(stopped as JobId, id);
    await ended(host, agent, stopped, "killed");
    const closing = opened.dispose();
    release();
    await Promise.all([closing, thinking]);

    const reopened = (await host.open(id)).agent;
    await host.context.plugin({ name: "lost-work", apply: registerLostWorkNotice });
    await prompt(reopened, "continue");
    expect(await notices(reopened)).toEqual([expect.stringContaining(`: ${unread} (fake_provider.py none), exit code: 0; ${stopped} (fake_provider.py never), killed. None`)]);
  }, 30_000);

  it("is reported after an archived Session is used again", async () => {
    let archived = false;
    const host = await start();
    // As DSH's archived-session gate does.
    host.context.on("agent/pre-step", (_step, next) => archived ? Promise.resolve({ kind: "reject" as const }) : next());
    await host.context.plugin({ name: "lost-work", apply: registerLostWorkNotice });
    const { agent } = await host.open();
    const job = await background(host, agent, ["never"]);
    archived = true;
    host.context.jobs.kill(job as JobId, agent.id, "session stopped");
    await ended(host, agent, job, "killed");
    await agent.whenIdle();
    archived = false;
    await prompt(agent, "continue");
    expect((await delivered(agent)).map((message) => message.kind)).toEqual(["oh-story-lost-work", "user"]);
    expect(await notices(agent)).toEqual([expect.stringContaining(`${job} (fake_provider.py never), killed. None`)]);
  }, 20_000);

  it("stays silent while the job runs and while DSH's own notice is on its way", async () => {
    const host = await start();
    await host.context.plugin({ name: "lost-work", apply: registerLostWorkNotice });
    const { agent } = await host.open();
    const job = await background(host, agent, ["gate"]);
    await prompt(agent, "continue");
    await open(host, "gate");
    await vi.waitFor(async () => { expect((await delivered(agent)).filter((message) => message.kind === "tool-jobs" && message.text.includes(job))).toHaveLength(1); }, { timeout: 5_000 });
    await agent.whenIdle();
    await prompt(agent, "continue");
    expect(await notices(agent)).toEqual([]);
  }, 20_000);

  it("belongs to the original Session after a fork, whose Agent is told once that no notice will come", async () => {
    const host = await start();
    await host.context.plugin({ name: "lost-work", apply: registerLostWorkNotice });
    const { agent } = await host.open();
    await prompt(agent, "hello");
    const job = await background(host, agent, ["gate"]);
    const at = (await agent.session.readEvents()).at(-1)!.seq;
    const data = await agent.session.readonlyView().fork(`session-${randomUUID()}` as SessionId, { at, meta: {} });
    const fork = (await host.context.agents.createFromData(data, { agentOptions: { provider: "scripted", model: "scripted" } })).agent;
    await prompt(fork, "is it done?");
    await prompt(fork, "and now?");
    expect(await notices(fork)).toEqual([expect.stringContaining(`belong to the original conversation that this one was copied from: ${job} (fake_provider.py gate). No notice about them will arrive here`)]);
    await open(host, "gate");
    await ended(host, agent, job);
    await agent.whenIdle();
    // The run's end reaches the original only, so here it stays open instead of being called ended.
    expect((await work(agent)).media).toEqual([{ jobId: job, label: "fake_provider.py gate", outcome: "finished" }]);
    expect((await work(fork)).media).toEqual([{ jobId: job, label: "fake_provider.py gate", elsewhere: true }]);
    expect(await notices(agent)).toEqual([]);
  }, 20_000);
});
