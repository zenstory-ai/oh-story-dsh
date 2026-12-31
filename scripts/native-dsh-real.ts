import { createHash } from "node:crypto";
import { spawnSync, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";

import {
  installDsh,
  isolateFirstUseWorkspace,
  modelCatalog,
  rpc,
  runPnpm,
  sessionEvents,
  startDshWeb,
  stopDshProcess,
  type HistoryEvent,
} from "./native-dsh-helpers.js";
import { defaultLine, loadHosts } from "./dsh-hosts.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dshVersion = process.argv[2] ?? process.env.DSH_TEST_VERSION ?? defaultLine(await loadHosts(repositoryRoot)).version;

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): void {
  const result = spawnSync(command, args, { cwd: repositoryRoot, env, encoding: "utf8", stdio: "pipe" });
  if (result.status !== 0) throw new Error(`Command failed: ${command} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
}

async function readApiKey(): Promise<string> {
  const local = parseEnv(await readFile(join(repositoryRoot, ".env.local"), "utf8").catch(() => ""));
  let value = process.env.DEEPSEEK_API_KEY ?? local.DEEPSEEK_API_KEY;
  if (value === undefined && process.env.DEEPSEEK_API_KEY_FILE) {
    const source = await readFile(process.env.DEEPSEEK_API_KEY_FILE, "utf8").catch(() => "");
    if (source.includes("=")) value = parseEnv(source).DEEPSEEK_API_KEY;
    else value = source.trim();
  }
  if (value === undefined || !/^[\x21-\x7e]+$/u.test(value)) {
    throw new Error("A valid DeepSeek API key is required via environment, ignored .env.local, or DEEPSEEK_API_KEY_FILE.");
  }
  return value;
}

async function treeDigest(root: string): Promise<string> {
  const hash = createHash("sha256");
  const visit = async (directory: string): Promise<void> => {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((left, right) => left.name.localeCompare(right.name))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) {
        hash.update(relative(root, path));
        hash.update(await readFile(path));
      }
    }
  };
  await visit(root);
  return hash.digest("hex");
}

/** The messages in which DSH reported a finished Role to the main Agent. */
function roleNotices(events: readonly HistoryEvent[]): readonly string[] {
  return events.filter((event) => event.type === "user/message")
    .map((event) => event.data as { readonly source?: { readonly kind?: string }; readonly content?: readonly { readonly text?: string }[] })
    .filter((message) => message.source?.kind === "subagent-settled")
    .map((message) => (message.content ?? []).map((block) => block.text ?? "").join("\n"));
}

/** The names of the Roles the main Agent started; each reports later in a message that begins with its name. */
function startedRoles(events: readonly HistoryEvent[]): readonly string[] {
  return events.filter((event) => event.type === "tool/result")
    .flatMap((event) => [...JSON.stringify(event.data).matchAll(/Started Role [\w-]+ as ([\w-]+)\./gu)].map((match) => match[1]!));
}

/** Wait until the last turn has completed and every started Role has reported in an earlier or the same turn. */
async function waitForFinishedWork(origin: string, sessionId: string): Promise<readonly HistoryEvent[]> {
  const deadline = Date.now() + 600_000;
  while (Date.now() < deadline) {
    const events = await sessionEvents(origin, sessionId);
    const lastTurnEvent = events.findLast((event) => event.type === "turn/start" || event.type === "turn/end");
    const end = lastTurnEvent?.type === "turn/end" ? lastTurnEvent : undefined;
    const notices = roleNotices(events);
    if (end !== undefined && startedRoles(events).every((name) => notices.some((notice) => notice.startsWith(`Background subagent ${name} `)))) {
      const reason = (end.data as { readonly reason?: { readonly kind?: string } }).reason?.kind;
      if (reason !== "completed") throw new Error(`DSH Agent turn ended with ${String(reason)}.`);
      return events;
    }
    await new Promise((accept) => setTimeout(accept, 750));
  }
  throw new Error("The DSH Agent and its Roles did not finish within ten minutes.");
}

async function main(): Promise<void> {
  const apiKey = await readApiKey();
  const temporaryRoot = await mkdtemp(join(tmpdir(), "oh-story-native-dsh-real-"));
  const packDirectory = join(temporaryRoot, "pack");
  const installation = join(temporaryRoot, "dsh");
  const dshHome = join(temporaryRoot, "home");
  const projectRoot = join(temporaryRoot, "novel");
  const logs: string[] = [];
  const redact = (value: string): string => value.replaceAll(apiKey, "[REDACTED]");
  let child: ChildProcess | undefined;
  try {
    await Promise.all([
      mkdir(join(projectRoot, "正文"), { recursive: true }),
      mkdir(join(projectRoot, "大纲"), { recursive: true }),
      mkdir(join(projectRoot, "设定", "角色"), { recursive: true }),
      mkdir(join(projectRoot, "追踪"), { recursive: true }),
      mkdir(join(projectRoot, "剧集", "EP001"), { recursive: true })
    ]);
    await Promise.all([
      writeFile(join(projectRoot, "正文", "第001章_雨夜.md"), "# 第一章 雨夜\n\n林舟握着铜钥匙走进废弃车站。雨棚下没有脚印，售票窗却亮着灯。\n"),
      writeFile(join(projectRoot, "大纲", "细纲_第001章.md"), "# 第一章细纲\n\n- 林舟进入废弃车站。\n- 铜钥匙与异常灯光构成悬念。\n"),
      writeFile(join(projectRoot, "设定", "角色", "林舟.md"), "# 林舟\n\n谨慎，随身携带一把来历不明的铜钥匙。\n"),
      writeFile(join(projectRoot, "追踪", "_tracking-state.json"), '{"state_revision":1,"last_committed_chapter":1}\n'),
      writeFile(join(projectRoot, "剧集", "EP001", "剧本.md"), [
        "# EP001 雨夜车票", "", "## EP001-SC001 内 · 旧渡站售票厅 · 夜 / 暴雨", "",
        "林舟推开锈死的玻璃门。售票窗后的灯突然亮起，一张湿漉漉的车票从缝隙里滑出来。", "",
        "林舟（压低声音）：谁在里面？", "",
        "扩音器：请持票人准时上车。", "", "[画面文字] 车票：旧渡站 → 临江，2003 年 8 月 20 日。", "",
        "林舟摊开掌心。铜钥匙正在发热。"
      ].join("\n") + "\n"),
      writeFile(join(projectRoot, "剧集", "EP001", "视觉设定.md"), "# EP001 视觉设定\n\n## 人物 · 林舟\n- 外观特征：瘦高，眉骨有浅疤，掌心握铜钥匙。\n- 提示词名称：Linzhou\n\n## 地点 · 旧渡站\n- 外观特征：锈蚀玻璃门、单个亮灯售票窗、暴雨夜。\n"),
      writeFile(join(projectRoot, "剧集", "EP001", "分镜.md"), "# EP001 分镜\n\n## SHOT-EP001-001 · 车票滑出\n- 来源：EP001-SC001\n- 时长：4s\n- 起点：空售票窗亮灯。\n- 动作：湿车票从售票缝滑出。\n- 终点：湿车票滑到林舟面前。\n\n### 首帧提示词\n> A vertical cinematic frame of an abandoned ticket booth glowing in a storm.\n"),
      writeFile(join(projectRoot, "剧集", "EP001", "图片提示词.md"), "# EP001 图片提示词\n\n## IMG-LINZHOU-SHEET · 林舟角色板\n- 用途：外貌\n\n### 可复制提示词\n> A lean young man with a faint eyebrow scar holding an antique brass key.\n"),
      writeFile(join(projectRoot, "剧集", "EP001", "视频提示词.md"), "# EP001 视频提示词\n\n## MOTION-EP001-001 · 车票滑出\n- 分镜：SHOT-EP001-001\n- 时长：4s\n- 开场画面：An abandoned ticket booth glowing in a storm.\n- 动作过程：空售票窗亮灯 → 湿车票从缝隙滑出\n- 终点：湿车票滑到人物面前。\n\n### 可复制提示词\n> The ticket booth light switches on and a wet ticket slides through the slot.\n")
    ]);
    const before = await treeDigest(projectRoot);
    runPnpm(repositoryRoot, ["--filter", "@oh-story/dsh", "pack", "--pack-destination", packDirectory]);
    const dshBin = await installDsh(repositoryRoot, installation, dshVersion);
    const tarball = (await readdir(packDirectory)).find((entry) => entry.endsWith(".tgz"));
    if (tarball === undefined) throw new Error("Plugin pack did not create a tarball.");
    // DSH also loads Skills from ~/.agents/skills and prefers them over a plugin's; keep the run on the packed plugin.
    const env = { ...process.env, DEEPSEEK_API_KEY: apiKey, DSH_HOME: dshHome, DSH_AGENTS_HOME: join(temporaryRoot, "agents"), DSH_TELEMETRY_DISABLED: "1" };
    run(process.execPath, [dshBin, "plugin", "--profile", "web", "add", join(packDirectory, tarball)], env);
    await isolateFirstUseWorkspace(dshHome, join(temporaryRoot, "documents"));
    const dsh = await startDshWeb(dshBin, repositoryRoot, env, logs);
    child = dsh.child;
    const origin = dsh.origin;

    const workspace = await rpc<{ readonly workspace: { readonly workspaceId: string } }>(origin, "workspace/create", { request: { path: projectRoot } });
    const session = await rpc<{ readonly sessionId: string }>(origin, "session/create", { request: { workspaceId: workspace.workspace.workspaceId } });
    const models = await modelCatalog(origin);
    const deepseek = models.groups.find((group) => group.id === "deepseek-official");
    // DSH 0.1.7 renamed deepseek-v4-flash to deepseek-flash; a missing id fails instead of testing another model.
    const selectedModel = deepseek?.models.find((candidate) => candidate.id === "deepseek-flash")?.id;
    if (deepseek === undefined || selectedModel === undefined) {
      throw new Error(`DSH did not expose deepseek-official/deepseek-flash: ${JSON.stringify(models.groups.map((group) => ({ id: group.id, models: group.models.map((candidate) => candidate.id) })))}`);
    }
    await rpc(origin, "session/selectModel", { request: { sessionId: session.sessionId, provider: deepseek.id, model: selectedModel } });

    const fromPlugin = (skill: { readonly path?: string } | undefined): boolean => (skill?.path ?? "").replaceAll("\\", "/").includes("/@oh-story/dsh/lib/");
    const skills = await rpc<{ readonly skills: readonly { readonly name: string; readonly path?: string }[] }>(origin, "skills/list", { request: { sessionId: session.sessionId } });
    if (!fromPlugin(skills.skills.find((skill) => skill.name === "story-review"))) throw new Error("story-review was not registered by the packed plugin in the DSH Session.");
    await rpc(origin, "session/prompt", {
      request: {
        requestId: crypto.randomUUID(),
        sessionId: session.sessionId,
        mode: "queue",
        content: [{
          type: "text",
          text: "/story-review lean 审查 正文/第001章_雨夜.md。只输出审稿报告，不修改任何文件；必须通过 oh_story_role 分别调用 story-explorer 和 consistency-checker，并综合两者的证据。"
        }],
        clientTimeZone: "America/Los_Angeles"
      }
    });

    const storyEvents = await waitForFinishedWork(origin, session.sessionId);
    const roleCalls = storyEvents.filter((event) => event.type === "tool/call")
      .map((event) => event.data as { readonly callId?: string; readonly name?: string; readonly arguments?: unknown })
      .filter((data) => data.name === "oh_story_role");
    const roleResults = storyEvents.filter((event) => event.type === "tool/result")
      .map((event) => (event.data as { readonly message?: {
        readonly toolCallId?: string;
        readonly isError?: boolean;
        readonly content?: readonly { readonly type?: string; readonly text?: string }[];
      } }).message);
    const notices = roleNotices(storyEvents);
    const requiredRoles = ["story-explorer", "consistency-checker"];
    let successfulRoles = 0;
    for (const role of requiredRoles) {
      const calls = roleCalls.filter((call) => {
        try {
          const args = typeof call.arguments === "string" ? JSON.parse(call.arguments) as unknown : call.arguments;
          return (args as { readonly role?: unknown } | undefined)?.role === role;
        } catch { return false; }
      });
      if (calls.length === 0) throw new Error(`Real DSH Agent did not call required Role ${role}.`);
      // A started Role succeeded when its later message carries a closing answer; a Role that finished in the call has it there.
      const succeeded = calls.some((call) => call.callId !== undefined && roleResults.some((message) => {
        if (message === undefined || message.toolCallId !== call.callId || message.isError === true) return false;
        const text = (message.content ?? []).map((block) => block.text ?? "").join("\n").trim();
        const name = /^Started Role [\w-]+ as ([\w-]+)\./u.exec(text)?.[1];
        return name === undefined ? text !== "" : notices.some((notice) =>
          notice.startsWith(`Background subagent ${name} finished`) && /Its closing message:\s*\S/u.test(notice));
      }));
      if (!succeeded) throw new Error(`Real DSH Role ${role} has no successful non-empty result.`);
      successfulRoles += 1;
    }
    if (!storyEvents.some((event) => event.type === "assistant/message")) throw new Error("Story review Session has no durable assistant result.");

    const dramaSession = await rpc<{ readonly sessionId: string }>(origin, "session/create", { request: { workspaceId: workspace.workspace.workspaceId } });
    await rpc(origin, "session/selectModel", { request: { sessionId: dramaSession.sessionId, provider: deepseek.id, model: selectedModel } });
    const dramaSkills = await rpc<{ readonly skills: readonly { readonly name: string; readonly path?: string }[] }>(origin, "skills/list", { request: { sessionId: dramaSession.sessionId } });
    if (!fromPlugin(dramaSkills.skills.find((skill) => skill.name === "short-drama-review"))) throw new Error("short-drama-review was not registered by the packed plugin in the DSH Session.");
    await rpc(origin, "session/prompt", {
      request: {
        requestId: crypto.randomUUID(),
        sessionId: dramaSession.sessionId,
        mode: "queue",
        content: [{
          type: "text",
          text: "/short-drama-review story_script 只读审查 creator-first 文档 剧集/EP001/剧本.md。只输出审查结论，不修改文件，不生成审查文件或任何 JSON/JSONL，也不调用生产步骤。"
        }],
        clientTimeZone: "America/Los_Angeles"
      }
    });
    const dramaEvents = await waitForFinishedWork(origin, dramaSession.sessionId);
    if (!dramaEvents.some((event) => event.type === "assistant/message")) throw new Error("Short-drama review Session has no durable assistant result.");
    const after = await treeDigest(projectRoot);
    if (after !== before) throw new Error("Read-only release flows unexpectedly modified the project.");
    const remainingKey = logs.join("").includes(apiKey);
    if (remainingKey) throw new Error("DSH logs exposed the API key.");

    process.stdout.write(`${JSON.stringify({
      ok: true,
      dshVersion,
      provider: deepseek.id,
      model: selectedModel,
      skills: ["story-review", "short-drama-review"],
      roleCalls: roleCalls.length,
      successfulRoles,
      durableSessionEvents: { story: storyEvents.length, drama: dramaEvents.length },
      projectUnchanged: true
    })}\n`);
  } catch (error) {
    // eslint-disable-next-line preserve-caught-error -- The original cause may contain credentials; retain only redacted diagnostics.
    throw new Error(`${redact(String(error))}\nDSH logs:\n${redact(logs.join("").slice(-20_000))}`);
  } finally {
    if (child !== undefined) await stopDshProcess(child);
    if ((await stat(temporaryRoot).catch(() => undefined))?.isDirectory()) await rm(temporaryRoot, { recursive: true, force: true });
  }
}

await main();
