import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createServer as createHttpServer, request as httpRequest, type Server as HttpServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Locator, type Page } from "@playwright/test";

import {
  authorizeDsh,
  dshAuthCookieHeader,
  dshFetch,
  freePort,
  isolateFirstUseWorkspace,
  modelCatalog,
  rpc,
  runPnpm as runPnpmIn,
  sessionEvents,
  stopDshProcess,
  type HistoryEvent,
} from "./native-dsh-helpers.js";
import { roleToolFilter } from "../packages/dsh-plugin/src/role-tool.js";
import {
  CHAT_FLOW,
  CHAT_FLOW_KEY,
  CHAT_RUNNING,
  COMPOSER_SEAT,
  CONVERSATION_CONTENT,
  CONVERSATION_SESSION_ATTRIBUTE,
  CONVERSATION_VARIANT_ATTRIBUTE,
  MODULE_STYLE_PATH_ATTRIBUTE,
  MODULE_STYLE_PLUGIN_ATTRIBUTE,
  ONBOARDING_OVERLAY,
  owned,
  OWNED,
  SESSION_SLOT,
  SIDEBAR_CHAT,
  STEP_PROCESS,
  STEP_PROCESS_CONTENT
} from "../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { defaultLine, loadHosts } from "./dsh-hosts.js";
import { TARBALL_BYTES_BUDGET } from "./dsh-packaging.js";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// An explicit argument wins, so `test:dsh:alpha` / `test:dsh:next` always test the line they name.
const dshVersion = process.argv[2] ?? process.env.DSH_TEST_VERSION ?? defaultLine(await loadHosts(repositoryRoot)).version;
/** ChatFlow may wrap rows in its slot; nested process rows do not belong to the main tail. */
const CHAT_FLOW_ROW_SELECTOR = `:is(${CHAT_FLOW_KEY}, ${CHAT_RUNNING}):not(${STEP_PROCESS_CONTENT} *)`;
/** The scrollport, Composer seat, session slot and transcript column as the workbench bridge tags them. */
const WORKBENCH_SCROLLER = owned(OWNED.scroller);
const WORKBENCH_SESSION_SLOT = owned(OWNED.sessionSlot);

/**
 * The narrow-layout 制作/对话 switch is a group of two pressed-state toggles. The studio toggle
 * controls a plugin element; the conversation toggle controls nothing by id, because DSH's Chat
 * is not the plugin's to relabel — and the plugin leaves DSH's Chat root without tab semantics.
 */
async function compactSwitchContract(page: Page, studio: Locator, chat: Locator): Promise<Record<string, unknown>> {
  const controlled = await studio.getAttribute("aria-controls");
  const studioTarget = controlled === null ? null : page.locator(`[id=${JSON.stringify(controlled)}]`);
  return {
    studioControlsPlugin: studioTarget !== null && await studioTarget.evaluate((element) => element.closest(".oh-story-split-surface") !== null),
    chatControlsNothing: await chat.getAttribute("aria-controls") === null,
    pressed: [await studio.getAttribute("aria-pressed"), await chat.getAttribute("aria-pressed")],
    chatRootUntouched: await page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)[role="tabpanel"]`).count() === 0
  };
}

function compactSwitchHolds(contract: Record<string, unknown>): boolean {
  const pressed = contract.pressed as readonly (string | null)[];
  return contract.studioControlsPlugin === true && contract.chatControlsNothing === true && contract.chatRootUntouched === true
    && pressed.filter((value) => value === "true").length === 1 && pressed.every((value) => value === "true" || value === "false");
}
const demoFramesDirectory = process.env.OH_STORY_DEMO_FRAMES_DIR;
const gameEvidenceDirectory = process.env.OH_STORY_GAME_E2E_DIR;
const dramaEvidenceDirectory = process.env.OH_STORY_DRAMA_E2E_DIR;
const useRealDeepSeek = process.env.OH_STORY_DEMO_USE_REAL_DEEPSEEK === "1";
const browserChannel = process.env.DSH_SMOKE_BROWSER_CHANNEL ?? (process.platform === "win32" ? "msedge" : "chrome");
const storyProjectName = "让你管账号，你高燃混剪炸全网";
const dramaProjectName = "让你管账号";
const storyFixture = join(repositoryRoot, "scripts", "demo-fixtures", "story", storyProjectName);
const dramaFixture = join(repositoryRoot, "scripts", "demo-fixtures", "drama", dramaProjectName);
const generatedGameId = "smoke-game";
/** A second workspace game: project switching, save/restore and layout run against it. */
const altGameId = "smoke-game-alt";
const altGameTitle = "另一个试玩";
const keyframeMediaFixture = join(repositoryRoot, "scripts", "demo-fixtures", "media", "shot-ep001-001-keyframe.png");
const keyframeV2MediaFixture = join(repositoryRoot, "scripts", "demo-fixtures", "media", "shot-ep001-001-keyframe-v2.png");
const videoMediaFixture = join(repositoryRoot, "scripts", "demo-fixtures", "media", "shot-ep001-002-video.mp4");
const storyPrompt = `请只读检查《${storyProjectName}》当前工程，简要概览正文、大纲、设定与追踪状态，不修改任何文件。`;
const dramaPrompt = `请只读检查短剧《${dramaProjectName}》EP001 的 creator-first 五份创作文档，简要概览剧本、视觉设定、分镜、图片提示词与视频提示词，不修改任何文件。`;
const gamePrompt = "请打开 Game Studio，检查当前可试玩版本与设计产物；保留左侧试玩、右侧对话的工作方式。";
const storyReply = `已读取《${storyProjectName}》工程。正文、大纲、设定与追踪文件已就绪。`;
const dramaReply = `已读取《${dramaProjectName}》EP001。creator-first 五份 Markdown 创作文档已就绪，未发现并行 JSON/JSONL 创作真相。`;
const gameReply = "Game Studio 已就绪。左侧可以直接试玩、检查设计并切换游戏项目；右侧继续使用原生对话。";
const videoPrompt = "请打开 Video Studio，确认 smoke-recap 的原片、剪后片与最终成片，并检查运行清单与解说环境。";
const videoReply = "Video Studio 已就绪。左侧可以切换原片、剪后片与最终成片，查看运行清单与环境检查；右侧继续使用原生对话。";
const dramaCreatorFiles = ["剧本.md", "视觉设定.md", "分镜.md", "图片提示词.md", "视频提示词.md"] as const;
const agentMutationPrompt = "AGENT_WRITE_SMOKE：请使用 write 工具创建指定测试文件。";
const agentMutationPath = "设定/角色/_agent-write-smoke.md";
const agentMutationContent = "# Agent 写入验证\n\n这段正文由真实 DSH Agent 工具调用流式写入。\n\n- 文件树自动定位\n- 编辑器同步更新\n";
const agentMutationReply = "测试文件已通过 write 工具创建。";
const plainProjectName = "plain-workspace";
const plainPrompt = "PLAIN_WORKSPACE_SMOKE：确认这是一个没有创作项目的普通 DSH workspace。";
const plainReply = "这是一个普通 workspace，没有创作项目。";
const plainWritePrompt = "PLAIN_WRITE_SMOKE：请使用 write 工具在这个 workspace 中创建小说正文文件。";
const plainWritePath = "正文/第001章_通用会话.md";
const plainWriteContent = "# 通用会话中的第一章\n\n创作文件出现后，工作台才接管这次对话的布局。\n";
const plainWriteReply = "正文文件已创建。";
const gameUpdatePrompt = "GAME_BUILD_UPDATE_SMOKE：请使用 write 工具写入游戏构建版本标记。";
const gameUpdatePath = `game-adaptations/${generatedGameId}/build/app/version.txt`;
const gameUpdateContent = "game-build-update-smoke\n";
const gameUpdateReply = "游戏构建版本标记已更新。";
const videoUpdatePrompt = "VIDEO_BUILD_UPDATE_SMOKE：请保持当前视频并等待本地构建完成。";
const videoUpdatePath = "video-recaps/smoke-recap/work/assembly_manifest.json";
const videoUpdateReply = Array.from({ length: 80 }, (_, index) => `本地视频构建检查 ${String(index + 1)} / 80。`).join("\n");
const todoLayoutPrompt = "TODO_LAYOUT_SMOKE：写入十一条已完成任务。";
const todoLayoutItems = Array.from({ length: 11 }, (_, index) => ({ content: `布局任务 ${String(index + 1)}`, status: "completed" }));
const longReplyPrompt = "LONG_REPLY_SMOKE：请返回一篇很长的答复。";
const longReplyTail = "LONG_REPLY_TAIL_MARKER";
const longReplyContent = [
  "## 下一步最值得做的",
  "",
  ...Array.from({ length: 36 }, (_, index) => `${String(index + 1)}. 长答复行 ${String(index + 1)}：这一行用来把 Chat 尾部推到 Composer 座位下面，验证工作台的留白是否真的把最后一行让了出来。`),
  "",
  longReplyTail
].join("\n");
const existingPlaytestNotes = "# 试玩笔记\n\n第一次结算后，按钮反馈太弱。\n";
const roleReference = "story-setup/references/agent-references/flow-drafting.md";
const roleReferenceExcerpt = "日更批次控制（串行逐章，单轮最多 3 章）";
const roleSmokePrompt = "ROLE_RUNTIME_SMOKE：必须调用 oh_story_role 的 narrative-writer，并返回子角色结果。";
const roleProjectFile = "正文/第001章_军宣新星.md";
const roleProjectExcerpt = "江晨同志，欢迎你加入我们文工团。";
// Every tool the narrative-writer Role lists must resolve on the real Standard preset, so a DSH
// rename cannot shrink the Role unnoticed; only the other platform's shell is absent by design.
const roleChildRequiredTools = roleToolFilter("narrative-writer").allow
  .filter((name) => name !== (process.platform === "win32" ? "bash" : "pwsh") && name !== "apply_patch");
const roleChildPrompt = `ROLE_CHILD_SMOKE：必须先调用 oh_story_bundled_reference 读取 ${roleReference}，再用 read 读取项目里的 ${roleProjectFile}，再回复指定验证文本。`;
const roleChildReply = "ROLE_CHILD_RESULT：narrative-writer 子 Agent 已读取打包参考与项目正文并完成。";
const roleParentReply = "ROLE_PARENT_RESULT：已收到 narrative-writer 子 Agent 结果。";
const productionIntentSmokePrompt = "PRODUCTION_INTENT_SMOKE：必须调用 oh_story_production，聚焦 EP001 的 SHOT-EP001-008 生产目标。";
const productionIntentReply = "PRODUCTION_INTENT_RESULT：生产目标聚焦意图已发送。";
const productionIntentArgs = { action: "focus_target", episode: "剧集/EP001", targetId: "SHOT-EP001-008", section: "shots" } as const;

async function captureDemoFrame(page: Page, workbench: "story" | "drama" | "game" | "video", index: number): Promise<void> {
  if (demoFramesDirectory === undefined) return;
  await mkdir(demoFramesDirectory, { recursive: true });
  await page.waitForTimeout(180);
  await page.screenshot({
    path: join(demoFramesDirectory, `${workbench}-${String(index).padStart(2, "0")}.png`),
    animations: "disabled"
  });
}

async function captureGameEvidence(page: Page, name: string): Promise<void> {
  if (gameEvidenceDirectory === undefined) return;
  await mkdir(gameEvidenceDirectory, { recursive: true });
  const collapse = page.getByRole("button", { name: /^(?:Collapse sidebar|收起侧边栏)$/u }).first();
  if (await collapse.isVisible()) {
    await collapse.click();
    await page.getByRole("button", { name: /^(?:Open sidebar|打开侧边栏)$/u }).first().waitFor({ state: "visible", timeout: 10_000 });
    await page.waitForTimeout(250);
  }
  await page.screenshot({ path: join(gameEvidenceDirectory, `${name}.png`), animations: "disabled" });
}

async function captureDramaEvidence(page: Page, name: string): Promise<void> {
  if (dramaEvidenceDirectory === undefined) return;
  await mkdir(dramaEvidenceDirectory, { recursive: true });
  await page.waitForTimeout(180);
  await page.screenshot({ path: join(dramaEvidenceDirectory, `${name}.png`), animations: "disabled" });
}

async function prepareDemoSurface(page: Page): Promise<void> {
  if (demoFramesDirectory === undefined) return;
  const collapse = page.getByRole("button", { name: /^(?:Collapse sidebar|收起侧边栏)$/u }).first();
  const opened = page.getByRole("button", { name: /^(?:Open sidebar|打开侧边栏)$/u }).first();
  // Every workbench prepares the same surface, so later captures find it collapsed already.
  if (await opened.isVisible()) return;
  await collapse.waitFor({ state: "visible", timeout: 10_000 });
  await collapse.click();
  await opened.waitFor({ state: "visible", timeout: 10_000 });
  await page.waitForTimeout(350);
}

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): void {
  const result = spawnSync(command, args, { cwd: repositoryRoot, env, encoding: "utf8", stdio: "pipe" });
  if (result.status !== 0) throw new Error(`Command failed: ${command} ${args.join(" ")}\n${result.error?.message ?? ""}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`);
}

function runPnpm(args: readonly string[]): void {
  runPnpmIn(repositoryRoot, args);
}

interface MockDeepSeek {
  readonly baseURL: string;
  readonly requests: string[];
  readonly server: HttpServer;
}

type MessagesEvent = { readonly type: string } & Readonly<Record<string, unknown>>;

interface WireMessage {
  readonly role?: string;
  readonly content?: unknown;
}

/**
 * DSH 0.1.7's DeepSeek provider speaks the Anthropic-compatible Messages API
 * (`<base>/v1/messages`), so the fixture streams Messages events rather than
 * chat-completion chunks. Every response is one block: text or a single tool call.
 */
function messagesStream(block: MessagesEvent, deltas: readonly MessagesEvent[], stopReason: "end_turn" | "tool_use"): MessagesEvent[] {
  return [
    { type: "message_start", message: { id: `msg_${crypto.randomUUID()}`, type: "message", role: "assistant", model: "deepseek-fixture", content: [], stop_reason: null, usage: { input_tokens: 12, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: block },
    ...deltas.map((delta) => ({ type: "content_block_delta", index: 0, delta })),
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 20 } },
    { type: "message_stop" }
  ];
}

function messagesText(chunks: readonly string[]): MessagesEvent[] {
  return messagesStream({ type: "text", text: "" }, chunks.map((text) => ({ type: "text_delta", text })), "end_turn");
}

/** Arguments arrive as small JSON deltas so the workbench sees a call before it can run. */
function messagesToolCall(id: string, name: string, args: unknown): MessagesEvent[] {
  const argumentsJson = JSON.stringify(args);
  const chunks = argumentsJson.match(/.{1,14}/gu) ?? [argumentsJson];
  return messagesStream({ type: "tool_use", id, name, input: {} }, chunks.map((json) => ({ type: "input_json_delta", partial_json: json })), "tool_use");
}

function wireBlocks(message: WireMessage): readonly { readonly type?: string }[] {
  return Array.isArray(message.content) ? message.content as readonly { readonly type?: string }[] : [];
}

/** Messages carries tool results as user messages; a prompt is a user message without one. */
function isToolResult(message: WireMessage): boolean {
  return message.role === "user" && wireBlocks(message).some((block) => block.type === "tool_result");
}

async function startMockDeepSeek(): Promise<MockDeepSeek> {
  const requests: string[] = [];
  const server = createHttpServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => { body += chunk.toString("utf8"); });
    request.on("end", async () => {
      if (request.method !== "POST" || !request.url?.endsWith("/v1/messages")) {
        response.writeHead(404).end("not found");
        return;
      }
      let payload: unknown;
      try { payload = JSON.parse(body) as unknown; }
      catch {
        response.writeHead(400, { "content-type": "application/json" }).end('{"error":"invalid json"}');
        return;
      }
      const serialized = JSON.stringify(payload);
      const messages = (payload as { readonly messages?: readonly WireMessage[] }).messages ?? [];
      const lastUserIndex = messages.findLastIndex((message) => message.role === "user" && !isToolResult(message));
      const currentTurn = JSON.stringify(messages.slice(Math.max(lastUserIndex, 0)));
      const gameUpdateTurn = currentTurn.includes(gameUpdatePrompt);
      const videoUpdateTurn = currentTurn.includes(videoUpdatePrompt);
      const plainWriteTurn = currentTurn.includes(plainWritePrompt);
      const mutationTurn = currentTurn.includes(agentMutationPrompt) || gameUpdateTurn || plainWriteTurn;
      const todoLayoutTurn = currentTurn.includes(todoLayoutPrompt);
      const longReplyTurn = currentTurn.includes(longReplyPrompt);
      // Both drama stages that the workbench dispatches stream slowly, so their task cards
      // stay in flight long enough to assert the running-turn controls. Assembly moved to
      // /short-drama-edit in Drama 0.7; leaving it out made that turn settle instantly.
      const productionTurn = currentTurn.includes("/short-drama-produce") || currentTurn.includes("/short-drama-edit");
      const roleParentTurn = currentTurn.includes(roleSmokePrompt);
      const productionIntentTurn = currentTurn.includes(productionIntentSmokePrompt);
      const roleChildTurn = serialized.includes(roleChildPrompt) && !serialized.includes(roleSmokePrompt);
      const hasToolResult = messages.slice(lastUserIndex + 1).some(isToolResult);
      let events: MessagesEvent[];
      if (roleChildTurn) {
        // DSH Web registers the file and shell tools in the preset scope, not globally (#167):
        // the child must still be offered them, and the Role restriction must still hide oh_story_role.
        const offered = ((payload as { readonly tools?: readonly { readonly name?: unknown }[] }).tools ?? [])
          .map((tool) => tool.name).filter((name): name is string => typeof name === "string");
        const missing = roleChildRequiredTools.filter((name) => !offered.includes(name));
        if (missing.length > 0 || offered.includes("oh_story_role")) {
          requests.push(`role-child-tools-mismatch:${JSON.stringify({ missing, offered })}`);
          response.writeHead(422, { "content-type": "application/json" }).end(JSON.stringify({ error: "narrative-writer child was offered the wrong tools", missing, offered }));
          return;
        }
      }
      if (roleChildTurn && !hasToolResult) {
        requests.push("role-child-reference-start");
        events = messagesToolCall("call_oh_story_reference_smoke", "oh_story_bundled_reference", { reference: roleReference });
      } else if (roleChildTurn) {
        // The child's own prompt quotes neither excerpt, so only successful tool results prove the reads.
        const toolResults = JSON.stringify(messages.filter(isToolResult));
        if (!toolResults.includes(roleReferenceExcerpt) || /"is_error":true/u.test(toolResults)) {
          requests.push("role-child-reference-missing-result");
          response.writeHead(422, { "content-type": "application/json" }).end(JSON.stringify({ error: "bundled reference result was not returned to the child", toolResults }));
          return;
        }
        if (!toolResults.includes(roleProjectExcerpt)) {
          requests.push("role-child-read-start");
          events = messagesToolCall("call_oh_story_role_read_smoke", "read", { file_path: roleProjectFile });
        } else {
          requests.push("role-child-read-resume");
          events = messagesText([roleChildReply]);
        }
      } else if ((mutationTurn || todoLayoutTurn || roleParentTurn || productionIntentTurn) && !hasToolResult) {
        const tool = roleParentTurn
          ? { id: "call_oh_story_role_smoke", name: "oh_story_role", args: { role: "narrative-writer", prompt: roleChildPrompt } }
          : productionIntentTurn
            ? { id: "call_oh_story_production_smoke", name: "oh_story_production", args: productionIntentArgs }
          : todoLayoutTurn
            ? { id: "call_todo_layout", name: "todo_write", args: { todos: todoLayoutItems } }
            : gameUpdateTurn
              ? { id: "call_game_build_update_smoke", name: "write", args: { file_path: gameUpdatePath, content: gameUpdateContent } }
            : plainWriteTurn
              ? { id: "call_plain_write_smoke", name: "write", args: { file_path: plainWritePath, content: plainWriteContent } }
              : { id: "call_oh_story_write_smoke", name: "write", args: { file_path: agentMutationPath, content: agentMutationContent } };
        requests.push(roleParentTurn ? "role-parent-start" : productionIntentTurn ? "production-intent" : todoLayoutTurn ? "todo" : gameUpdateTurn ? "game-write" : plainWriteTurn ? "plain-write" : "write");
        events = messagesToolCall(tool.id, tool.name, tool.args);
      } else {
        if (roleParentTurn && !serialized.includes(roleChildReply)) {
          requests.push("role-parent-resume-missing-result");
          response.writeHead(422, { "content-type": "application/json" }).end('{"error":"role child result was not returned to the parent"}');
          return;
        }
        requests.push(roleParentTurn ? "role-parent-resume" : productionTurn ? "production" : "other");
        const content = longReplyTurn
          ? longReplyContent
          : roleParentTurn
          ? roleParentReply
          : productionIntentTurn
            ? productionIntentReply
          : videoUpdateTurn
            ? videoUpdateReply
          : mutationTurn
            ? gameUpdateTurn ? gameUpdateReply : plainWriteTurn ? plainWriteReply : agentMutationReply
            : currentTurn.includes(plainPrompt)
              ? plainReply
            : serialized.includes("Video Studio")
              ? videoReply
            : serialized.includes("Game Studio")
              ? gameReply
              : serialized.includes(storyProjectName) ? storyReply : dramaReply;
        // A long answer arrives as many deltas, so the tail settles after the
        // reader is already parked at the bottom.
        events = messagesText(content.match(/[\s\S]{1,64}/gu) ?? [content]);
      }
      response.writeHead(200, {
        "cache-control": "no-cache",
        "content-type": "text/event-stream",
        connection: "keep-alive"
      });
      response.flushHeaders();
      response.socket?.setNoDelay(true);
      for (const event of events) {
        response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        if (productionTurn || videoUpdateTurn || todoLayoutTurn || (mutationTurn && !hasToolResult)) {
          await new Promise((accept) => setTimeout(accept, productionTurn ? 750 : videoUpdateTurn ? 300 : todoLayoutTurn ? 500 : 180));
        }
      }
      response.end();
    });
  });
  await new Promise<void>((accept, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", accept);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Could not start the local DeepSeek fixture.");
  return { baseURL: `http://127.0.0.1:${String(address.port)}`, requests, server };
}

async function closeServer(server: HttpServer): Promise<void> {
  await new Promise<void>((accept, reject) => server.close((error) => error ? reject(error) : accept()));
}

async function waitForCompletedTurn(origin: string, sessionId: string, afterSeq = -1): Promise<readonly HistoryEvent[]> {
  const timeout = useRealDeepSeek ? 600_000 : 30_000;
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const events = (await sessionEvents(origin, sessionId)).filter((event) => event.seq > afterSeq);
    const end = [...events].reverse().find((event) => event.type === "turn/end");
    if (end !== undefined) {
      const reason = (end.data as { readonly reason?: { readonly kind?: string } }).reason?.kind;
      if (reason !== "completed") {
        throw new Error(`DSH Agent turn ended with ${String(reason)}: ${JSON.stringify({ end: end.data, tail: events.slice(-12).map((event) => ({ seq: event.seq, type: event.type, data: event.data })) })}`);
      }
      if (!events.some((event) => event.type === "assistant/message")) throw new Error("DSH Agent turn has no assistant result.");
      return events;
    }
    await new Promise((accept) => setTimeout(accept, 100));
  }
  throw new Error(`DSH Agent turn did not complete within ${String(timeout / 1_000)} seconds.`);
}

async function prepareSession(origin: string, sessionId: string, prompt: string, title: string): Promise<void> {
  const models = await modelCatalog(origin, dshVersion);
  const deepseek = models.groups.find((group) => group.id === "deepseek-official");
  // DSH 0.1.7 renamed deepseek-v4-flash to deepseek-flash. Fail on a missing id instead of falling
  // back to whatever the catalog lists first, so a catalog change cannot swap the tested model.
  const model = deepseek?.models.find((candidate) => candidate.id === "deepseek-flash")?.id;
  if (deepseek === undefined || model === undefined) {
    throw new Error(`DSH did not expose deepseek-official/deepseek-flash: ${JSON.stringify(models.groups.map((group) => ({ id: group.id, models: group.models.map((candidate) => candidate.id) })))}`);
  }
  await rpc(origin, "session/selectModel", { request: { sessionId, provider: deepseek.id, model } });
  await rpc(origin, "session/prompt", {
    request: {
      requestId: crypto.randomUUID(),
      sessionId,
      mode: "queue",
      content: [{ type: "text", text: prompt }]
    }
  });
  await waitForCompletedTurn(origin, sessionId);
  await rpc(origin, "session/rename", { request: { sessionId, title } });
}

/** Send one request with headers verbatim; fetch silently drops a forged Host. */
async function rawStatus(target: string, headers: Readonly<Record<string, string>>): Promise<number> {
  const url = new URL(target);
  return new Promise<number>((accept, reject) => {
    const call = httpRequest({
      host: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: { host: url.host, ...headers }
    }, (response) => {
      response.resume();
      response.once("end", () => { accept(response.statusCode ?? 0); });
    });
    call.once("error", reject);
    call.end();
  });
}

/** GET over node:http (which, unlike fetch, sends a chosen Host) and return status and headers. */
async function rawGet(target: string, headers: Readonly<Record<string, string>>): Promise<{ readonly status: number; readonly headers: Readonly<Record<string, string | string[] | undefined>> }> {
  const url = new URL(target);
  return new Promise((accept, reject) => {
    const call = httpRequest({
      host: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: { host: url.host, ...headers }
    }, (response) => {
      response.resume();
      response.once("end", () => { accept({ status: response.statusCode ?? 0, headers: response.headers }); });
    });
    call.once("error", reject);
    call.end();
  });
}

async function ensureOpen(summary: ReturnType<Page["locator"]>): Promise<void> {
  const details = summary.locator("..");
  const open = await details.evaluate((element) => (element as HTMLDetailsElement).open);
  if (!open) await summary.click();
}

async function openGroup(page: Page, label: string): Promise<void> {
  const summary = page.locator(".oh-story-file-group > summary").filter({ hasText: new RegExp(`^${label}\\d+$`, "u") }).first();
  await summary.waitFor({ state: "visible", timeout: 10_000 });
  await ensureOpen(summary);
}

async function openFolder(page: Page, label: string): Promise<void> {
  const summary = page.locator(".oh-story-file-folder > summary").filter({ hasText: new RegExp(`^${label}\\d+$`, "u") }).first();
  await summary.waitFor({ state: "visible", timeout: 10_000 });
  await ensureOpen(summary);
}

/** DSH 0.1.2 folds a completed Turn's tool calls behind a turn-process disclosure. */
async function expandTurnProcesses(page: Page): Promise<void> {
  // DSH 0.1.7 also folds a Turn's tool rows into step-process groups whose header sits in a
  // wrapper that is hidden while the group is not grouped.
  const collapsed = page.locator([
    'button[data-turn-process][aria-expanded="false"]',
    `${STEP_PROCESS} > div:not([hidden]) > button[aria-controls][aria-expanded="false"]`
  ].join(", "));
  // Each click re-renders the flow, so re-resolve the first collapsed toggle every round.
  for (let round = 0; round < 32 && await collapsed.count() > 0; round += 1) {
    await collapsed.first().click();
  }
}

async function selectFile(page: Page, path: string): Promise<void> {
  const button = page.locator(`button[data-file-path=${JSON.stringify(path)}]`);
  await button.waitFor({ state: "visible", timeout: 10_000 });
  await button.click();
}

async function workspaceInSidebar(page: Page, workspaceTitle: string): Promise<Locator> {
  const workspaceRow = page.getByRole("treeitem").filter({ hasText: workspaceTitle }).first();
  const open = page.getByRole("button", { name: /^(?:Open sidebar|打开侧边栏)$/u }).first();
  if (!await workspaceRow.isVisible() && await open.isVisible()) {
    try { await open.click({ timeout: 2_000 }); }
    catch (error) {
      // A responsive/sidebar transition can remove the Open button while the
      // click waits for stability. Accept only the already-open destination.
      if (!await workspaceRow.isVisible()) throw error;
    }
  }
  await workspaceRow.waitFor({ state: "visible", timeout: 10_000 });
  if (await workspaceRow.getAttribute("aria-expanded") !== "true") await workspaceRow.click();
  return workspaceRow;
}

async function selectSession(page: Page, workspaceTitle: string, sessionTitle: string): Promise<void> {
  await workspaceInSidebar(page, workspaceTitle);
  const sessionRow = page.getByRole("treeitem").filter({ hasText: sessionTitle }).first();
  await sessionRow.waitFor({ state: "visible", timeout: 10_000 });
  await sessionRow.click();
  // The compact sidebar can close after navigation. Verify the destination in
  // the conversation header instead of requiring its sidebar row to stay visible.
  // DSH 0.1.7 renders the current Session as plain text there, no longer as a button.
  await page.getByRole("navigation", { name: /^(?:Session hierarchy|会话层级)$/u })
    .getByText(sessionTitle, { exact: true })
    .waitFor({ state: "visible", timeout: 10_000 });
}

async function assertChatAnchorContract(
  page: Page,
  chat: Locator,
  scroller: Locator,
  composer: Locator,
  expectedLayout: "wide" | "medium" | "compact"
): Promise<void> {
  await page.waitForFunction((layout) => (
    document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === layout
  ), expectedLayout);
  const anchor = chat.locator(`${CHAT_FLOW_ROW_SELECTOR}:visible`).last();
  let measurement: {
    readonly anchorBox: Awaited<ReturnType<Locator["boundingBox"]>>;
    readonly composerBox: Awaited<ReturnType<Locator["boundingBox"]>>;
    readonly chatBox: Awaited<ReturnType<Locator["boundingBox"]>>;
    readonly scrollPaddingBottom: number;
  } | undefined;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await anchor.evaluate(async (element) => {
      element.scrollIntoView({ block: "end" });
      await new Promise<void>((accept) => { requestAnimationFrame(() => { requestAnimationFrame(() => { accept(); }); }); });
    });
    const [anchorBox, composerBox, chatBox, scrollPaddingBottom] = await Promise.all([
      anchor.boundingBox(), composer.boundingBox(), chat.boundingBox(),
      scroller.evaluate((element) => Number.parseFloat(getComputedStyle(element).scrollPaddingBottom))
    ]);
    measurement = { anchorBox, composerBox, chatBox, scrollPaddingBottom };
    if (anchorBox !== null && composerBox !== null && chatBox !== null
      && anchorBox.y + anchorBox.height <= composerBox.y - 15
      && scrollPaddingBottom >= composerBox.height + 15
      && composerBox.x >= chatBox.x - 1
      && composerBox.x + composerBox.width <= chatBox.x + chatBox.width + 1) return;
  }
  throw new Error(`Chat anchor contract failed in ${expectedLayout} layout: ${JSON.stringify(measurement)}`);
}

async function assertElementFocused(locator: Locator, message: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await locator.evaluate((element) => document.activeElement === element)) return;
    await new Promise<void>((accept) => { setTimeout(accept, 50); });
  }
  throw new Error(message);
}

async function assertTabFocused(
  tab: Locator,
  message: string,
  requireTabIndexZero = false,
  timeoutMs = 3_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const selected = await tab.getAttribute("aria-selected") === "true";
    const tabIndexOk = !requireTabIndexZero || await tab.getAttribute("tabindex") === "0";
    const focused = await tab.evaluate((element) => document.activeElement === element);
    if (selected && tabIndexOk && focused) return;
    await new Promise<void>((accept) => { setTimeout(accept, 50); });
  }
  throw new Error(message);
}

async function main(): Promise<void> {
  const temporaryRoot = await mkdtemp(join(tmpdir(), "oh-story-native-dsh-smoke-"));
  const packDirectory = join(temporaryRoot, "pack");
  const installation = join(temporaryRoot, "dsh");
  const dshHome = join(temporaryRoot, "home");
  const projectsRoot = join(temporaryRoot, "projects");
  const storyRoot = join(projectsRoot, storyProjectName);
  const dramaRoot = join(projectsRoot, dramaProjectName);
  const plainRoot = join(projectsRoot, plainProjectName);
  const origin = `http://127.0.0.1:${String(await freePort())}`;
  const logs: string[] = [];
  let child: ChildProcess | undefined;
  let mockDeepSeek: MockDeepSeek | undefined;
  let firstRunBrowser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    await Promise.all([
      cp(storyFixture, storyRoot, { recursive: true }),
      cp(dramaFixture, dramaRoot, { recursive: true }),
      mkdir(join(plainRoot, "src"), { recursive: true })
    ]);
    // DSH is a general Harness. This workspace holds ordinary work plus an empty
    // creative directory, so the plugin has a place to write into later but nothing
    // to show yet.
    await Promise.all([
      mkdir(join(plainRoot, "正文"), { recursive: true }),
      writeFile(join(plainRoot, "README.md"), "# Plain DSH workspace\n\n没有小说、短剧、游戏或视频项目。\n"),
      writeFile(join(plainRoot, "src", "main.ts"), "export const main = (): string => \"plain\";\n")
    ]);
    const generatedGameRoot = join(storyRoot, "game-adaptations", generatedGameId);
    await Promise.all([
      mkdir(join(generatedGameRoot, "build", "app"), { recursive: true }),
      mkdir(join(generatedGameRoot, "analysis"), { recursive: true }),
      mkdir(join(generatedGameRoot, "concepts"), { recursive: true }),
      mkdir(join(generatedGameRoot, "design"), { recursive: true }),
      mkdir(join(generatedGameRoot, "qa"), { recursive: true })
    ]);
    await Promise.all([
      writeFile(join(generatedGameRoot, "PRODUCT_BRIEF.md"), "# PRODUCT_BRIEF · DSH Game Studio Smoke\n\ntargetFinish: playable-prototype\n\n## 核心体验\n\n让玩家通过一笔真实交易理解选择的代价。\n"),
      writeFile(join(generatedGameRoot, "analysis", "SOURCE_BIBLE.md"), "# 原著依据\n\n- 主角必须在春日清晨进入清河县。\n- 账簿是所有分支共同出现的关键物件。\n"),
      writeFile(join(generatedGameRoot, "concepts", "CONCEPT.md"), "# 游戏概念\n\n玩家在一次交易中选择信誉、金钱或人情，并立即看到后果。\n"),
      writeFile(join(generatedGameRoot, "design", "GAME_DESIGN.md"), "# 玩法设计\n\n## 核心循环\n\n观察线索 → 做出选择 → 记录得失 → 回到街市。\n"),
      writeFile(join(generatedGameRoot, "design", "ART_DIRECTION.md"), "# 美术方向\n\n纸本账簿、春日街市与克制的水墨色彩。\n"),
      writeFile(join(generatedGameRoot, "build", "BUILD_BRIEF.md"), "# 试玩构建说明\n\n本轮验证一次交易、即时反馈与返回街市的完整循环。\n"),
      writeFile(join(generatedGameRoot, "_progress.md"), "# Progress\n\n- playable: complete\n"),
      writeFile(join(generatedGameRoot, "PLAYTEST_NOTES.md"), existingPlaytestNotes),
      // Expose an actionable button only after its input listener is attached;
      // a streamed HTML response can make it visible before the script arrives.
      writeFile(join(generatedGameRoot, "build", "app", "index.html"), "<!doctype html><html lang=zh-CN><meta charset=utf-8><title>DSH Game Smoke</title><button id=play disabled>试玩成功</button><script>document.body.dataset.fixtureInstance=String(Math.random());document.body.dataset.clicks='0';const play=document.querySelector('#play');play.addEventListener('click',event=>{document.body.dataset.clicks=String(Number(document.body.dataset.clicks)+1);event.currentTarget.textContent='输入已验证'});play.disabled=false</script></html>"),
      writeFile(join(generatedGameRoot, "qa", "verification.json"), `${JSON.stringify({
        schemaVersion: 3,
        status: "PASS",
        completeRun: { id: "dsh-game-studio-smoke" },
        checks: { launch: "PASS", render: "PASS", input: "PASS", coreLoop: "PASS", outcome: "PASS", restart: "PASS" },
        limitations: []
      }, null, 2)}\n`)
    ]);
    // Saves through the sandboxed preview's localStorage, as a real game's quick-save does.
    const altGameRoot = join(storyRoot, "game-adaptations", altGameId);
    await mkdir(join(altGameRoot, "build", "app"), { recursive: true });
    await Promise.all([
      writeFile(join(altGameRoot, "PRODUCT_BRIEF.md"), `# PRODUCT_BRIEF · ${altGameTitle}\n\n用于切换项目与存读档的第二个试玩构建。\n`),
      writeFile(join(altGameRoot, "build", "app", "index.html"), "<!doctype html><html lang=zh-CN><meta charset=utf-8><title>Alt Game Smoke</title><button id=start disabled>开始游戏</button><p id=text hidden></p><button id=save>快存</button><button id=load>快读</button><script>const scenes=['第一幕','第二幕','第三幕','第四幕'];const text=document.querySelector('#text');let scene=0;const show=()=>{text.textContent=scenes[Math.min(scene,scenes.length-1)]};const start=document.querySelector('#start');start.addEventListener('click',()=>{start.hidden=true;text.hidden=false;show()});text.addEventListener('click',()=>{scene+=1;show()});document.querySelector('#save').addEventListener('click',()=>{localStorage.setItem('smoke-alt-save',String(scene))});document.querySelector('#load').addEventListener('click',()=>{scene=Number(localStorage.getItem('smoke-alt-save')??'0');show()});start.disabled=false</script></html>")
    ]);
    const videoProjectRoot = join(storyRoot, "video-recaps", "smoke-recap");
    const alternateVideoProjectRoot = join(storyRoot, "video-recaps", "smoke-recap-alt");
    await Promise.all([
      mkdir(join(videoProjectRoot, "sources"), { recursive: true }),
      mkdir(join(videoProjectRoot, "work"), { recursive: true }),
      mkdir(join(videoProjectRoot, "outputs"), { recursive: true }),
      mkdir(join(alternateVideoProjectRoot, "sources"), { recursive: true }),
      mkdir(join(alternateVideoProjectRoot, "work"), { recursive: true })
    ]);
    await Promise.all([
      cp(videoMediaFixture, join(videoProjectRoot, "sources", "source.mp4")),
      cp(videoMediaFixture, join(videoProjectRoot, "work", "edited_source.mp4")),
      cp(videoMediaFixture, join(videoProjectRoot, "outputs", "recap_smoke.mp4")),
      cp(videoMediaFixture, join(videoProjectRoot, "outputs", "recap_smoke_v2.mp4")),
      writeFile(join(videoProjectRoot, "project.json"), `${JSON.stringify({ title: "DSH Video Recap Smoke" }, null, 2)}\n`),
      writeFile(join(videoProjectRoot, "work", "recap_run_manifest.json"), `${JSON.stringify({
        source_video: "video-recaps/smoke-recap/sources/source.mp4",
        settings: { edit_mode: "cut" }
      }, null, 2)}\n`),
      writeFile(join(videoProjectRoot, "work", "clip_plan.json"), `${JSON.stringify({ clips: [{ source_start: 0, source_end: 5 }] }, null, 2)}\n`),
      writeFile(join(videoProjectRoot, "work", "clip_plan_validated.json"), `${JSON.stringify({ clips: [{
        clip_id: "clip-001", source_start: 2, source_end: 4, output_start: 0, output_end: 2, duration: 2, frame_count: 50
      }] }, null, 2)}\n`),
      writeFile(join(videoProjectRoot, "work", "narration.json"), `${JSON.stringify([{
        start: 0, end: 2, narration: "视频工作台烟测", pause_after_ms: 250, overlaps_speech: false, emotion: "平静"
      }], null, 2)}\n`),
      writeFile(join(videoProjectRoot, "work", "recap_story_plan.json"), `${JSON.stringify({
        schema_version: 1,
        director_intent: {
          viewer_promise: "两秒看懂一次选择为什么改变结局",
          pov: "跟随做出选择的人",
          dramatic_question: "他会为这个决定付出什么？",
          emotional_start: "犹豫",
          emotional_end: "确认",
          ending_aftertaste: "选择留下回响"
        },
        hypotheses: [{ id: "h1", spine: "从犹豫到承担选择的后果", hook: "一个决定改写了结局", payoff: "回看决定时理解代价" }],
        chosen_hypothesis: "h1"
      }, null, 2)}\n`),
      writeFile(join(videoProjectRoot, "work", "subtitles.srt"), "1\n00:00:00,000 --> 00:00:02,000\n视频工作台烟测\n"),
      writeFile(join(videoProjectRoot, "work", "production_reference.json"), `${JSON.stringify({ profile: { provenance: "measured" }, methods: [] }, null, 2)}\n`),
      writeFile(join(videoProjectRoot, "work", "assembly_manifest.json"), `${JSON.stringify({ final_output: "video-recaps/smoke-recap/outputs/recap_smoke.mp4" }, null, 2)}\n`),
      cp(videoMediaFixture, join(alternateVideoProjectRoot, "sources", "source.mp4")),
      writeFile(join(alternateVideoProjectRoot, "project.json"), `${JSON.stringify({ title: "DSH Video Alternate Smoke" }, null, 2)}\n`),
      writeFile(join(alternateVideoProjectRoot, "work", "recap_run_manifest.json"), `${JSON.stringify({
        source_video: "video-recaps/smoke-recap-alt/sources/source.mp4", settings: { edit_mode: "full" }
      }, null, 2)}\n`),
      writeFile(join(alternateVideoProjectRoot, "work", "narration.json"), `${JSON.stringify([{
        start: 0, end: 1, narration: "另一个项目的解说。", pause_after_ms: 120, emotion: "克制"
      }], null, 2)}\n`),
      writeFile(join(alternateVideoProjectRoot, "work", "recap_story_plan.json"), `${JSON.stringify({
        director_intent: { viewer_promise: "看懂另一种选择", dramatic_question: "如果不回头呢？", ending_aftertaste: "答案留给观众" }
      }, null, 2)}\n`)
    ]);

    const secondEpisode = join(dramaRoot, "剧集", "EP002");
    await cp(join(dramaRoot, "剧集", "EP001"), secondEpisode, { recursive: true });
    await Promise.all(dramaCreatorFiles.map(async (name) => {
      const path = join(secondEpisode, name);
      const source = await readFile(path, "utf8");
      await writeFile(path, source.replaceAll("EP001", "EP002").replaceAll("四个号，四个粉", "百万倒计时"));
    }));
    let archivePath = process.env.OH_STORY_PACKED_TARBALL;
    if (archivePath === undefined || archivePath === "") {
      runPnpm(["--filter", "@oh-story/dsh", "pack", "--pack-destination", packDirectory]);
      const tarball = (await readdir(packDirectory)).find((entry) => entry.endsWith(".tgz"));
      if (tarball === undefined) throw new Error("Plugin pack did not create a tarball.");
      archivePath = join(packDirectory, tarball);
    }
    await mkdir(installation, { recursive: true });
    await writeFile(join(installation, "package.json"), `${JSON.stringify({ private: true, dependencies: { "@deepseek-ai/dsh": dshVersion } }, null, 2)}\n`);
    await writeFile(join(installation, "pnpm-workspace.yaml"), [
      "packages:", "  - .", "nodeLinker: hoisted", "minimumReleaseAge: 0", "allowBuilds:",
      "  '@deepseek-ai/dsh-subprocess-local': true", "  '@google/genai': false", "  koffi: true",
      "  node-addon-require-builtin: false", "  node-pty: true", "  protobufjs: false", ""
    ].join("\n"));
    try { runPnpm(["--dir", installation, "install", "--offline"]); }
    catch { runPnpm(["--dir", installation, "install"]); }
    const dshBin = join(installation, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
    const archive = spawnSync("tar", ["-tzf", archivePath], { cwd: repositoryRoot, encoding: "utf8", stdio: "pipe" });
    if (archive.status !== 0) throw new Error(`Could not inspect plugin tarball:\n${archive.stderr}`);
    const entries = new Set(archive.stdout.split(/\r?\n/u).filter((entry) => entry !== ""));
    const tarballBytes = (await stat(archivePath)).size;
    if (tarballBytes > TARBALL_BYTES_BUDGET) {
      throw new Error(`Plugin tarball is ${String(tarballBytes)} bytes, over the ${String(TARBALL_BYTES_BUDGET)}-byte budget; exclude non-runtime files before raising it.`);
    }
    for (const required of [
      "package/LICENSE", "package/README.md", "package/cordis.patch.yml", "package/package.json",
      "package/icon.svg", "package/locale/en.json", "package/locale/zh.json",
      "package/lib/index.js", "package/lib/client.js", "package/lib/workbench.css", "package/lib/oh-story/manifest.json", "package/lib/drama/manifest.json",
      "package/lib/novel-to-game/manifest.json",
      "package/lib/video-recap/manifest.json",
      "package/lib/oh-story/skills/story-setup/references/agent-references/flow-drafting.md",
      "package/lib/oh-story/skills/story-setup/references/agent-references/flow-opening-plan.md",
      "package/lib/oh-story/skills/story-setup/references/agent-references/deslop-guide.md",
      "package/lib/drama/skills/short-drama/references/creator-documents.md",
      "package/lib/drama/skills/short-drama-breakdown/references/reconstruct.md",
      "package/lib/drama/skills/short-drama-storyboard/references/keyframe-craft.md",
      "package/lib/drama/skills/short-drama-produce/references/builtin-providers.md",
      "package/lib/novel-to-game/skills/novel-to-game/SKILL.md",
      "package/lib/novel-to-game/skills/game-qa/references/qa-contract.md",
      "package/lib/video-recap/skills/video-recap/references/long-form.md",
      "package/lib/video-recap/skills/video-recap/scripts/probe.py",
      "package/lib/video-recap/skills/video-recap/scripts/plan.py",
      "package/lib/video-recap/skills/video-recap/scripts/render.py",
      "package/lib/video-recap/skills/video-recap/scripts/check.py",
      "package/lib/video-recap/skills/video-reference/scripts/analyze_reference.py"
    ]) {
      if (!entries.has(required)) throw new Error(`Plugin tarball is missing ${required}.`);
    }
    const rootDocs = [...entries].filter((entry) => /^package\/lib\/(?:oh-story|drama|novel-to-game|video-recap)\/(?:CHANGELOG|HISTORY|README)[^/]*\.md$/iu.test(entry));
    if (rootDocs.length > 0) throw new Error(`Plugin tarball still bundles upstream root documents: ${rootDocs.join(", ")}`);
    // NovelToGame 0.7.0's example is a ~100 MB interactive film; upstream examples are not bundled.
    const bundledExamples = [...entries].filter((entry) => entry.startsWith("package/lib/novel-to-game/examples/"));
    if (bundledExamples.length > 0) throw new Error(`Plugin tarball still bundles NovelToGame examples: ${bundledExamples.slice(0, 3).join(", ")}`);
    for (const entry of entries) {
      // Only the plugin's own source and tests are forbidden. Bundled upstream knowledge
      // legitimately carries a src/ tree — short-drama-edit ships the optional Remotion
      // subtitle overlay that way.
      if (/^package\/(?:src|tests)\//u.test(entry)
        || /(?:^|\/)__pycache__(?:\/|$)/u.test(entry)
        || /\.pyc$/u.test(entry)
        || /(?:^|\/)\.DS_Store$/u.test(entry)
        || /(?:^|\/)\.omc(?:\/|$)/u.test(entry)
        || /copy-path-safety\.(?:py|js)$/u.test(entry)
        || /dashboard_server\.py$/u.test(entry)
        || /drama\/skills\/short-drama\/scripts\/creator_views\.py$/u.test(entry)
        || /video-recap\/skills\/video-recap\/(?:scripts\/dashboard\.py|assets\/dashboard\.html|scripts\/dashboard_[a-z]+\.py|scripts\/dashboard\/|assets\/dashboard\/)/u.test(entry)
        || /drama\/skills\/short-drama\/references\/lifecycle-commands\.md$/u.test(entry)) {
        throw new Error(`Plugin tarball retained forbidden content: ${entry}`);
      }
    }
    const realApiKey = useRealDeepSeek ? process.env.DEEPSEEK_API_KEY : undefined;
    if (useRealDeepSeek && realApiKey === undefined) {
      throw new Error("Real demo capture requires DEEPSEEK_API_KEY.");
    }
    if (!useRealDeepSeek) mockDeepSeek = await startMockDeepSeek();
    const env = {
      ...process.env,
      COREPACK_ENABLE_PROJECT_SPEC: "0",
      DSH_HOME: dshHome,
      // DSH also loads Skills from ~/.agents/skills and prefers them over a plugin's. An author who
      // installed Oh Story for another agent would otherwise satisfy (or break) the catalog checks.
      DSH_AGENTS_HOME: join(temporaryRoot, "agents"),
      DSH_TELEMETRY_DISABLED: "1",
      DEEPSEEK_API_KEY: realApiKey ?? "oh-story-local-fixture",
      // DSH 0.1.7 talks to DeepSeek's Anthropic-compatible Messages root, not the API root.
      DEEPSEEK_BASE_URL: mockDeepSeek?.baseURL ?? "https://api.deepseek.com/anthropic"
    };
    run(process.execPath, [dshBin, "plugin", "--profile", "web", "add", archivePath], env);
    await isolateFirstUseWorkspace(dshHome, join(temporaryRoot, "documents"));
    const port = new URL(origin).port;
    child = spawn(process.execPath, [dshBin, "web", "--no-open", "--port", port], {
      cwd: repositoryRoot, env, stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout?.on("data", (chunk: Buffer) => logs.push(chunk.toString("utf8")));
    child.stderr?.on("data", (chunk: Buffer) => logs.push(chunk.toString("utf8")));
    const dshTokenUrl = await authorizeDsh(origin, logs);

    // A real first launch has no workspace or Session. Previously all browser
    // coverage started after fixture Sessions existed and missed this surface.
    firstRunBrowser = await chromium.launch({ channel: browserChannel, headless: true });
    const firstRunContext = await firstRunBrowser.newContext({ viewport: { width: 1_440, height: 900 } });
    const firstRunPage = await firstRunContext.newPage();
    const firstRunErrors: string[] = [];
    firstRunPage.on("pageerror", (error) => firstRunErrors.push(error.message));
    await firstRunPage.goto(dshTokenUrl, { waitUntil: "networkidle" });
    // The fresh Host always shows this notice, but its settings arrive after
    // the page loads. Wait for it instead of skipping a not-yet-mounted dialog.
    await firstRunPage.getByRole("button", { name: /^(?:Continue|继续)$/u }).click({ timeout: 20_000 });
    await firstRunPage.getByRole("dialog").waitFor({ state: "detached", timeout: 10_000 });
    const welcome = firstRunPage.getByRole("region", { name: "Oh Story 使用引导" });
    await welcome.waitFor({ state: "visible", timeout: 20_000 });
    const apiPrefix = "api/oh-story";
    // DSH 0.2.3-alpha.4+ installs the registration's meta().stylesheets as <style data-plugin data-path>,
    // and the client then drops the index-injected link; 0.2.2-rc.5 ignores meta and keeps the link.
    const metaStylesheets = !dshVersion.startsWith("0.2.2-");
    const installedStyle = firstRunPage.locator(`style[${MODULE_STYLE_PLUGIN_ATTRIBUTE}="@oh-story/dsh"][${MODULE_STYLE_PATH_ATTRIBUTE}="workbench.css"]`);
    const workbenchLink = firstRunPage.locator("link#oh-story-workbench-css");
    if (metaStylesheets) {
      const styleLength = await installedStyle.evaluate((element) => element.textContent.length, undefined, { timeout: 10_000 });
      if (styleLength < 10_000 || await workbenchLink.count() !== 0) {
        throw new Error(`Expected the renderer-installed workbench <style> and no link, found ${String(styleLength)} chars and ${String(await workbenchLink.count())} link(s).`);
      }
    } else {
      const workbenchStylesheetHref = await workbenchLink.getAttribute("href");
      if (workbenchStylesheetHref === null || !workbenchStylesheetHref.includes(`${apiPrefix}/workbench.css`) || await installedStyle.count() !== 0) {
        throw new Error(`Expected static workbench stylesheet link (${apiPrefix}/workbench.css) in head, found: ${String(workbenchStylesheetHref)}`);
      }
    }
    const stylesheetResponse = await dshFetch(`${origin}/${apiPrefix}/workbench.css`);
    if (!stylesheetResponse.ok || !(stylesheetResponse.headers.get("content-type") ?? "").includes("text/css")) {
      throw new Error(`Expected /${apiPrefix}/workbench.css to return text/css, got ${String(stylesheetResponse.status)} (${String(stylesheetResponse.headers.get("content-type"))}).`);
    }
    const welcomeText = await welcome.innerText();
    if (!welcomeText.includes("Oh Story 创作工作台") || !welcomeText.includes("Minimal") || welcomeText.includes("Oh Story 已加载")) {
      throw new Error(`First launch did not state the workbench and skill-preset boundary honestly: ${welcomeText}`);
    }
    await welcome.getByRole("button", { name: "关闭欢迎引导", exact: true }).waitFor({ state: "visible", timeout: 5_000 });
    // Check compact layout on a separate page so resizing does not switch the
    // desktop page's sidebar into a drawer while fixture Sessions arrive.
    const compactFirstRunPage = await firstRunPage.context().newPage();
    await compactFirstRunPage.setViewportSize({ width: 500, height: 900 });
    await compactFirstRunPage.goto(dshTokenUrl, { waitUntil: "networkidle" });
    const compactWelcome = compactFirstRunPage.getByRole("region", { name: "Oh Story 使用引导" });
    await compactWelcome.waitFor({ state: "visible", timeout: 20_000 });
    const bounds = await compactWelcome.boundingBox();
    if (bounds === null || bounds.width <= 0 || bounds.x < 0 || bounds.x + bounds.width > 500) {
      throw new Error("First-launch guide overflowed the compact viewport.");
    }
    await compactFirstRunPage.close();
    // No game example ships with the plugin, so the guide offers none.
    if (await welcome.getByRole("button", { name: /内置示例/u }).count() !== 0) {
      throw new Error("The first-launch guide still offers a bundled game example.");
    }
    await welcome.waitFor({ state: "visible", timeout: 10_000 });


    const storyWorkspace = await rpc<{ readonly workspace: { readonly workspaceId: string; readonly title: string } }>(origin, "workspace/create", { request: { path: storyRoot } });
    const dramaWorkspace = await rpc<{ readonly workspace: { readonly workspaceId: string; readonly title: string } }>(origin, "workspace/create", { request: { path: dramaRoot } });
    const plainWorkspace = await rpc<{ readonly workspace: { readonly workspaceId: string; readonly title: string } }>(origin, "workspace/create", { request: { path: plainRoot } });
    const storySession = await rpc<{ readonly sessionId: string }>(origin, "session/create", { request: { workspaceId: storyWorkspace.workspace.workspaceId } });
    const gameSession = await rpc<{ readonly sessionId: string }>(origin, "session/create", { request: { workspaceId: storyWorkspace.workspace.workspaceId } });
    // The Video Studio demo needs its own conversation beside the preview. The
    // correctness pass reaches the same workbench from the game session, and the
    // packaged run has too little timing headroom to carry a session it never asserts on.
    const videoSession = demoFramesDirectory === undefined
      ? undefined
      : await rpc<{ readonly sessionId: string }>(origin, "session/create", { request: { workspaceId: storyWorkspace.workspace.workspaceId } });
    const dramaSession = await rpc<{ readonly sessionId: string }>(origin, "session/create", { request: { workspaceId: dramaWorkspace.workspace.workspaceId } });
    const plainSession = await rpc<{ readonly sessionId: string }>(origin, "session/create", { request: { workspaceId: plainWorkspace.workspace.workspaceId } });
    const catalog = await rpc<{ readonly skills: readonly { readonly name: string; readonly path?: string }[] }>(origin, "skills/list", { request: { sessionId: storySession.sessionId } });
    const ohStorySkills = catalog.skills.filter((skill) => skill.name === "story" || skill.name.startsWith("story-") || skill.name === "browser-cdp");
    const dramaSkills = catalog.skills.filter((skill) => skill.name === "short-drama" || skill.name.startsWith("short-drama-"));
    const gameSkills = catalog.skills.filter((skill) => [
      "novel-to-game", "novel-game-analyze", "game-design", "game-build", "game-qa"
    ].includes(skill.name));
    const videoSkills = catalog.skills.filter((skill) => [
      "video-recap", "video-reference"
    ].includes(skill.name));
    if (ohStorySkills.length !== 14) throw new Error(`Expected 14 Oh Story Skills, found ${String(ohStorySkills.length)}.`);
    if (dramaSkills.length !== 12) throw new Error(`Expected 12 Drama Skills, found ${String(dramaSkills.length)}.`);
    if (gameSkills.length !== 5) throw new Error(`Expected 5 NovelToGame Skills, found ${String(gameSkills.length)}.`);
    if (JSON.stringify(videoSkills.map((skill) => skill.name).sort()) !== JSON.stringify(["video-recap", "video-reference"])) {
      throw new Error(`Expected video-recap 0.7.0's two user-invocable entries, found ${videoSkills.map((skill) => skill.name).join(", ")}.`);
    }
    // Names alone cannot tell the plugin's bridged Skills from same-named copies found elsewhere.
    const foreignSkills = [...ohStorySkills, ...dramaSkills, ...gameSkills, ...videoSkills]
      .filter((skill) => !(skill.path ?? "").replaceAll("\\", "/").includes("/@oh-story/dsh/lib/"));
    if (foreignSkills.length > 0) {
      throw new Error(`Skills did not come from the installed plugin: ${JSON.stringify(foreignSkills.map((skill) => ({ name: skill.name, path: skill.path })))}`);
    }
    const storySessionTitle = `小说 · ${storyProjectName}`;
    const gameSessionTitle = "游戏 · Live Game Lab";
    const videoSessionTitle = "视频 · Recap Lab";
    const dramaSessionTitle = `短剧 · ${dramaProjectName}`;
    const plainSessionTitle = "通用 · Plain Workspace";
    await prepareSession(origin, storySession.sessionId, storyPrompt, storySessionTitle);
    await prepareSession(origin, gameSession.sessionId, gamePrompt, gameSessionTitle);
    if (videoSession !== undefined) await prepareSession(origin, videoSession.sessionId, videoPrompt, videoSessionTitle);
    await prepareSession(origin, dramaSession.sessionId, dramaPrompt, dramaSessionTitle);
    await prepareSession(origin, plainSession.sessionId, plainPrompt, plainSessionTitle);

    // Reuse the fixture Session to test the transition without reloading or
    // leaving extra workspaces and Sessions in the rest of the smoke run.
    try {
      await selectSession(firstRunPage, storyWorkspace.workspace.title, storySessionTitle);
    } catch (error) {
      throw new Error(`First-launch navigation failed: ${String(error)}\nBrowser errors: ${JSON.stringify(firstRunErrors)}\n${await firstRunPage.locator("body").ariaSnapshot()}`, { cause: error });
    }
    await firstRunPage.getByRole("tablist", { name: "创作工作台" }).waitFor({ state: "visible", timeout: 20_000 });
    await welcome.waitFor({ state: "detached", timeout: 10_000 });
    // DSH 0.1.7 opens a fresh home straight into a blank Session in its default workspace, so the
    // guide belongs to that blank state: it returns with that Session and retires once it starts.
    if (!useRealDeepSeek) {
      const profilePatchPath = join(dshHome, "profiles", "web", "cordis.patch.yml");
      // New Session may retain earlier blank Sessions. Bind the assertion to the
      // guide's currently selected conversation and its default-workspace directory.
      await firstRunPage.getByRole("treeitem").filter({ hasText: /^(?:Default workspace|默认工作区)/u }).first().hover();
      await firstRunPage.getByRole("button", { name: /^(?:New session in Default workspace|在“默认工作区”中新建会话)$/u }).click();
      await welcome.waitFor({ state: "visible", timeout: 10_000 });
      const selectedSessionId = await welcome.evaluate((guide, [content, attribute]) =>
        guide.closest(content)?.getAttribute(attribute), [CONVERSATION_CONTENT, CONVERSATION_SESSION_ATTRIBUTE] as const);
      const firstRunSessions = await rpc<{ readonly items: readonly { readonly sessionId: string; readonly blank: boolean; readonly cwd?: string }[] }>(origin, "session/list", { _request: {} });
      const selectedSession = firstRunSessions.items.find((item) => item.sessionId === selectedSessionId);
      const defaultWorkspacePath = await realpath(join(temporaryRoot, "documents", "deepseek-harness", "default-workspace"));
      if (selectedSession?.blank !== true || selectedSession.cwd === undefined || await realpath(selectedSession.cwd) !== defaultWorkspacePath) {
        throw new Error(`Expected the guide's selected blank Session in the default workspace: ${JSON.stringify({ selectedSessionId, selectedSession, defaultWorkspacePath })}`);
      }

      // Dismissing the welcome guide persists welcomeGuide: false to the profile patch,
      // keeps blank Sessions clean across reloads, and leaves creative project workbenches intact.
      await welcome.getByRole("button", { name: "关闭欢迎引导", exact: true }).click();
      await welcome.waitFor({ state: "detached", timeout: 10_000 });
      let disabledPatch = "";
      for (let attempt = 0; attempt < 50; attempt += 1) {
        disabledPatch = await readFile(profilePatchPath, "utf8").catch(() => "");
        if (/welcomeGuide:\s*false\b/u.test(disabledPatch)) break;
        await new Promise((resolve) => { setTimeout(resolve, 100); });
      }
      if (!/welcomeGuide:\s*false\b/u.test(disabledPatch)) {
        throw new Error(`Expected welcomeGuide: false in ${profilePatchPath}, found:\n${disabledPatch}`);
      }
      await firstRunPage.reload({ waitUntil: "networkidle" });
      await firstRunPage.locator(CONVERSATION_CONTENT).first().waitFor({ state: "visible", timeout: 20_000 });
      if (await welcome.count() !== 0) {
        throw new Error("Welcome guide reappeared on a blank Session after welcomeGuide was disabled and the page reloaded.");
      }
      await selectSession(firstRunPage, storyWorkspace.workspace.title, storySessionTitle);
      await firstRunPage.getByRole("tablist", { name: "创作工作台" }).waitFor({ state: "visible", timeout: 20_000 });

      // Re-enabling from Sidebar -> Plugins -> @oh-story/dsh updates the profile patch and restores blank-Session guidance.
      const openSidebar = firstRunPage.getByRole("button", { name: /^(?:Open sidebar|打开侧边栏)$/u }).first();
      if (await openSidebar.isVisible()) await openSidebar.click();
      await firstRunPage.getByRole("button", { name: /^(?:Plugins|插件)$/u }).first().click();
      const pluginCardButton = firstRunPage.locator('[data-plugin-package="@oh-story/dsh"] button').first();
      await pluginCardButton.waitFor({ state: "visible", timeout: 20_000 });
      // The card title comes from the package's locale/<lang>.json meta, not the npm name.
      const pluginCardText = await firstRunPage.locator('[data-plugin-package="@oh-story/dsh"]').first().innerText();
      if (!/Oh Story (?:创作工作台|creative workbenches)/u.test(pluginCardText)) {
        throw new Error(`Plugins card does not show the locale display title: ${JSON.stringify(pluginCardText.slice(0, 200))}`);
      }
      await pluginCardButton.click();
      const welcomeSwitch = firstRunPage.locator('[data-plugin-detail="@oh-story/dsh"] [data-plugin-config]')
        .getByRole("switch", { name: "空白会话欢迎引导" });
      await welcomeSwitch.waitFor({ state: "visible", timeout: 10_000 });
      if (await welcomeSwitch.getAttribute("aria-checked") !== "false") {
        throw new Error("Expected @oh-story/dsh plugin config switch to reflect welcomeGuide: false.");
      }
      await welcomeSwitch.click();
      await firstRunPage.waitForFunction(
        () => document.querySelector('[data-plugin-detail="@oh-story/dsh"] [data-plugin-config] [role="switch"]:not([disabled])[aria-checked="true"]') !== null,
        undefined,
        { timeout: 10_000 }
      );
      const reenabledPatch = await readFile(profilePatchPath, "utf8");
      if (/welcomeGuide:\s*false\b/u.test(reenabledPatch)) {
        throw new Error(`Expected welcomeGuide to be re-enabled in ${profilePatchPath}, found:\n${reenabledPatch}`);
      }

      await firstRunPage.getByRole("treeitem").filter({ hasText: /^(?:Default workspace|默认工作区)/u }).first().hover();
      await firstRunPage.getByRole("button", { name: /^(?:New session in Default workspace|在“默认工作区”中新建会话)$/u }).click();
      await welcome.waitFor({ state: "visible", timeout: 10_000 });
      const reenabledSessionId = await welcome.evaluate((guide, [content, attribute]) =>
        guide.closest(content)?.getAttribute(attribute), [CONVERSATION_CONTENT, CONVERSATION_SESSION_ATTRIBUTE] as const);
      if (reenabledSessionId === null || reenabledSessionId === undefined) {
        throw new Error("Expected a Session id on the re-enabled blank Session's Conversation.");
      }
      await prepareSession(origin, reenabledSessionId, "你好", "通用 · 首次启动");
      await welcome.waitFor({ state: "detached", timeout: 10_000 });
    }
    await selectSession(firstRunPage, dramaWorkspace.workspace.title, dramaSessionTitle);
    await firstRunPage.getByRole("tablist", { name: "创作工作台" }).getByRole("tab", { name: "短剧", exact: true }).click();
    const firstRunDramaViews = firstRunPage.getByRole("tablist", { name: "短剧工作区" });
    const firstRunProductionTabs = firstRunPage.getByRole("tablist", { name: "短剧生产视图" });
    await firstRunProductionTabs.waitFor({ state: "visible", timeout: 10_000 });
    if (await firstRunDramaViews.getByRole("tab", { name: "制作", exact: true }).getAttribute("aria-selected") !== "true"
      || await firstRunProductionTabs.getByRole("tab", { name: "画布", exact: true }).getAttribute("aria-selected") !== "true"
      || await firstRunPage.getByRole("button", { name: "展开项目文稿", exact: true }).getAttribute("aria-expanded") !== "false"
      || await firstRunPage.getByRole("button", { name: "展开原生 Chat", exact: true }).getAttribute("aria-expanded") !== "false"
      || await firstRunPage.locator(".oh-story-canvas article").count() < 12
      || await firstRunPage.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`).count() !== 1) {
      throw new Error("A drama Session without Agent UI intent did not default to canvas with files and native Chat collapsed.");
    }
    try {
      await firstRunPage.waitForFunction(() => {
        const viewport = document.querySelector(".oh-story-canvas-viewport");
        if (viewport === null) return false;
        const bounds = viewport.getBoundingClientRect();
        const kinds = [...viewport.querySelectorAll<HTMLElement>("article[data-node-type]")].filter((card) => {
          const box = card.getBoundingClientRect();
          return box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom;
        }).map((card) => card.dataset.nodeType);
        return kinds.includes("story") && kinds.includes("shot");
      }, undefined, { timeout: 5_000 });
    } catch (error) {
      const diag = await firstRunPage.evaluate(() => {
        const viewport = document.querySelector(".oh-story-canvas-viewport");
        const bounds = viewport?.getBoundingClientRect();
        const cards = [...(viewport?.querySelectorAll<HTMLElement>("article[data-node-type]") ?? [])].slice(0, 10).map((card) => ({
          type: card.dataset.nodeType,
          box: card.getBoundingClientRect()
        }));
        const shell = document.querySelector(".oh-story-canvas-shell")?.getBoundingClientRect();
        const split = document.querySelector(".oh-story-split-surface")?.getBoundingClientRect();
        const sessionSlot = document.querySelector("[data-oh-story-session-slot]")?.getBoundingClientRect();
        return { bounds, shell, split, sessionSlot, cards, innerWidth: window.innerWidth, innerHeight: window.innerHeight };
      });
      throw new Error(`${error instanceof Error ? error.message : String(error)}\nCanvas diagnostics: ${JSON.stringify(diag)}`, { cause: error });
    }
    await selectSession(firstRunPage, storyWorkspace.workspace.title, storySessionTitle);
    if (firstRunErrors.length > 0) throw new Error(`First-launch browser errors: ${JSON.stringify(firstRunErrors)}`);
    await firstRunBrowser.close();
    firstRunBrowser = undefined;

    if (!useRealDeepSeek) {
      const previousEvents = await sessionEvents(origin, storySession.sessionId);
      const afterSeq = previousEvents.at(-1)?.seq ?? -1;
      await rpc(origin, "session/prompt", {
        request: {
          requestId: crypto.randomUUID(),
          sessionId: storySession.sessionId,
          mode: "queue",
          content: [{ type: "text", text: roleSmokePrompt }]
        }
      });
      const roleEvents = await waitForCompletedTurn(origin, storySession.sessionId, afterSeq);
      const roleCalls = roleEvents.filter((event) => event.type === "tool/call")
        .map((event) => event.data as { readonly callId?: string; readonly name?: string; readonly arguments?: unknown })
        .filter((call) => call.name === "oh_story_role");
      // Session format V4 (DSH 0.1.7) lifts a result into a `tool`-role message that names its
      // call directly; `isError` is present only when the call failed.
      const roleResult = roleEvents.filter((event) => event.type === "tool/result")
        .map((event) => (event.data as { readonly message?: { readonly toolCallId?: string; readonly isError?: boolean } }).message)
        .find((message) => message?.toolCallId !== undefined && message.toolCallId === roleCalls[0]?.callId);
      let roleArguments: unknown;
      try {
        const value = roleCalls[0]?.arguments;
        roleArguments = typeof value === "string" ? JSON.parse(value) as unknown : value;
      } catch { roleArguments = undefined; }
      const roleTrace = mockDeepSeek?.requests.filter((kind) => kind.startsWith("role-")) ?? [];
      const serializedRoleEvents = JSON.stringify(roleEvents);
      if (roleCalls.length !== 1
        || (roleArguments as { readonly role?: unknown } | undefined)?.role !== "narrative-writer"
        || (roleArguments as { readonly prompt?: unknown } | undefined)?.prompt !== roleChildPrompt
        || roleResult === undefined
        || roleResult.isError === true
        || !serializedRoleEvents.includes(roleChildReply)
        || !serializedRoleEvents.includes(roleParentReply)
        || JSON.stringify(roleTrace) !== JSON.stringify(["role-parent-start", "role-child-reference-start", "role-child-read-start", "role-child-read-resume", "role-parent-resume"])) {
        throw new Error(`Packaged oh_story_role contract failed: ${JSON.stringify({ roleCalls, roleArguments, roleResult, roleTrace, eventTypes: roleEvents.map((event) => event.type), hasChildReply: serializedRoleEvents.includes(roleChildReply), hasParentReply: serializedRoleEvents.includes(roleParentReply) })}`);
      }

      const dramaEventsBeforeIntent = await sessionEvents(origin, dramaSession.sessionId);
      const intentAfterSeq = dramaEventsBeforeIntent.at(-1)?.seq ?? -1;
      await rpc(origin, "session/prompt", {
        request: {
          requestId: crypto.randomUUID(),
          sessionId: dramaSession.sessionId,
          mode: "queue",
          content: [{ type: "text", text: productionIntentSmokePrompt }]
        }
      });
      const intentEvents = await waitForCompletedTurn(origin, dramaSession.sessionId, intentAfterSeq);
      const intentCalls = intentEvents.filter((event) => event.type === "tool/call")
        .map((event) => event.data as { readonly callId?: string; readonly name?: string; readonly arguments?: unknown })
        .filter((call) => call.name === "oh_story_production");
      const serializedIntentEvents = JSON.stringify(intentEvents);
      if (intentCalls.length !== 1 || !serializedIntentEvents.includes(productionIntentReply)
        || !serializedIntentEvents.includes("生产目标聚焦意图")
        || !serializedIntentEvents.includes("SHOT-EP001-008")) {
        throw new Error(`Packaged oh_story_production contract failed: ${JSON.stringify({ intentCalls, eventTypes: intentEvents.map((event) => event.type), serializedIntentEvents })}`);
      }
    }

    const storyWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(storySession.sessionId)}`);
    const storyWorkspacePayload = await storyWorkspaceResponse.json() as {
      readonly cwd?: string;
      readonly files?: readonly { readonly path: string }[];
      readonly games?: readonly { readonly id: string; readonly root: string; readonly title: string; readonly previewUrl?: string; readonly previewVersion: string }[];
      readonly videos?: readonly {
        readonly id: string;
        readonly title: string;
        readonly state: string;
        readonly previews: readonly { readonly role: string; readonly path: string }[];
        readonly narrationPath?: string;
        readonly narrationVersion?: string;
        readonly narrative?: {
          readonly authoredClock: string;
          readonly segments: readonly { readonly text?: string; readonly output: { readonly start: number; readonly end: number }; readonly sourceRanges: readonly { readonly start: number; readonly end: number }[] }[];
        };
      }[];
    };
    const generatedGame = storyWorkspacePayload.games?.find((game) => game.id === generatedGameId);
    const generatedVideo = storyWorkspacePayload.videos?.find((video) => video.id === "smoke-recap");
    if (!storyWorkspaceResponse.ok || storyWorkspacePayload.cwd !== await realpath(storyRoot)
      || !storyWorkspacePayload.files?.some((file) => file.path.startsWith("正文/"))
      || storyWorkspacePayload.games?.some((game) => game.id.startsWith("workspace:")) !== false
      || storyWorkspacePayload.games.find((game) => game.id === altGameId)?.title !== altGameTitle
      || generatedGame?.previewUrl === undefined
      || generatedGame.root !== `game-adaptations/${generatedGameId}` || generatedGame.previewVersion === ""
      || !storyWorkspacePayload.files?.some((file) => file.path.endsWith("/production_reference.json"))
      || generatedVideo?.title !== "DSH Video Recap Smoke" || generatedVideo.state !== "ready"
      || JSON.stringify(generatedVideo.previews.map((preview) => preview.role)) !== JSON.stringify(["source", "edited", "final"])
      || generatedVideo.narrationPath !== "video-recaps/smoke-recap/work/narration.json"
      || generatedVideo.narrationVersion === undefined || generatedVideo.narrative?.authoredClock !== "output"
      || generatedVideo.narrative.segments[0]?.text !== "视频工作台烟测"
      || JSON.stringify(generatedVideo.narrative.segments[0]?.output) !== JSON.stringify({ start: 0, end: 2 })
      || JSON.stringify(generatedVideo.narrative.segments[0]?.sourceRanges) !== JSON.stringify([{ start: 2, end: 4 }])) {
      throw new Error(`Story Session workspace route failed: ${JSON.stringify(storyWorkspacePayload)}`);
    }
    const recapSourceUrl = `${origin}/api/oh-story/media?sessionId=${encodeURIComponent(storySession.sessionId)}&path=${encodeURIComponent("video-recaps/smoke-recap/sources/source.mp4")}`;
    const recapRange = await dshFetch(recapSourceUrl, { headers: { range: "bytes=-12" } });
    if (recapRange.status !== 206 || (await recapRange.arrayBuffer()).byteLength !== 12 || !recapRange.headers.get("content-range")?.startsWith("bytes ")) {
      throw new Error(`Video Studio suffix range failed: ${String(recapRange.status)} ${recapRange.headers.get("content-range") ?? ""}`);
    }
    const retiredExamplePreview = await dshFetch(`${origin}/oh-story/game-preview/example/jin-ping-mei/index.html`);
    if (retiredExamplePreview.ok) throw new Error("The retired bundled-example preview route still serves content.");
    const generatedPreview = await dshFetch(`${origin}${generatedGame.previewUrl}`);
    const generatedCsp = generatedPreview.headers.get("content-security-policy") ?? "";
    if (!generatedPreview.ok || !(await generatedPreview.text()).includes("试玩成功")
      || !generatedCsp.includes("/oh-story/game-preview/") || generatedCsp.includes("connect-src 'self'")) {
      throw new Error(`Workspace game preview route failed: ${String(generatedPreview.status)}.`);
    }
    // On the DSH page's own authority a preview runs in an opaque origin; only the loopback alias
    // the workbench frames it on keeps its own origin. No response grants CORS to every origin.
    const aliasAuthority = `localhost:${new URL(origin).port}`;
    const aliasPreview = await rawGet(`${origin}${generatedGame.previewUrl}`, { host: aliasAuthority, "sec-fetch-site": "cross-site", "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" });
    const aliasCsp = String(aliasPreview.headers["content-security-policy"] ?? "");
    if (generatedCsp.includes("allow-same-origin") || generatedPreview.headers.get("access-control-allow-origin") !== null
      || aliasPreview.status !== 200 || !aliasCsp.includes("allow-same-origin") || aliasPreview.headers["access-control-allow-origin"] !== undefined) {
      throw new Error(`Game preview origin isolation is wrong: own-origin CSP ${generatedCsp}; alias ${String(aliasPreview.status)} CSP ${aliasCsp}.`);
    }
    const plainWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(plainSession.sessionId)}`);
    const plainWorkspacePayload = await plainWorkspaceResponse.json() as {
      readonly files?: readonly unknown[];
      readonly videos?: readonly unknown[];
      readonly games?: readonly unknown[];
    };
    if (!plainWorkspaceResponse.ok
      || plainWorkspacePayload.files?.length !== 0 || plainWorkspacePayload.videos?.length !== 0
      || plainWorkspacePayload.games?.length !== 0) {
      throw new Error(`Plain workspace was not reported free of creative projects: ${JSON.stringify(plainWorkspacePayload)}`);
    }
    const dramaWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(dramaSession.sessionId)}`);
    const dramaWorkspacePayload = await dramaWorkspaceResponse.json() as { readonly cwd?: string; readonly files?: readonly { readonly path: string; readonly kind?: string; readonly mimeType?: string }[] };
    const dramaPaths = dramaWorkspacePayload.files?.map((file) => file.path).sort() ?? [];
    const expectedDramaPaths = ["EP001", "EP002"].flatMap((episode) => dramaCreatorFiles.map((name) => `剧集/${episode}/${name}`)).sort();
    if (!dramaWorkspaceResponse.ok || dramaWorkspacePayload.cwd !== await realpath(dramaRoot)
      || JSON.stringify(dramaPaths) !== JSON.stringify(expectedDramaPaths)
      || dramaPaths.some((path) => /\.jsonl?$/u.test(path))) {
      throw new Error(`Drama Session workspace route failed: ${JSON.stringify(dramaWorkspacePayload)}`);
    }
    const productionMediaPath = "剧集/EP001/制作成果/SHOT-EP001-001/SHOT-EP001-001-job-smoke.png";
    const productionMediaV2Path = "剧集/EP001/制作成果/SHOT-EP001-001/SHOT-EP001-001-job-smoke-v2.png";
    const productionVideoPath = "剧集/EP001/制作成果/SHOT-EP001-002/SHOT-EP001-002-job-video-smoke.mp4";
    await Promise.all([
      mkdir(join(dramaRoot, "剧集", "EP001", "制作成果", "SHOT-EP001-001"), { recursive: true }),
      mkdir(join(dramaRoot, "剧集", "EP001", "制作成果", "SHOT-EP001-002"), { recursive: true })
    ]);
    await Promise.all([
      cp(keyframeMediaFixture, join(dramaRoot, productionMediaPath)),
      cp(keyframeV2MediaFixture, join(dramaRoot, productionMediaV2Path)),
      cp(videoMediaFixture, join(dramaRoot, productionVideoPath))
    ]);
    const mediaWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(dramaSession.sessionId)}`);
    const mediaWorkspace = await mediaWorkspaceResponse.json() as { readonly files?: readonly { readonly path: string; readonly kind?: string; readonly mimeType?: string }[] };
    const listedMedia = mediaWorkspace.files?.find((file) => file.path === productionMediaPath);
    const listedMediaV2 = mediaWorkspace.files?.find((file) => file.path === productionMediaV2Path);
    const listedVideo = mediaWorkspace.files?.find((file) => file.path === productionVideoPath);
    if (!mediaWorkspaceResponse.ok || listedMedia?.kind !== "media" || listedMedia.mimeType !== "image/png"
      || listedMediaV2?.kind !== "media" || listedMediaV2.mimeType !== "image/png"
      || listedVideo?.kind !== "media" || listedVideo.mimeType !== "video/mp4") {
      throw new Error(`DSH workspace did not classify production media: ${JSON.stringify({ listedMedia, listedMediaV2, listedVideo })}`);
    }
    const productionMediaUrl = `${origin}/api/oh-story/media?sessionId=${encodeURIComponent(dramaSession.sessionId)}&path=${encodeURIComponent(productionMediaPath)}`;
    const rangeResponse = await dshFetch(productionMediaUrl, { headers: { range: "bytes=0-7" } });
    const rangeBytes = new Uint8Array(await rangeResponse.arrayBuffer());
    const keyframeBytes = await readFile(keyframeMediaFixture);
    if (rangeResponse.status !== 206 || rangeResponse.headers.get("content-range") !== `bytes 0-7/${String(keyframeBytes.byteLength)}`
      || Buffer.from(rangeBytes).toString("hex") !== "89504e470d0a1a0a") {
      throw new Error(`DSH media range route failed: ${JSON.stringify({ status: rangeResponse.status, range: rangeResponse.headers.get("content-range"), bytes: Buffer.from(rangeBytes).toString("hex") })}`);
    }
    const productionVideoUrl = `${origin}/api/oh-story/media?sessionId=${encodeURIComponent(dramaSession.sessionId)}&path=${encodeURIComponent(productionVideoPath)}`;
    const videoRangeResponse = await dshFetch(productionVideoUrl, { headers: { range: "bytes=0-11" } });
    const videoRangeBytes = Buffer.from(await videoRangeResponse.arrayBuffer());
    const videoBytes = await readFile(videoMediaFixture);
    if (videoRangeResponse.status !== 206 || videoRangeResponse.headers.get("content-range") !== `bytes 0-11/${String(videoBytes.byteLength)}`
      || videoRangeBytes.subarray(4, 8).toString("ascii") !== "ftyp") {
      throw new Error(`DSH video range route failed: ${JSON.stringify({ status: videoRangeResponse.status, range: videoRangeResponse.headers.get("content-range"), bytes: videoRangeBytes.toString("hex") })}`);
    }
    const escapedMedia = await dshFetch(`${origin}/api/oh-story/media?sessionId=${encodeURIComponent(dramaSession.sessionId)}&path=${encodeURIComponent("../secret.png")}`);
    if (escapedMedia.status !== 403) throw new Error(`Media route allowed path traversal: ${String(escapedMedia.status)}.`);
    const escaped = await dshFetch(`${origin}/api/oh-story/file?sessionId=${encodeURIComponent(storySession.sessionId)}&path=${encodeURIComponent("../package.json")}`);
    if (escaped.ok) throw new Error("Workspace route allowed path traversal.");
    const chapterPath = "正文/第001章_军宣新星.md";
    const chapterUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(storySession.sessionId)}&path=${encodeURIComponent(chapterPath)}`;
    const chapterResponse = await dshFetch(chapterUrl);
    const chapter = await chapterResponse.json() as { readonly content?: string; readonly version?: string };
    if (!chapterResponse.ok || chapter.content === undefined || chapter.version === undefined) {
      throw new Error(`Workspace file version was unavailable: ${JSON.stringify(chapter)}`);
    }
    const staleWrite = await dshFetch(chapterUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: chapter.content, baseVersion: "stale-version" })
    });
    if (staleWrite.status !== 412) throw new Error(`Workspace route accepted a stale write: ${String(staleWrite.status)}.`);
    const unchangedWrite = await dshFetch(chapterUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: chapter.content, baseVersion: chapter.version })
    });
    const unchanged = await unchangedWrite.json() as { readonly version?: string };
    if (!unchangedWrite.ok || unchanged.version === undefined) {
      throw new Error(`Workspace optimistic save failed: ${JSON.stringify(unchanged)}`);
    }
    const candidates = Array.from({ length: 20 }, (_, index) => `${chapter.content}\n<!-- atomic-${String(index)} -->\n`);
    const concurrent = await Promise.all(candidates.map((content) => dshFetch(chapterUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content, baseVersion: unchanged.version })
    })));
    const winnerCount = concurrent.filter((response) => response.ok).length;
    const staleCount = concurrent.filter((response) => response.status === 412).length;
    if (winnerCount !== 1 || staleCount !== candidates.length - 1) {
      throw new Error(`Workspace CAS was not atomic: ${JSON.stringify(concurrent.map((response) => response.status))}`);
    }
    const afterRaceResponse = await dshFetch(chapterUrl);
    const afterRace = await afterRaceResponse.json() as { readonly content?: string; readonly version?: string };
    if (!afterRaceResponse.ok || afterRace.content === undefined || afterRace.version === undefined || !candidates.includes(afterRace.content)) {
      throw new Error(`Workspace CAS winner was not authoritative: ${JSON.stringify(afterRace)}`);
    }
    const restoreChapter = await dshFetch(chapterUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: chapter.content, baseVersion: afterRace.version })
    });
    if (!restoreChapter.ok) throw new Error(`Workspace CAS fixture restore failed: ${String(restoreChapter.status)}.`);

    const trackingPath = "追踪/_tracking-state.json";
    const trackingUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(storySession.sessionId)}&path=${encodeURIComponent(trackingPath)}`;
    const trackingResponse = await dshFetch(trackingUrl);
    const tracking = await trackingResponse.json() as { readonly content?: string; readonly version?: string };
    if (!trackingResponse.ok || tracking.content === undefined || tracking.version === undefined) throw new Error("Tracking fixture was unavailable.");
    const invalidTrackingResponse = await dshFetch(trackingUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "{ invalid", baseVersion: tracking.version })
    });
    const invalidTracking = await invalidTrackingResponse.json() as { readonly version?: string };
    if (!invalidTrackingResponse.ok || invalidTracking.version === undefined) throw new Error("Could not stage invalid tracking JSON.");
    const degradedWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(storySession.sessionId)}`);
    const degradedWorkspace = await degradedWorkspaceResponse.json() as { readonly files?: readonly unknown[]; readonly metadataErrors?: readonly string[] };
    if (!degradedWorkspaceResponse.ok || degradedWorkspace.files === undefined
      || !degradedWorkspace.metadataErrors?.some((message) => message.includes(trackingPath))) {
      throw new Error(`Invalid metadata still broke the workspace: ${JSON.stringify(degradedWorkspace)}`);
    }
    const restoreTracking = await dshFetch(trackingUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: tracking.content, baseVersion: invalidTracking.version })
    });
    if (!restoreTracking.ok) throw new Error(`Tracking fixture restore failed: ${String(restoreTracking.status)}.`);
    // Unauthenticated requests are rejected by DSH's connection admission gate (401),
    // while authenticated requests still enforce the Host/Origin/Fetch-Metadata fence (403).
    // These go over node:http because fetch refuses to forge a Host header.
    const unauthenticated = await rawStatus(chapterUrl, { "sec-fetch-site": "same-origin" });
    if (unauthenticated !== 401) throw new Error(`Workspace route admitted an unauthenticated request: ${String(unauthenticated)}.`);
    const authCookie = dshAuthCookieHeader();
    const trusted = await rawStatus(chapterUrl, { cookie: authCookie, "sec-fetch-site": "same-origin" });
    if (trusted !== 200) throw new Error(`Workspace route rejected an authenticated same-origin request: ${String(trusted)}.`);
    for (const [label, headers] of [
      ["rebound Host", { host: "attacker.example" }],
      ["cross-site marker", { "sec-fetch-site": "cross-site" }],
      ["foreign Origin", { origin: "http://attacker.example" }],
      ["opaque Origin", { origin: "null" }]
    ] as const) {
      const status = await rawStatus(chapterUrl, { cookie: authCookie, ...headers });
      if (status !== 403) {
        throw new Error(`Workspace route served an untrusted request (${label}): ${String(status)}.`);
      }
    }
    // The game preview's loopback alias origin must not reach the workbench API. A browser sends
    // the host-only, SameSite=Strict auth cookie neither to the alias nor from a frame embedded
    // under the DSH page; even if it did, DSH refuses the cross-site request.
    const aliasApi = `http://localhost:${new URL(origin).port}/api/oh-story/config`;
    const aliasAnonymous = await rawStatus(aliasApi, { origin: `http://localhost:${new URL(origin).port}`, "sec-fetch-site": "same-origin" });
    const aliasWithCookie = await rawStatus(aliasApi, { cookie: authCookie, origin: `http://localhost:${new URL(origin).port}`, "sec-fetch-site": "cross-site" });
    if (![401, 403].includes(aliasAnonymous) || ![401, 403].includes(aliasWithCookie)) {
      throw new Error(`The game preview alias origin reached the workbench API: ${String(aliasAnonymous)} / ${String(aliasWithCookie)}.`);
    }

    // DSH preloads browser modules through combined `plugins/??a,b` URLs, so the plugin's own
    // registration is sliced back out of a shared response. 0.1.7 splits the preload into several
    // relative URLs by phase; take the one that carries the plugin.
    const index = await (await dshFetch(origin)).text();
    const preloadPath = [...index.matchAll(/\/?plugins\/\?\?[^"'\s]+/gu)]
      .map((match) => match[0].replaceAll("&amp;", "&"))
      .find((path) => path.includes("@oh-story/dsh/client.js"));
    if (preloadPath === undefined) throw new Error("DSH did not publish the Oh Story Browser module.");
    const bundle = await (await dshFetch(new URL(preloadPath, `${origin}/`))).text();
    // Registrations appear both minified and pretty-printed in the combined bundle, so the
    // module boundaries have to tolerate the whitespace. Anchoring on the minified form only
    // silently ran the slice past the plugin and into whichever DSH module followed it.
    // DSH 0.2.2-rc.2 writes its own module ids as template literals (`id:\`...\``).
    const registration = /window\.__ModuleLoader__\.load\(\{\s*id:\s*(?<quote>["`])(?<id>[^"`]+)\k<quote>/gu;
    const registrations = [...bundle.matchAll(registration)];
    const startIndex = registrations.findIndex((match) => match.groups?.id === "@oh-story/dsh");
    if (startIndex < 0) throw new Error("DSH did not serve the Oh Story Browser module.");
    const start = registrations[startIndex]!.index;
    const client = bundle.slice(start, registrations[startIndex + 1]?.index);
    for (const slot of ["shell.overlay", "tool.call.toolview"]) {
      if (!client.includes(slot)) throw new Error(`Browser module is missing official slot ${slot}.`);
    }
    for (const forbidden of ["conversation.session.header.actions", "EventSource", "FakeRuntimeAdapter"]) {
      if (client.includes(forbidden)) throw new Error(`Browser module still contains legacy surface ${forbidden}.`);
    }

    if (process.env.OH_STORY_EXTERNAL_CAPTURE === "1") {
      process.stdout.write(`OH_STORY_CAPTURE_READY ${JSON.stringify({ origin, dshTokenUrl, dramaWorkspaceTitle: dramaWorkspace.workspace.title, dramaSessionTitle })}\n`);
      await new Promise<void>((accept) => {
        const stop = () => { accept(); };
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
      });
    } else {
      const browser = await chromium.launch({ channel: browserChannel, headless: true });
      try {
      const page = await browser.newPage({ viewport: { width: 1_440, height: 900 } });
      const pageErrors: string[] = [];
      const gamePreviewResponses: { readonly status: number; readonly url: string }[] = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("response", (response) => {
        if (response.url().includes("/oh-story/game-preview/")) gamePreviewResponses.push({ status: response.status(), url: response.url() });
      });
      await page.goto(dshTokenUrl, { waitUntil: "networkidle" });
      for (const name of [/^(?:Continue|继续)$/u, /^(?:Configure later|稍后配置)$/u]) {
        const button = page.getByRole("button", { name });
        try {
          await button.waitFor({ state: "visible", timeout: 10_000 });
          await button.click();
        } catch { /* the step may already be persisted */ }
      }
      await page.locator(ONBOARDING_OVERLAY).waitFor({ state: "detached", timeout: 10_000 }).catch(() => undefined);
      await selectSession(page, storyWorkspace.workspace.title, storySessionTitle);
      const blankSession = page.getByRole("button", { name: /^(?:New session|新建会话)$/u }).filter({ visible: true }).first();
      try { await blankSession.waitFor({ state: "visible", timeout: 10_000 }); }
      catch (error) {
        const buttons = await page.getByRole("button").allTextContents();
        const body = (await page.locator("body").innerText()).slice(0, 4_000);
        throw new Error(`New Session action was not visible; buttons=${JSON.stringify(buttons)}; pageErrors=${JSON.stringify(pageErrors)}; body=${JSON.stringify(body)}`, { cause: error });
      }
      await blankSession.click();
      await page.getByRole("treeitem", { selected: true }).filter({ hasText: /^(?:New Session|新会话)$/iu })
        .waitFor({ state: "visible", timeout: 10_000 });
      await page.getByRole("navigation", { name: "小说项目文件" }).waitFor({ state: "visible", timeout: 20_000 });
      if (await page.locator(".oh-story-split-surface").count() !== 1) {
        throw new Error("Blank DSH Session did not mount the three-column workbench.");
      }
      if (await page.getByRole("region", { name: "Oh Story 使用引导" }).count() !== 0) {
        throw new Error("First-launch guide remained after entering a Session.");
      }

      // DSH is used for far more than creation, so an installed plugin may not
      // claim every conversation: a workspace with no creative project keeps the
      // official layout, the workbench arrives with the first creative file, and
      // the creator can hand the layout back at any time (#29).
      const layoutScroller = page.locator(WORKBENCH_SCROLLER);
      const layoutChat = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`).first();
      const chatWidth = async (): Promise<number> => {
        const box = await layoutChat.boundingBox();
        if (box === null) throw new Error("The official Chat column was not measurable.");
        return box.width;
      };
      await selectSession(page, plainWorkspace.workspace.title, plainSessionTitle);
      await page.getByText(plainPrompt, { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
      const plainChatWidth = await chatWidth();
      if (await page.locator(".oh-story-split-surface").count() !== 0
        || await page.getByRole("button", { name: "打开创作工作台" }).count() !== 0
        || await layoutScroller.getAttribute("data-oh-story-layout") !== null) {
        throw new Error("A workspace without creative projects still lost its official conversation layout.");
      }

      const beforePlainWrite = (await sessionEvents(origin, plainSession.sessionId)).at(-1)?.seq ?? -1;
      const plainWriteRequest = rpc(origin, "session/prompt", {
        request: {
          requestId: crypto.randomUUID(),
          sessionId: plainSession.sessionId,
          mode: "queue",
          content: [{ type: "text", text: plainWritePrompt }]
        }
      });
      const plainApproval = page.getByRole("button", { name: /^(?:Allow once|允许一次)$/u });
      try {
        await plainApproval.waitFor({ state: "visible", timeout: 8_000 });
        await plainApproval.click();
      } catch { /* workspace writes may already be allowed by the active preset */ }
      await plainWriteRequest;
      await waitForCompletedTurn(origin, plainSession.sessionId, beforePlainWrite);
      await page.getByRole("navigation", { name: "小说项目文件" }).waitFor({ state: "visible", timeout: 20_000 });
      const workbenchChatWidth = await chatWidth();
      if (await layoutScroller.getAttribute("data-oh-story-layout") !== "wide"
        || plainChatWidth < workbenchChatWidth + 200) {
        throw new Error(`The first creative file did not hand the layout to the workbench: ${JSON.stringify({ plainChatWidth, workbenchChatWidth })}`);
      }
      const plainWorkbenchTabs = page.getByRole("tablist", { name: "创作工作台" });
      await plainWorkbenchTabs.getByRole("tab", { name: "游戏", exact: true }).click();
      const emptyGameStudio = page.locator(".oh-game-studio");
      await emptyGameStudio.waitFor({ state: "visible", timeout: 10_000 });
      if (await emptyGameStudio.getByRole("combobox", { name: "游戏项目" }).inputValue() !== ""
        || await emptyGameStudio.getByRole("option", { name: "新建游戏想法", exact: true }).count() !== 1
        || await emptyGameStudio.getByRole("button", { name: /内置示例/u }).count() !== 0
        || await emptyGameStudio.getByRole("button", { name: "和 AI 讨论游戏想法", exact: true }).count() !== 1) {
        throw new Error("A creative workspace without a game did not open the new-game state.");
      }
      // An empty Video Studio keeps technical runtime details out of the main flow,
      // while the explicit details dialog still exposes them when requested.
      await plainWorkbenchTabs.getByRole("tab", { name: "视频", exact: true }).click();
      const emptyVideoStudio = page.locator(".oh-video-studio");
      await emptyVideoStudio.getByText("把这段故事，讲给更多人听", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      await emptyVideoStudio.getByRole("button", { name: "制作详情", exact: true }).click();
      const emptyVideoDetails = page.getByRole("dialog", { name: "视频制作详情" });
      await emptyVideoDetails.waitFor({ state: "visible", timeout: 10_000 });
      await emptyVideoDetails.getByLabel("视频运行环境").getByText(/^Python /u).waitFor({ state: "visible", timeout: 10_000 });
      await emptyVideoDetails.getByRole("button", { name: "关闭", exact: true }).click();
      await plainWorkbenchTabs.getByRole("tab", { name: "小说", exact: true }).click();

      const collapseWorkbench = page.getByRole("button", { name: "收起创作工作台" }).first();
      await collapseWorkbench.click();
      const workbenchLauncher = page.getByRole("button", { name: "打开创作工作台" });
      await workbenchLauncher.waitFor({ state: "visible", timeout: 10_000 });
      await page.locator(".oh-story-tree").waitFor({ state: "detached", timeout: 10_000 });
      const collapsedChatWidth = await chatWidth();
      const [launcherBox, launcherScroller] = await Promise.all([workbenchLauncher.boundingBox(), layoutScroller.boundingBox()]);
      if (await layoutScroller.getAttribute("data-oh-story-layout") !== null
        || collapsedChatWidth < workbenchChatWidth + 200
        || launcherBox === null || launcherScroller === null
        || launcherBox.x < launcherScroller.x - 1
        || launcherBox.x + launcherBox.width > launcherScroller.x + launcherScroller.width + 1
        || launcherBox.y < launcherScroller.y - 1
        || launcherBox.y + launcherBox.height > launcherScroller.y + launcherScroller.height + 1) {
        throw new Error(`Collapsing the workbench did not restore the official conversation: ${JSON.stringify({ collapsedChatWidth, workbenchChatWidth, launcherBox, launcherScroller })}`);
      }

      // The Session Store is not persisted, so the choice has to survive on its own:
      // a new Session in the same workspace must open collapsed.
      const plainBlankSession = page.getByRole("button", { name: /^(?:New session|新建会话)$/u }).filter({ visible: true }).first();
      await plainBlankSession.waitFor({ state: "visible", timeout: 10_000 });
      await plainBlankSession.click();
      await page.getByRole("treeitem", { selected: true }).filter({ hasText: /^(?:New Session|新会话)$/iu })
        .waitFor({ state: "visible", timeout: 10_000 });
      await workbenchLauncher.waitFor({ state: "visible", timeout: 10_000 });
      if (await page.locator(".oh-story-tree").count() !== 0
        || await layoutScroller.getAttribute("data-oh-story-layout") !== null) {
        throw new Error("A collapsed workbench reopened itself in a new Session of the same workspace.");
      }
      await workbenchLauncher.click();
      await page.getByRole("navigation", { name: "小说项目文件" }).waitFor({ state: "visible", timeout: 10_000 });
      if (await layoutScroller.getAttribute("data-oh-story-layout") !== "wide") {
        throw new Error("The launcher did not hand the layout back to the workbench.");
      }

      await selectSession(page, storyWorkspace.workspace.title, storySessionTitle);
      const storyTree = page.getByRole("navigation", { name: "小说项目文件" });
      try { await storyTree.waitFor({ state: "visible", timeout: 20_000 }); }
      catch (error) {
        const tabs = await page.getByRole("tab").allTextContents();
        const body = (await page.locator("body").innerText()).slice(0, 4_000);
        throw new Error(`Three-column story surface was not visible; tabs=${JSON.stringify(tabs)}; pageErrors=${JSON.stringify(pageErrors)}; body=${JSON.stringify(body)}`, { cause: error });
      }
      const storyKind = page.locator(".oh-story-kind");
      await storyKind.waitFor({ state: "visible", timeout: 10_000 });
      const storyWorkbenchTabs = page.getByRole("tablist", { name: "创作工作台" });
      await storyWorkbenchTabs.waitFor({ state: "visible", timeout: 10_000 });
      if (await storyKind.textContent() !== "小说"
        || await storyWorkbenchTabs.getByRole("tab", { name: "小说", exact: true }).count() !== 1
        || await storyWorkbenchTabs.getByRole("tab", { name: "短剧", exact: true }).count() !== 1
        || await storyWorkbenchTabs.getByRole("tab", { name: "游戏", exact: true }).count() !== 1
        || await storyWorkbenchTabs.getByRole("tab", { name: "视频", exact: true }).count() !== 1) {
        throw new Error("Story workspace did not expose all four persistent creation workbenches.");
      }
      if (await page.getByRole("button", { name: "刷新项目文件", exact: true }).count() !== 1) {
        throw new Error("The workspace refresh control has no descriptive accessible name.");
      }
      try { await page.getByText(storyPrompt, { exact: true }).waitFor({ state: "visible", timeout: 20_000 }); }
      catch (error) {
        const selectedRows = await page.getByRole("treeitem", { selected: true }).allTextContents();
        const body = (await page.locator("body").innerText()).slice(0, 4_000);
        const history = await sessionEvents(origin, storySession.sessionId);
        throw new Error(`Story Session selection did not render its Chat; selected=${JSON.stringify(selectedRows)}; url=${page.url()}; historyTail=${JSON.stringify(history.slice(-8).map((event) => event.type))}; body=${JSON.stringify(body)}`, { cause: error });
      }
      if (!useRealDeepSeek) await page.getByText(`已读取《${storyProjectName}》工程。`, { exact: false }).waitFor({ state: "visible", timeout: 10_000 });
      if (await page.getByText("This turn failed", { exact: false }).isVisible()) throw new Error("Story Chat contains a failed turn.");

      if (!useRealDeepSeek) {
        const mutationPrompt = rpc(origin, "session/prompt", {
          request: {
            requestId: crypto.randomUUID(),
            sessionId: storySession.sessionId,
            mode: "queue",
            content: [{ type: "text", text: agentMutationPrompt }]
          }
        });
        const streamedEditor = page.getByRole("textbox", { name: agentMutationPath });
        const streamedValues = new Set<string>();
        for (let sample = 0; sample < 120; sample += 1) {
          // Check-then-act: the editor can re-render between isVisible() and inputValue(), leaving
          // the resolved handle detached and the read blocked for the full default timeout. Bound
          // the read and skip the sample instead of failing the whole run on a transient rerender.
          if (await streamedEditor.isVisible()) {
            try { streamedValues.add(await streamedEditor.inputValue({ timeout: 2_000 })); }
            catch { /* sampled mid-rerender; the next iteration picks the value up */ }
          }
          if (streamedValues.size > 1 && await page.getByText(agentMutationReply, { exact: true }).isVisible()) break;
          await page.waitForTimeout(75);
        }
        await mutationPrompt;
        if (streamedValues.size === 0) {
          const history = await sessionEvents(origin, storySession.sessionId);
          const selected = await page.locator("button[data-file-path][aria-current='page']").getAttribute("data-file-path");
          const target = page.locator(`button[data-file-path=${JSON.stringify(agentMutationPath)}]`);
          const targetCurrent = await target.count() === 0 ? null : await target.getAttribute("aria-current");
          throw new Error(`Agent write never reached the editor; selected=${JSON.stringify(selected)}; targetCurrent=${JSON.stringify(targetCurrent)}; tailEvents=${JSON.stringify(history.slice(-12).map((event) => event.type))}`);
        }
        const approval = page.getByRole("button", { name: /^(?:Allow once|允许一次)$/u });
        try {
          await approval.waitFor({ state: "visible", timeout: 3_000 });
          await approval.click();
        } catch { /* workspace writes may already be allowed by the active preset */ }
        await page.getByText(agentMutationReply, { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
        await waitForCompletedTurn(origin, storySession.sessionId);
        const agentFileUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(storySession.sessionId)}&path=${encodeURIComponent(agentMutationPath)}`;
        const agentFileResponse = await dshFetch(agentFileUrl);
        const agentFile = await agentFileResponse.json() as { readonly content?: string };
        if (!agentFileResponse.ok || agentFile.content !== agentMutationContent) {
          throw new Error(`Real DSH Agent write was not authoritative on disk: ${JSON.stringify(agentFile)}`);
        }
        if (streamedValues.size < 2 || ![...streamedValues].some((value) => value.length > 0 && value.length < agentMutationContent.length)) {
          throw new Error(`Editor did not expose incremental Agent write content: ${JSON.stringify([...streamedValues].map((value) => value.length))}`);
        }
        const agentTreeFile = page.locator(`button[data-file-path=${JSON.stringify(agentMutationPath)}]`);
        await agentTreeFile.waitFor({ state: "visible", timeout: 10_000 });
        // The tree button becomes visible one render before follow-the-agent sets aria-current, so read
        // the attribute through an auto-retrying locator instead of a single racy getAttribute().
        try {
          await page.locator(`button[data-file-path=${JSON.stringify(agentMutationPath)}][aria-current="page"]`)
            .waitFor({ state: "visible", timeout: 10_000 });
        } catch {
          throw new Error("Agent write did not automatically select its file in the tree.");
        }
        await selectFile(page, chapterPath);
        const agentFolder = page.locator(".oh-story-file-folder > summary").filter({ hasText: /^角色\d+$/u }).first();
        await agentFolder.click();
        await page.waitForFunction((path) => {
          const button = document.querySelector(`button[data-file-path=${JSON.stringify(path)}]`);
          return button === null || !button.checkVisibility();
        }, agentMutationPath);
        const officialWriteFile = page.locator(`${SESSION_SLOT} button`).filter({ hasText: new RegExp(`^${agentMutationPath}$`, "u") }).first();
        // DSH 0.1.2 keeps off-screen Chat flow items at zero height, so bring the row in before reading it.
        await expandTurnProcesses(page);
        await officialWriteFile.waitFor({ state: "visible", timeout: 10_000 });
        await officialWriteFile.click();
        await agentTreeFile.waitFor({ state: "visible", timeout: 10_000 });
        if (await agentTreeFile.getAttribute("aria-current") !== "page") throw new Error("Official Chat tool file did not expand and locate the Agent-written file.");

        await selectFile(page, chapterPath);
        await page.getByRole("tab", { name: "源码", exact: true }).click();
        const protectedEditor = page.getByRole("textbox", { name: chapterPath });
        const protectedDraft = `${chapter.content}\n<!-- focused human draft -->\n`;
        await protectedEditor.fill(protectedDraft);
        await protectedEditor.focus();
        const repliesBefore = await page.getByText(agentMutationReply, { exact: true }).count();
        await rpc(origin, "session/prompt", {
          request: {
            requestId: crypto.randomUUID(),
            sessionId: storySession.sessionId,
            mode: "queue",
            content: [{ type: "text", text: agentMutationPrompt }]
          }
        });
        await page.waitForFunction((path) => document.querySelector(`button[data-file-path=${JSON.stringify(path)}][data-agent-target]`)?.checkVisibility() === true, agentMutationPath);
        const protectedSelected = page.locator(`button[data-file-path=${JSON.stringify(chapterPath)}]`);
        if (await protectedSelected.getAttribute("aria-current") !== "page" || !await protectedEditor.evaluate((element) => document.activeElement === element)) {
          throw new Error("Agent auto-follow interrupted a focused human draft.");
        }
        await protectedEditor.pressSequentially("继续输入");
        if (!await protectedEditor.inputValue().then((value) => value.endsWith("继续输入"))) {
          throw new Error("Typing after a concurrent Agent write did not stay in the human draft.");
        }
        const replyDeadline = Date.now() + 20_000;
        while (await page.getByText(agentMutationReply, { exact: true }).count() <= repliesBefore) {
          if (Date.now() >= replyDeadline) throw new Error("The concurrent Agent write did not settle.");
          await page.waitForTimeout(100);
        }
        const concurrentAgentFile = await (await dshFetch(agentFileUrl)).json() as { readonly content?: string };
        if (concurrentAgentFile.content !== agentMutationContent || !await protectedEditor.inputValue().then((value) => value.endsWith("继续输入"))) {
          throw new Error("Concurrent Agent and human edits did not remain isolated.");
        }

        await rm(join(storyRoot, agentMutationPath));
        await page.getByTitle("刷新").click();
        await agentTreeFile.waitFor({ state: "detached", timeout: 10_000 });

        const mixedMarker = join(storyRoot, "short-drama.json");
        await writeFile(mixedMarker, '{"title":"mixed-workspace-smoke"}\n');
        await page.getByRole("button", { name: "刷新项目文件", exact: true }).click();
        const workbenchTabs = page.getByRole("tablist", { name: "创作工作台" });
        await workbenchTabs.waitFor({ state: "visible", timeout: 10_000 });
        const storyTab = workbenchTabs.getByRole("tab", { name: "小说", exact: true });
        const dramaTab = workbenchTabs.getByRole("tab", { name: "短剧", exact: true });
        await dramaTab.waitFor({ state: "visible", timeout: 10_000 });
        await storyTab.focus();
        await storyTab.press("ArrowRight");
        await assertTabFocused(dramaTab, "Workspace tabs did not support roving ArrowRight navigation.");
        await dramaTab.press("ArrowLeft");
        await assertTabFocused(storyTab, "Workspace tabs did not support roving ArrowLeft navigation.");
        await rm(mixedMarker);
        await page.getByRole("button", { name: "刷新项目文件", exact: true }).click();
        await dramaTab.waitFor({ state: "visible", timeout: 10_000 });
        await dramaTab.click();
        await page.getByText("从第一集开始，让故事慢慢生长", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
        await page.getByRole("button", { name: "和 AI 讨论第一集", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
        await storyTab.click();
        await page.locator(".oh-story-kind").filter({ hasText: "小说" }).waitFor({ state: "visible", timeout: 10_000 });
      }
      await prepareDemoSurface(page);
      const previewTab = page.getByRole("tab", { name: "预览" });
      await previewTab.waitFor({ state: "visible", timeout: 10_000 });
      if (await page.getByRole("button", { name: "已保存", exact: true }).count() !== 0) throw new Error("Editor header still renders a redundant saved button.");
      if (await page.locator(".oh-story-meta").count() !== 0) throw new Error("Workbench still renders the redundant project meta row.");
      await selectFile(page, chapterPath);
      await page.getByRole("article", { name: `${chapterPath} 渲染预览` }).waitFor({ state: "visible", timeout: 10_000 });
      await captureDemoFrame(page, "story", 1);
      const sourceTab = page.getByRole("tab", { name: "源码", exact: true });
      await previewTab.focus();
      await previewTab.press("End");
      await assertTabFocused(sourceTab, "Editor tabs did not support End-key navigation.");
      await sourceTab.press("Home");
      await assertTabFocused(previewTab, "Editor tabs did not support Home-key navigation.");
      await sourceTab.click();
      const chapterEditor = page.getByRole("textbox", { name: chapterPath });
      await chapterEditor.waitFor({ state: "visible", timeout: 10_000 });
      const editorPosition = await chapterEditor.evaluate((element) => {
        element.focus();
        element.setSelectionRange(420, 438);
        element.scrollTop = 5_000;
        return { scrollTop: element.scrollTop, selectionStart: element.selectionStart, selectionEnd: element.selectionEnd };
      });
      await previewTab.click();
      await sourceTab.click();
      const restoredPosition = await chapterEditor.evaluate((element) => ({
        scrollTop: element.scrollTop,
        selectionStart: element.selectionStart,
        selectionEnd: element.selectionEnd
      }));
      if (Math.abs(restoredPosition.scrollTop - editorPosition.scrollTop) > 1
        || restoredPosition.selectionStart !== editorPosition.selectionStart
        || restoredPosition.selectionEnd !== editorPosition.selectionEnd) {
        throw new Error(`Editor preview/source toggle lost its position: ${JSON.stringify({ editorPosition, restoredPosition })}`);
      }
      const draftChapter = `${chapter.content}\n<!-- session draft smoke -->\n`;
      await chapterEditor.fill(draftChapter);
      await selectSession(page, dramaWorkspace.workspace.title, dramaSessionTitle);
      await selectSession(page, storyWorkspace.workspace.title, storySessionTitle);
      const restoredDraft = page.getByRole("textbox", { name: chapterPath });
      await restoredDraft.waitFor({ state: "visible", timeout: 10_000 });
      if (await restoredDraft.inputValue() !== draftChapter) {
        throw new Error("Switching DSH Sessions discarded the unsaved editor draft.");
      }
      const editedChapter = `${chapter.content}\n<!-- native DSH editor smoke -->\n`;
      await restoredDraft.fill(editedChapter);
      const saveButton = page.getByRole("button", { name: "保存", exact: true });
      const browserChapterUrl = `${origin}/${apiPrefix}/file?sessionId=${encodeURIComponent(storySession.sessionId)}&path=${encodeURIComponent(chapterPath)}`;
      const saveRequest = page.waitForResponse((response) => (
        response.request().method() === "POST"
        && response.url() === browserChapterUrl
      ));
      await saveButton.click();
      const browserSaveResponse = await saveRequest;
      if (!browserSaveResponse.ok()) {
        throw new Error(`Browser editor save returned HTTP ${String(browserSaveResponse.status())}.`);
      }
      await saveButton.waitFor({ state: "hidden", timeout: 10_000 });
      const savedResponse = await dshFetch(chapterUrl);
      const savedChapter = await savedResponse.json() as { readonly content?: string; readonly version?: string };
      if (!savedResponse.ok || savedChapter.content !== editedChapter || savedChapter.version === undefined) {
        throw new Error(`Browser editor did not save through the versioned route: ${JSON.stringify(savedChapter)}`);
      }
      const restoredResponse = await dshFetch(chapterUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: chapter.content, baseVersion: savedChapter.version })
      });
      if (!restoredResponse.ok) throw new Error(`Could not restore the editor smoke fixture: ${String(restoredResponse.status)}.`);

      await openGroup(page, "大纲");
      await selectFile(page, "大纲/细纲_第001章.md");
      await selectFile(page, chapterPath);
      await page.getByRole("tab", { name: "源码", exact: true }).click();
      const conflictEditor = page.getByRole("textbox", { name: chapterPath });
      await conflictEditor.waitFor({ state: "visible", timeout: 10_000 });
      if (await conflictEditor.inputValue() !== chapter.content) throw new Error("Editor did not reconcile the authoritative restored file.");
      await conflictEditor.fill(`${chapter.content}\n<!-- local conflict draft -->\n`);
      const conflictBaseResponse = await dshFetch(chapterUrl);
      const conflictBase = await conflictBaseResponse.json() as { readonly content?: string; readonly version?: string };
      if (!conflictBaseResponse.ok || conflictBase.content === undefined || conflictBase.version === undefined) throw new Error("Could not prepare browser conflict fixture.");
      const externalChapter = `${chapter.content}\n<!-- external conflict edit -->\n`;
      const externalResponse = await dshFetch(chapterUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: externalChapter, baseVersion: conflictBase.version })
      });
      const external = await externalResponse.json() as { readonly version?: string };
      if (!externalResponse.ok || external.version === undefined) throw new Error("Could not stage the external browser conflict.");
      await page.getByTitle("刷新").click();
      const conflictAlert = page.getByRole("alert").filter({ hasText: chapterPath });
      await conflictAlert.waitFor({ state: "visible", timeout: 10_000 });
      await selectFile(page, "大纲/细纲_第001章.md");
      if (await page.getByRole("alert").count() !== 0) throw new Error("A file conflict leaked into a different editor tab.");
      await selectFile(page, chapterPath);
      await conflictAlert.waitFor({ state: "visible", timeout: 10_000 });
      await page.getByRole("button", { name: "载入磁盘版本", exact: true }).click();
      await page.getByRole("button", { name: "确认覆盖本地草稿", exact: true }).click();
      await page.getByRole("tab", { name: "源码", exact: true }).click();
      if (await page.getByRole("textbox", { name: chapterPath }).inputValue() !== externalChapter) {
        throw new Error("Conflict resolution did not load the authoritative disk version.");
      }
      const conflictRestore = await dshFetch(chapterUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: chapter.content, baseVersion: external.version })
      });
      if (!conflictRestore.ok) throw new Error("Could not restore the browser conflict fixture.");
      await previewTab.click();
      await openGroup(page, "大纲");
      await selectFile(page, "大纲/细纲_第001章.md");
      const outline = page.getByRole("article", { name: "大纲/细纲_第001章.md 渲染预览" });
      await outline.waitFor({ state: "visible", timeout: 10_000 });
      if (await outline.locator("h1, h2, h3").count() === 0 || await outline.locator("li").count() === 0) throw new Error("Markdown preview did not render the real outline structure.");
      await captureDemoFrame(page, "story", 2);
      await openGroup(page, "设定");
      await openFolder(page, "角色");
      await selectFile(page, "设定/角色/江晨.md");
      await page.getByRole("article", { name: "设定/角色/江晨.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
      await captureDemoFrame(page, "story", 3);
      await openGroup(page, "追踪");
      await selectFile(page, "追踪/_tracking-state.json");
      await page.getByRole("textbox", { name: "追踪/_tracking-state.json" }).waitFor({ state: "visible", timeout: 10_000 });
      await captureDemoFrame(page, "story", 4);

      await selectSession(page, storyWorkspace.workspace.title, gameSessionTitle);
      if (!useRealDeepSeek) await page.getByText("Game Studio 已就绪。", { exact: false }).waitFor({ state: "visible", timeout: 10_000 });
      const gameWorkbenchTabs = page.getByRole("tablist", { name: "创作工作台" });
      await gameWorkbenchTabs.getByRole("tab", { name: "游戏", exact: true }).click();
      const gameStudio = page.locator(".oh-game-studio");
      await gameStudio.waitFor({ state: "visible", timeout: 20_000 });
      const gameTabs = gameStudio.getByRole("tablist", { name: "游戏工作台", exact: true });
      await gameTabs.getByRole("tab", { name: "试玩", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      if (JSON.stringify(await gameTabs.getByRole("tab").allTextContents()) !== JSON.stringify(["试玩", "创作画布", "文稿"])
        || await gameTabs.getByRole("tab", { name: "QA", exact: true }).count() !== 0 || await page.locator(".oh-game-qa").count() !== 0) {
        throw new Error("Game Studio still exposed the removed QA surface.");
      }
      const projectSelect = page.getByRole("combobox", { name: "游戏项目" });
      await projectSelect.selectOption(generatedGameId);
      const generatedFrame = page.frameLocator('iframe[title="《DSH Game Studio Smoke》可试玩预览"]');
      const generatedPlay = generatedFrame.getByRole("button", { name: "试玩成功", exact: true });
      try { await generatedPlay.waitFor({ state: "visible", timeout: 20_000 }); }
      catch (error) {
        const iframe = page.locator('iframe[title="《DSH Game Studio Smoke》可试玩预览"]');
        const iframeCount = await iframe.count();
        const diagnostics = {
          project: await projectSelect.inputValue(),
          options: await projectSelect.locator("option").allTextContents(),
          studio: (await gameStudio.innerText()).slice(0, 2_000),
          iframeCount,
          iframeSrc: iframeCount === 0 ? undefined : await iframe.getAttribute("src"),
          iframeTitles: await page.locator("iframe").evaluateAll((frames) => frames.map((frame) => ({ title: frame.title, src: frame.src }))),
          frames: page.frames().map((frame) => frame.url()),
          responses: gamePreviewResponses,
          pageErrors
        };
        throw new Error(`Generated workspace game was not playable: ${JSON.stringify(diagnostics)}`, { cause: error });
      }
      const generatedIframe = page.locator('iframe[title="《DSH Game Studio Smoke》可试玩预览"]');
      await generatedFrame.locator("#play:enabled").waitFor({ state: "visible", timeout: 10_000 });
      await generatedIframe.evaluate((element) => {
        element.setAttribute("data-e2e-instance", "generated-preserved");
        element.closest("[data-oh-story-session-slot]")?.setAttribute("data-e2e-anchor", "game-before-input");
        element.closest(".oh-story-split-surface")?.setAttribute("data-e2e-surface", "game-before-input");
      });
      const nativeGameChat = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`).first();
      await nativeGameChat.waitFor({ state: "attached", timeout: 10_000 });
      await nativeGameChat.evaluate((element) => { element.setAttribute("data-game-native-smoke", "persistent"); });
      const closeGameChat = gameStudio.getByRole("button", { name: "收起原生 Chat", exact: true });
      await closeGameChat.click();
      await gameStudio.getByRole("button", { name: "展开原生 Chat", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      if (await nativeGameChat.getAttribute("data-game-native-smoke") !== "persistent"
        || await generatedIframe.getAttribute("data-e2e-instance") !== "generated-preserved") {
        throw new Error("Collapsing native Game Chat remounted Chat or the active game iframe.");
      }
      await gameStudio.getByRole("button", { name: "展开原生 Chat", exact: true }).click();
      await closeGameChat.waitFor({ state: "visible", timeout: 10_000 });
      const generatedInputState = async () => {
        const frame = page.frames().find((candidate) => candidate.url().includes("/oh-story/game-preview/"));
        const button = await generatedFrame.locator("#play").boundingBox();
        return {
          browserVersion: browser.version(),
          button,
          parentHit: button === null ? null : await page.evaluate(({ x, y, width, height }) => {
            const point = { x: x + width / 2, y: y + height / 2 };
            return {
              point,
              elements: document.elementsFromPoint(point.x, point.y).slice(0, 6).map((element) => ({
                tag: element.tagName, id: element.id, class: element.className,
                title: element.getAttribute("title"), bounds: element.getBoundingClientRect().toJSON()
              }))
            };
          }, button),
          project: await projectSelect.inputValue(),
          tabs: await gameTabs.getByRole("tab", { selected: true }).allTextContents(),
          anchors: await page.locator(SESSION_SLOT).evaluateAll((elements) => elements.map((element) => element.getAttribute("data-e2e-anchor"))),
          surfaces: await page.locator(".oh-story-split-surface").evaluateAll((elements) => elements.map((element) => element.getAttribute("data-e2e-surface"))),
          frames: await page.locator("iframe").evaluateAll((elements) => elements.map((element) => ({
            src: element.src, marker: element.getAttribute("data-e2e-instance"), title: element.title,
            bounds: element.getBoundingClientRect().toJSON(), display: getComputedStyle(element).display
          }))),
          responses: gamePreviewResponses.slice(-12),
          inner: await frame?.evaluate(() => ({
            instance: document.body.dataset.fixtureInstance, clicks: document.body.dataset.clicks,
            readyState: document.readyState, text: document.querySelector("#play")?.textContent,
            disabled: document.querySelector<HTMLButtonElement>("#play")?.disabled
          }))
        };
      };
      let inputBeforeClick = await generatedInputState();
      const requireGeneratedInput = async (phase: string): Promise<void> => {
        try { await generatedFrame.getByRole("button", { name: "输入已验证", exact: true }).waitFor({ state: "visible", timeout: 10_000 }); }
        catch (error) {
          const after = await generatedInputState().then(
            (value) => ({ ok: true, value }),
            (diagnosticError) => ({ ok: false, error: String(diagnosticError) })
          );
          throw new Error(`Generated game input failed ${phase}: ${JSON.stringify({ error: String(error), before: inputBeforeClick, after, pageErrors })}`, { cause: error });
        }
      };
      await generatedPlay.click();
      await requireGeneratedInput("after initial click");

      const gameComposer = page.locator(`${COMPOSER_SEAT} textarea, ${COMPOSER_SEAT} [contenteditable="true"]`).first();
      const protectedGameDraft = "先保留这段游戏讨论草稿";
      await gameComposer.fill(protectedGameDraft);
      if (await gameStudio.getByText(/试玩笔记|正在创作|看看创作画布|Oh Story/u).count() !== 0) {
        throw new Error("Game preview kept a removed notes entry or repeated heading.");
      }
      await gameTabs.getByRole("tab", { name: "文稿", exact: true }).click();
      // Notes written by an earlier version stay on disk and open as an ordinary project file.
      const existingNotesPath = `game-adaptations/${generatedGameId}/PLAYTEST_NOTES.md`;
      await gameStudio.locator("nav summary").filter({ hasText: "更多项目文件" }).click();
      await gameStudio.getByRole("button", { name: existingNotesPath, exact: true }).click();
      await gameStudio.getByText("第一次结算后，按钮反馈太弱。", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      const removedNotesRoute = await dshFetch(`${origin}/api/oh-story/game-notes?sessionId=${encodeURIComponent(gameSession.sessionId)}&project=${encodeURIComponent(generatedGame.root)}`);
      if (removedNotesRoute.status !== 404) throw new Error(`The removed playtest notes route still responds: ${String(removedNotesRoute.status)}.`);
      if (await readFile(join(generatedGameRoot, "PLAYTEST_NOTES.md"), "utf8") !== existingPlaytestNotes) throw new Error("Existing playtest notes on disk changed.");
      await gameStudio.getByRole("button", { name: "讨论这份文稿", exact: true }).click();
      if (await gameComposer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent ?? "") !== protectedGameDraft) {
        throw new Error("Taking a game document to Chat overwrote the creator's existing Composer draft.");
      }
      const retainedGameContext = page.getByRole("complementary", { name: "带到 Chat 的讨论内容", exact: true });
      await retainedGameContext.waitFor({ state: "visible", timeout: 10_000 });
      if (!await retainedGameContext.getByRole("button", { name: "复制讨论内容", exact: true }).isVisible()) throw new Error("The selected context was lost while preserving an existing Chat draft.");
      await retainedGameContext.getByRole("button", { name: "关闭讨论内容", exact: true }).click();
      await gameComposer.fill("");

      await gameTabs.getByRole("tab", { name: "创作画布", exact: true }).click();
      const gameCanvas = gameStudio.getByRole("application", { name: "游戏创作无限画布视野" });
      await gameCanvas.waitFor({ state: "visible", timeout: 10_000 });
      const gameCanvasNodes = gameCanvas.locator("article.oh-game-canvas-node");
      const gameBriefPath = `game-adaptations/${generatedGameId}/PRODUCT_BRIEF.md`;
      const gameBriefNode = gameCanvas.locator(`article.oh-game-canvas-node:has(button[data-document-path=${JSON.stringify(gameBriefPath)}])`);
      await gameBriefNode.waitFor({ state: "visible", timeout: 10_000 });
      if (await gameCanvasNodes.count() !== 7 || await gameCanvas.locator("article").filter({ hasText: /QA|verification\.json/u }).count() !== 0) {
        throw new Error("Game canvas did not project only the six real creator documents and current playable build.");
      }
      if (!/创作方向：DSH Game Studio Smoke/u.test(await gameBriefNode.getAttribute("aria-label") ?? "")) {
        throw new Error("Game canvas exposed the template filename instead of its creator-facing title.");
      }
      const briefLeft = await gameBriefNode.evaluate((element) => (element as HTMLElement).style.left);
      await gameBriefNode.press("Shift+ArrowRight");
      const movedBriefLeft = await gameBriefNode.evaluate((element) => (element as HTMLElement).style.left);
      if (briefLeft === movedBriefLeft) throw new Error("Keyboard canvas editing did not move the selected game document.");

      const assertActiveWorkbench = async (expected: string): Promise<void> => {
        await page.waitForFunction((mode) => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-workbench") === mode, expected);
        await page.evaluate(() => new Promise<void>((accept) => { requestAnimationFrame(() => { requestAnimationFrame(() => { accept(); }); }); }));
        const actual = await page.locator(WORKBENCH_SCROLLER).getAttribute("data-oh-story-workbench");
        if (actual !== expected) throw new Error(`A hidden document workspace stole navigation: expected ${expected}, got ${String(actual)}`);
      };
      await gameTabs.getByRole("tab", { name: "文稿", exact: true }).click();
      const gameDocuments = gameStudio.getByRole("navigation", { name: "游戏创作文稿" });
      await gameDocuments.waitFor({ state: "visible", timeout: 10_000 });
      const gameDesignPath = `game-adaptations/${generatedGameId}/design/GAME_DESIGN.md`;
      const gameDesignButton = gameDocuments.getByRole("button", { name: gameDesignPath, exact: true });
      if (await gameDesignButton.getAttribute("title") !== gameDesignPath) throw new Error("Game document navigation hid its authoritative project path.");
      await gameDesignButton.click();
      await gameStudio.getByRole("heading", { name: "选择与玩法", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      await gameStudio.getByRole("button", { name: "编辑文稿", exact: true }).click();
      const gameDesignEditor = gameStudio.getByRole("textbox", { name: gameDesignPath, exact: true });
      const originalGameDesign = await gameDesignEditor.inputValue();
      const savedGameDesign = `${originalGameDesign}\n<!-- game document native smoke -->\n`;
      await gameDesignEditor.fill(savedGameDesign);
      for (const [mode, label] of [["story", "小说"], ["drama", "短剧"], ["video", "视频"]] as const) {
        await gameStudio.getByRole("tab", { name: label, exact: true }).click();
        await assertActiveWorkbench(mode);
        await page.getByRole("tablist", { name: "创作工作台", exact: true }).getByRole("tab", { name: "游戏", exact: true }).click();
        await assertActiveWorkbench("game");
        await gameTabs.getByRole("tab", { name: "文稿", exact: true }).click();
        await gameDesignButton.click();
        if (!await gameDesignEditor.isVisible()) await gameStudio.getByRole("button", { name: "编辑文稿", exact: true }).click();
        if (await gameDesignEditor.inputValue() !== savedGameDesign) throw new Error(`Game document draft was lost after visiting ${label}.`);
      }
      const saveGameDocument = gameStudio.getByRole("button", { name: "保存文稿", exact: true });
      await saveGameDocument.click();
      await gameStudio.getByText("本地草稿 · 尚未保存", { exact: true }).waitFor({ state: "detached", timeout: 10_000 });
      if (await readFile(join(storyRoot, gameDesignPath), "utf8") !== savedGameDesign) throw new Error("Game document save did not reach the project file.");

      const gameDesignUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(gameSession.sessionId)}&path=${encodeURIComponent(gameDesignPath)}`;
      const conflictGameDesignResponse = await dshFetch(gameDesignUrl);
      const conflictGameDesign = await conflictGameDesignResponse.json() as { readonly content?: string; readonly version?: string };
      if (!conflictGameDesignResponse.ok || conflictGameDesign.version === undefined) throw new Error("Could not prepare game document conflict fixture.");
      await gameDesignEditor.fill(`${savedGameDesign}\n本地冲突草稿\n`);
      const externalGameDesign = `${savedGameDesign}\n磁盘并发修改\n`;
      const externalGameDesignResponse = await dshFetch(gameDesignUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: externalGameDesign, baseVersion: conflictGameDesign.version })
      });
      const externalGameDesignPayload = await externalGameDesignResponse.json() as { readonly version?: string };
      if (!externalGameDesignResponse.ok || externalGameDesignPayload.version === undefined) throw new Error("Could not stage a concurrent game document update.");
      await gameStudio.getByRole("button", { name: "保存文稿", exact: true }).click();
      const gameConflict = gameStudio.getByRole("alert").filter({ hasText: gameDesignPath });
      await gameConflict.waitFor({ state: "visible", timeout: 10_000 });
      await gameConflict.getByRole("button", { name: "载入磁盘版本", exact: true }).click();
      await gameConflict.getByRole("button", { name: "确认覆盖本地草稿", exact: true }).click();
      if (await gameDesignEditor.inputValue() !== externalGameDesign) throw new Error("Game document conflict resolution did not use the authoritative disk version.");
      const restoredGameDesignResponse = await dshFetch(gameDesignUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: originalGameDesign, baseVersion: externalGameDesignPayload.version })
      });
      if (!restoredGameDesignResponse.ok) throw new Error("Could not restore the game document conflict fixture.");

      await gameTabs.getByRole("tab", { name: "试玩", exact: true }).click();
      if (await generatedIframe.getAttribute("data-e2e-instance") !== "generated-preserved") {
        throw new Error("Preview/Canvas/Document switching remounted the generated game iframe.");
      }
      await requireGeneratedInput("after Preview/Design restoration");
      const generatedBrowserFrame = page.frames().find((frame) => frame.url().includes("/oh-story/game-preview/"));
      if (generatedBrowserFrame === undefined) throw new Error("Generated workspace game frame was not attached.");
      const previewEscapeBlocked = await generatedBrowserFrame.evaluate(async (sessionId) => {
        try {
          await fetch(`/api/oh-story/workspace?sessionId=${encodeURIComponent(sessionId)}`);
          return false;
        } catch { return true; }
      }, gameSession.sessionId);
      if (!previewEscapeBlocked) throw new Error("Generated game CSP allowed access to the workspace API outside its preview asset prefix.");
      await projectSelect.selectOption(altGameId);
      if (!await projectSelect.inputValue().then((value) => value === altGameId)) {
        throw new Error("Game Studio did not select the second workspace game.");
      }
      await gameTabs.getByRole("tab", { name: "创作画布", exact: true }).click();
      const altBriefPath = `game-adaptations/${altGameId}/PRODUCT_BRIEF.md`;
      await gameCanvas.locator(`article.oh-game-canvas-node:has(button[data-document-path=${JSON.stringify(altBriefPath)}])`).waitFor({ state: "visible", timeout: 10_000 });
      if (await gameBriefNode.count() !== 0 || await gameCanvas.getByText("DSH Game Studio Smoke", { exact: false }).count() !== 0) {
        throw new Error("Switching game projects leaked generated-project documents or canvas state into the second game.");
      }
      await projectSelect.selectOption(generatedGameId);
      await gameTabs.getByRole("tab", { name: "创作画布", exact: true }).click();
      await gameBriefNode.waitFor({ state: "visible", timeout: 10_000 });
      if (await gameBriefNode.evaluate((element) => (element as HTMLElement).style.left) !== movedBriefLeft) {
        throw new Error("Returning to a workspace game lost its project-isolated canvas layout.");
      }
      await projectSelect.selectOption(altGameId);
      await gameTabs.getByRole("tab", { name: "试玩", exact: true }).click();
      const gameFrame = page.frameLocator(`iframe[title="《${altGameTitle}》可试玩预览"]`);
      const startGame = gameFrame.locator("#start:enabled");
      await startGame.waitFor({ state: "visible", timeout: 30_000 });
      const gameScroller = page.locator(WORKBENCH_SCROLLER);
      const gameChat = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`);
      const expandGameChat = gameStudio.getByRole("button", { name: "展开原生 Chat", exact: true });
      if (await expandGameChat.isVisible()) await expandGameChat.click();
      await gameStudio.getByRole("button", { name: "收起原生 Chat", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      const [studioBox, gameChatBox] = await Promise.all([gameStudio.boundingBox(), gameChat.boundingBox()]);
      if (studioBox === null || gameChatBox === null
        || await gameScroller.getAttribute("data-oh-story-workbench") !== "game"
        || studioBox.x + studioBox.width > gameChatBox.x + 1
        || studioBox.width <= gameChatBox.width) {
        throw new Error(`Game Studio did not render as preview-left/chat-right: ${JSON.stringify({ studioBox, gameChatBox })}`);
      }
      await prepareDemoSurface(page);
      await captureGameEvidence(page, "game-studio-title");
      await captureDemoFrame(page, "game", 1);
      await startGame.click();
      // A real game's quick-save goes through the sandboxed preview's localStorage.
      const gameOpening = gameFrame.locator("#text");
      await gameOpening.filter({ hasText: "第一幕" }).waitFor({ state: "visible", timeout: 10_000 });
      await gameFrame.getByRole("button", { name: "快存", exact: true }).click();
      await gameOpening.click();
      await gameOpening.click();
      await gameOpening.filter({ hasText: "第三幕" }).waitFor({ state: "visible", timeout: 10_000 });
      await gameFrame.getByRole("button", { name: "快读", exact: true }).click();
      await gameOpening.filter({ hasText: "第一幕" }).waitFor({ state: "visible", timeout: 10_000 });
      const gameIframe = page.locator(`iframe[title="《${altGameTitle}》可试玩预览"]`);
      await gameIframe.evaluate((element) => { element.setAttribute("data-e2e-instance", "alt-game-preserved"); });
      await captureGameEvidence(page, "game-studio-playable");
      await captureDemoFrame(page, "game", 2);
      await gameTabs.getByRole("tab", { name: "文稿", exact: true }).click();
      await gameStudio.locator(".oh-game-documents").waitFor({ state: "visible", timeout: 10_000 });
      await captureGameEvidence(page, "game-studio-design");
      await captureDemoFrame(page, "game", 3);
      await gameTabs.getByRole("tab", { name: "试玩", exact: true }).click();
      if (await gameIframe.getAttribute("data-e2e-instance") !== "alt-game-preserved") {
        throw new Error("Preview/Design switching remounted the second game's iframe.");
      }
      await gameOpening.waitFor({ state: "visible", timeout: 10_000 });
      const fullscreenButton = gameStudio.getByRole("button", { name: "全屏试玩", exact: true });
      await fullscreenButton.click();
      await page.waitForFunction(() => document.fullscreenElement?.classList.contains("oh-game-preview-shell") === true);
      await page.evaluate(async () => { await document.exitFullscreen(); });
      await page.waitForFunction(() => document.fullscreenElement === null);
      await assertElementFocused(fullscreenButton, "Exiting fullscreen did not restore focus to the fullscreen control.");

      await page.setViewportSize({ width: 500, height: 900 });
      await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === "compact");
      const compactGameTabs = page.getByRole("group", { name: "窄屏游戏工作台" });
      await compactGameTabs.waitFor({ state: "visible", timeout: 10_000 });
      const compactStudioTab = compactGameTabs.getByRole("button", { name: "制作", exact: true });
      const compactChatTab = compactGameTabs.getByRole("button", { name: "对话", exact: true });
      const compactAria = await compactSwitchContract(page, compactStudioTab, compactChatTab);
      const compactGameOverflow = await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - document.documentElement.clientWidth);
      const compactGameBoxes = await Promise.all([
        gameStudio.boundingBox(),
        gameStudio.locator(".oh-game-toolbar").boundingBox(),
        projectSelect.boundingBox(),
        gameTabs.boundingBox(),
        compactGameTabs.boundingBox()
      ]);
      if (!compactSwitchHolds(compactAria) || compactGameOverflow > 1 || compactGameBoxes.some((box) => box === null)
        || compactGameBoxes.some((box) => box !== null && (box.x < -1 || box.x + box.width > 501))) {
        throw new Error(`500px Game Studio clipped controls or broke its tab contract: ${JSON.stringify({ compactAria, compactGameOverflow, compactGameBoxes })}`);
      }
      if (await gameStudio.locator(".oh-game-chat-toggle").isVisible()) throw new Error("500px Game Studio repeated the 制作/对话 switch with a Chat button.");
      const [, compactGameToolbar, compactGameProject, compactGameViews] = compactGameBoxes;
      if (!compactGameToolbar || !compactGameProject || !compactGameViews || compactGameToolbar.height > 100 || Math.abs(compactGameProject.y + compactGameProject.height / 2 - compactGameViews.y - compactGameViews.height / 2) > 4) {
        throw new Error(`500px Game Studio stacked its project and view controls: ${JSON.stringify(compactGameBoxes)}`);
      }
      const compactGameModeTabs = gameStudio.getByRole("tablist", { name: "创作工作台" });
      const compactSwitcher = await compactGameTabs.boundingBox();
      const compactModes = await compactGameModeTabs.boundingBox();
      if (compactSwitcher === null || compactModes === null || compactModes.x + compactModes.width > compactSwitcher.x) throw new Error("500px workbench tabs ran under the 制作/对话 switch.");
      await compactChatTab.click();
      const composer = page.locator(`${COMPOSER_SEAT} textarea, ${COMPOSER_SEAT} [contenteditable="true"]`).first();
      await composer.waitFor({ state: "visible", timeout: 10_000 });
      await composer.fill("窄屏对话草稿");
      if (!await composer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value === "窄屏对话草稿" : element.textContent === "窄屏对话草稿")) {
        throw new Error("500px Game Studio Chat pane did not accept Composer input.");
      }
      await compactStudioTab.click();
      await gameStudio.waitFor({ state: "visible", timeout: 10_000 });
      await compactChatTab.click();
      if (!await composer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value === "窄屏对话草稿" : element.textContent === "窄屏对话草稿")) {
        throw new Error("500px 制作/对话 switching lost the Composer draft.");
      }
      await composer.fill("");
      await compactStudioTab.click();
      await gameStudio.waitFor({ state: "visible", timeout: 10_000 });
      if (await gameIframe.getAttribute("data-e2e-instance") !== "alt-game-preserved"
        || await nativeGameChat.getAttribute("data-game-native-smoke") !== "persistent") {
        throw new Error("Compact Studio/Chat switching remounted the game iframe or native Chat.");
      }
      await gameOpening.waitFor({ state: "visible", timeout: 10_000 });
      await captureGameEvidence(page, "game-studio-compact");
      await page.setViewportSize({ width: 1_440, height: 900 });
      await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === "wide");
      await gameStudio.getByRole("tab", { name: "小说", exact: true }).click();
      await storyTree.waitFor({ state: "visible", timeout: 10_000 });
      await page.getByRole("tablist", { name: "创作工作台" }).getByRole("tab", { name: "游戏", exact: true }).click();
      await gameStudio.waitFor({ state: "visible", timeout: 10_000 });
      if (await gameIframe.getAttribute("data-e2e-instance") !== "alt-game-preserved"
        || await nativeGameChat.getAttribute("data-game-native-smoke") !== "persistent") {
        throw new Error("Novel/Game switching remounted the active game iframe or native Chat.");
      }
      await gameOpening.waitFor({ state: "visible", timeout: 10_000 });
      if (!useRealDeepSeek) {
        await projectSelect.selectOption(generatedGameId);
        await generatedFrame.getByRole("button", { name: "试玩成功", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
        await generatedFrame.locator("#play:enabled").waitFor({ state: "visible", timeout: 10_000 });
        await Promise.all([
          page.evaluate(() => new Promise<void>((accept) => { requestAnimationFrame(() => { requestAnimationFrame(() => { accept(); }); }); })),
          generatedFrame.locator("#play:enabled").evaluate(() => new Promise<void>((accept) => { requestAnimationFrame(() => { requestAnimationFrame(() => { accept(); }); }); }))
        ]);
        // Selecting a different project intentionally creates a fresh iframe.
        // Diagnose this click against that instance, not the discarded first one.
        await generatedIframe.evaluate((element) => {
          element.setAttribute("data-e2e-instance", "generated-return-input");
          element.closest("[data-oh-story-session-slot]")?.setAttribute("data-e2e-anchor", "game-return-input");
          element.closest(".oh-story-split-surface")?.setAttribute("data-e2e-surface", "game-return-input");
        });
        inputBeforeClick = await generatedInputState();
        await generatedFrame.getByRole("button", { name: "试玩成功", exact: true }).click();
        await requireGeneratedInput("after returning from the second game");
        await generatedIframe.evaluate((element) => { element.setAttribute("data-e2e-instance", "new-build-preserved"); });
        inputBeforeClick = await generatedInputState();
        const beforeGameUpdate = (await sessionEvents(origin, gameSession.sessionId)).at(-1)?.seq ?? -1;
        await rpc(origin, "session/prompt", {
          request: {
            requestId: crypto.randomUUID(),
            sessionId: gameSession.sessionId,
            mode: "queue",
            content: [{ type: "text", text: gameUpdatePrompt }]
          }
        });
        await waitForCompletedTurn(origin, gameSession.sessionId, beforeGameUpdate);
        await page.getByText("新版本已就绪 · 由你决定何时载入", { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
        if (await generatedIframe.getAttribute("data-e2e-instance") !== "new-build-preserved") {
          throw new Error("A newly built preview silently remounted after the game iframe lost focus.");
        }
        await requireGeneratedInput("after pending build completion");
        await gameStudio.getByRole("button", { name: "载入新版本", exact: true }).click();
        await generatedFrame.getByRole("button", { name: "试玩成功", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
        if (await generatedIframe.getAttribute("data-e2e-instance") !== null) {
          throw new Error("Explicit new-version loading did not replace the generated game iframe.");
        }
      }
      if (videoSession === undefined) {
        await gameStudio.getByRole("tab", { name: "视频", exact: true }).click();
      } else {
        await selectSession(page, storyWorkspace.workspace.title, videoSessionTitle);
        await page.getByRole("tablist", { name: "创作工作台" }).getByRole("tab", { name: "视频", exact: true }).click();
      }
      const videoStudio = page.locator(".oh-video-studio");
      await videoStudio.waitFor({ state: "visible", timeout: 10_000 });
      const videoProject = videoStudio.getByRole("combobox", { name: "视频项目", exact: true });
      const videoProjectValues = await videoProject.locator("option").evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
      if (await videoProject.inputValue() !== "smoke-recap" || !videoProjectValues.includes("smoke-recap") || !videoProjectValues.includes("smoke-recap-alt")) {
        throw new Error(`Video Studio did not discover the manifest-driven smoke project: ${JSON.stringify(videoProjectValues)}`);
      }
      const videoTabs = videoStudio.getByRole("tablist", { name: "视频工作台", exact: true });
      for (const label of ["预览", "创作画布", "文稿"]) {
        if (await videoTabs.getByRole("tab", { name: label, exact: true }).count() !== 1) throw new Error(`Video Studio missed ${label}.`);
      }
      const videoChatToggle = videoStudio.getByRole("button", { name: "Chat", exact: true });
      if (await videoChatToggle.getAttribute("aria-expanded") !== "false") throw new Error("Video Studio did not start with Chat collapsed.");
      const recapPlayer = videoStudio.locator(".oh-video-player-stage > video");
      await recapPlayer.waitFor({ state: "visible", timeout: 10_000 });
      await page.waitForFunction(() => (document.querySelector(".oh-video-studio video") as HTMLVideoElement | null)?.readyState !== 0);
      if (await page.locator(WORKBENCH_SCROLLER).getAttribute("data-oh-story-workbench") !== "video") throw new Error("Video Studio did not claim the native conversation layout.");
      await prepareDemoSurface(page);
      await captureDemoFrame(page, "video", 1);
      if (await videoStudio.getByText(/视频解说|段落概览|在画布里看故事|讨论这一段|边看画面|文稿用于定位|完整文稿|已载入/u).count() !== 0 || await videoStudio.locator(".oh-video-player-caption").count() !== 0) {
        throw new Error("Video preview kept a removed heading, information bar or explanatory line.");
      }
      for (const label of ["解说稿", "讨论当前画面", "全屏预览", "制作详情"]) {
        if (!await videoStudio.getByRole("button", { name: label, exact: true }).isVisible()) throw new Error(`Video preview lost its ${label} action.`);
      }
      if (!await videoStudio.getByRole("link", { name: "导出视频", exact: true }).isVisible()) throw new Error("Video preview lost its export action.");
      const scriptToggle = videoStudio.getByRole("button", { name: "解说稿", exact: true });
      const scriptPanel = videoStudio.getByRole("complementary", { name: "分段解说稿", exact: true });
      await scriptToggle.click();
      await scriptPanel.waitFor({ state: "hidden", timeout: 10_000 });
      await scriptToggle.click();
      await scriptPanel.waitFor({ state: "visible", timeout: 10_000 });
      const versionTabs = videoStudio.getByRole("tablist", { name: "预览版本", exact: true });
      for (const label of ["原片", "剪后片", "成片"]) {
        if (await versionTabs.getByRole("tab", { name: label, exact: true }).count() !== 1) throw new Error(`Video Studio missed ${label}.`);
      }

      const videoSegment = videoStudio.locator("article.oh-video-script-segment[data-segment-id]").first();
      await videoSegment.waitFor({ state: "visible", timeout: 10_000 });
      if (!await videoSegment.getByText("视频工作台烟测", { exact: true }).isVisible()
        || !await videoSegment.getByText("输出 00:00–00:02", { exact: true }).isVisible()) {
        throw new Error("Video Studio did not project the authoritative narration onto the output clock.");
      }
      await videoSegment.getByRole("button", { name: "原片 00:02–00:04", exact: true }).click();
      await page.waitForFunction(() => {
        const element = document.querySelector(".oh-video-studio video") as HTMLVideoElement | null;
        return element !== null && element.readyState >= 2 && !element.seeking && element.paused && Math.abs(element.currentTime - 2) < 0.2;
      });
      if (await versionTabs.getByRole("tab", { name: "原片", exact: true }).getAttribute("aria-selected") !== "true") {
        throw new Error("Source-time navigation did not load the source preview.");
      }
      await videoStudio.locator(".oh-video-player-caption").getByText("核对 00:02–00:04", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      if (await videoStudio.getByRole("button", { name: "讨论这一段", exact: true }).count() !== 0 || await videoStudio.getByText("正在核对这段解说").count() !== 0) {
        throw new Error("Locating a segment brought back the removed current-segment bar.");
      }
      await videoSegment.locator("button.oh-video-segment-jump").click();
      await page.waitForFunction(() => {
        const element = document.querySelector(".oh-video-studio video") as HTMLVideoElement | null;
        return element !== null && element.readyState >= 2 && !element.seeking && element.paused && element.currentTime < 0.2;
      });
      if (await versionTabs.getByRole("tab", { name: "成片", exact: true }).getAttribute("aria-selected") !== "true") {
        throw new Error("Output-time navigation did not return to the final preview.");
      }

      await recapPlayer.evaluate((element) => {
        element.setAttribute("data-video-native-smoke", "tabs-preserved");
        const video = element as HTMLVideoElement; video.currentTime = 0.75; video.pause();
      });
      await page.waitForFunction(() => {
        const element = document.querySelector(".oh-video-player-stage > video") as HTMLVideoElement | null;
        return element !== null && element.readyState >= 2 && !element.seeking && Math.abs(element.currentTime - 0.75) < 0.2;
      });
      await videoTabs.getByRole("tab", { name: "创作画布", exact: true }).click();
      const videoCanvas = videoStudio.getByRole("application", { name: "视频创作无限画布视野" });
      await videoCanvas.waitFor({ state: "visible", timeout: 10_000 });
      const canvasPlayerState = {
        marker: await recapPlayer.getAttribute("data-video-native-smoke"),
        time: await recapPlayer.evaluate((element) => (element as HTMLVideoElement).currentTime),
        source: await recapPlayer.getAttribute("src")
      };
      if (canvasPlayerState.marker !== "tabs-preserved" || Math.abs(canvasPlayerState.time - 0.75) > 0.2) {
        throw new Error(`Preview/Canvas switching remounted or reset the video element: ${JSON.stringify(canvasPlayerState)}`);
      }
      const videoCanvasNodes = videoCanvas.locator("article.oh-game-canvas-node");
      if (await videoCanvasNodes.count() !== 4) throw new Error(`Video canvas did not project its four evidence-backed nodes: ${String(await videoCanvasNodes.count())}.`);
      const narrationNode = videoCanvasNodes.filter({ hasText: "解说第 1 段" });
      await narrationNode.waitFor({ state: "visible", timeout: 10_000 });
      const narrationNodeBox = await narrationNode.boundingBox();
      if (narrationNodeBox === null) throw new Error("Video narration node could not be dragged.");
      const narrationLeftBefore = await narrationNode.evaluate((element) => (element as HTMLElement).style.left);
      await page.mouse.move(narrationNodeBox.x + 24, narrationNodeBox.y + 24);
      await page.mouse.down();
      await page.mouse.move(narrationNodeBox.x + 104, narrationNodeBox.y + 64, { steps: 4 });
      await page.mouse.up();
      const narrationLeftAfter = await narrationNode.evaluate((element) => (element as HTMLElement).style.left);
      if (narrationLeftAfter === narrationLeftBefore) throw new Error("Pointer dragging did not move the video canvas node.");
      await captureDemoFrame(page, "video", 2);

      await videoProject.selectOption("smoke-recap-alt");
      await page.waitForFunction(() => (document.querySelector('.oh-video-studio select[aria-label="视频项目"]') as HTMLSelectElement | null)?.value === "smoke-recap-alt");
      const alternateNarrationNode = videoCanvas.locator("article.oh-game-canvas-node").filter({ hasText: "解说第 1 段" });
      await alternateNarrationNode.waitFor({ state: "visible", timeout: 10_000 });
      if (await alternateNarrationNode.evaluate((element) => (element as HTMLElement).style.left) === narrationLeftAfter) {
        throw new Error("Video canvas positions leaked into another project.");
      }
      await videoProject.selectOption("smoke-recap");
      await narrationNode.waitFor({ state: "visible", timeout: 10_000 });
      if (await narrationNode.evaluate((element) => (element as HTMLElement).style.left) !== narrationLeftAfter) {
        throw new Error("Video canvas did not restore the project's own node positions.");
      }
      // Changing projects deliberately remounts VideoWorkspace. Establish a new
      // baseline before checking that tabs within this project preserve its player.
      await recapPlayer.evaluate((element) => {
        element.setAttribute("data-video-native-smoke", "tabs-preserved");
        const video = element as HTMLVideoElement; video.currentTime = 0.75; video.pause();
      });
      await page.waitForFunction(() => {
        const element = document.querySelector(".oh-video-player-stage > video") as HTMLVideoElement | null;
        return element !== null && element.readyState >= 2 && !element.seeking && Math.abs(element.currentTime - 0.75) < 0.2;
      });

      await videoTabs.getByRole("tab", { name: "文稿", exact: true }).click();
      const videoDocuments = videoStudio.getByRole("navigation", { name: "视频创作文稿" });
      await videoDocuments.waitFor({ state: "visible", timeout: 10_000 });
      const documentPlayerState = {
        marker: await recapPlayer.getAttribute("data-video-native-smoke"),
        time: await recapPlayer.evaluate((element) => (element as HTMLVideoElement).currentTime),
        source: await recapPlayer.getAttribute("src")
      };
      if (documentPlayerState.marker !== "tabs-preserved" || Math.abs(documentPlayerState.time - 0.75) > 0.2) {
        throw new Error(`Preview/Canvas/Documents switching remounted or reset the video element: ${JSON.stringify(documentPlayerState)}`);
      }
      await videoDocuments.getByRole("button", { name: /^解说稿(?:\s*尚未保存)?$/u }).click();
      await videoStudio.getByRole("button", { name: "编辑解说", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      await videoStudio.getByRole("button", { name: "编辑解说", exact: true }).click();
      const narrationEditor = videoStudio.getByRole("textbox", { name: "第 1 段解说", exact: true });
      await narrationEditor.waitFor({ state: "visible", timeout: 10_000 });
      const narrationPath = "video-recaps/smoke-recap/work/narration.json";
      const narrationFile = join(storyRoot, narrationPath);
      const originalNarrationContent = await readFile(narrationFile, "utf8");
      const originalNarration = JSON.parse(originalNarrationContent) as readonly Record<string, unknown>[];
      await narrationEditor.fill("视频工作台烟测改稿");
      for (const [mode, label] of [["story", "小说"], ["drama", "短剧"], ["game", "游戏"]] as const) {
        await videoStudio.getByRole("tab", { name: label, exact: true }).click();
        await assertActiveWorkbench(mode);
        await page.getByRole("tablist", { name: "创作工作台", exact: true }).getByRole("tab", { name: "视频", exact: true }).click();
        await assertActiveWorkbench("video");
        await videoTabs.getByRole("tab", { name: "文稿", exact: true }).click();
        await videoDocuments.getByRole("button", { name: /^解说稿(?:\s*尚未保存)?$/u }).click();
        if (!await narrationEditor.isVisible()) await videoStudio.getByRole("button", { name: "编辑解说", exact: true }).click();
        if (await narrationEditor.inputValue() !== "视频工作台烟测改稿") throw new Error(`Video document draft was lost after visiting ${label}.`);
      }
      await videoStudio.getByRole("button", { name: "保存文稿", exact: true }).click();
      await videoStudio.getByText("改稿草稿 · 尚未保存", { exact: true }).waitFor({ state: "detached", timeout: 10_000 });
      const savedNarration = JSON.parse(await readFile(narrationFile, "utf8")) as readonly Record<string, unknown>[];
      if (savedNarration[0]?.narration !== "视频工作台烟测改稿"
        || JSON.stringify({ ...savedNarration[0], narration: originalNarration[0]?.narration }) !== JSON.stringify(originalNarration[0])) {
        throw new Error(`Narration editing changed timing or metadata: ${JSON.stringify(savedNarration)}`);
      }

      const activeVideoSessionId = videoSession?.sessionId ?? gameSession.sessionId;
      const narrationUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(activeVideoSessionId)}&path=${encodeURIComponent(narrationPath)}`;
      const narrationConflictBaseResponse = await dshFetch(narrationUrl);
      const narrationConflictBase = await narrationConflictBaseResponse.json() as { readonly content?: string; readonly version?: string };
      if (!narrationConflictBaseResponse.ok || narrationConflictBase.content === undefined || narrationConflictBase.version === undefined) throw new Error("Could not prepare video narration conflict fixture.");
      await narrationEditor.fill("本地视频冲突草稿");
      const externalNarration = JSON.parse(narrationConflictBase.content) as Record<string, unknown>[];
      externalNarration[0] = { ...externalNarration[0], narration: "磁盘并发视频改稿" };
      const externalNarrationContent = `${JSON.stringify(externalNarration, null, 2)}\n`;
      const externalNarrationResponse = await dshFetch(narrationUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: externalNarrationContent, baseVersion: narrationConflictBase.version })
      });
      const externalNarrationPayload = await externalNarrationResponse.json() as { readonly version?: string };
      if (!externalNarrationResponse.ok || externalNarrationPayload.version === undefined) throw new Error("Could not stage a concurrent video narration update.");
      await videoStudio.getByRole("button", { name: "保存文稿", exact: true }).click();
      const narrationConflict = videoStudio.getByRole("alert").filter({ hasText: narrationPath });
      await narrationConflict.waitFor({ state: "visible", timeout: 10_000 });
      await narrationConflict.getByRole("button", { name: "载入磁盘版本", exact: true }).click();
      await narrationConflict.getByRole("button", { name: "确认覆盖本地草稿", exact: true }).click();
      if (await narrationEditor.inputValue() !== "磁盘并发视频改稿") throw new Error("Narration conflict resolution did not load the authoritative disk version.");
      const externalNarrationRow = JSON.parse(await readFile(narrationFile, "utf8")) as readonly Record<string, unknown>[];
      if (JSON.stringify({ ...externalNarrationRow[0], narration: originalNarration[0]?.narration }) !== JSON.stringify(originalNarration[0])) {
        throw new Error("Concurrent narration update did not preserve unknown metadata.");
      }
      const restoreNarration = await dshFetch(narrationUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: originalNarrationContent, baseVersion: externalNarrationPayload.version })
      });
      if (!restoreNarration.ok) throw new Error("Could not restore the video narration conflict fixture.");
      await captureDemoFrame(page, "video", 3);

      await videoTabs.getByRole("tab", { name: "预览", exact: true }).click();
      if (await recapPlayer.getAttribute("data-video-native-smoke") !== "tabs-preserved") throw new Error("Returning to Preview replaced the loaded video.");
      await videoChatToggle.click();
      const nativeVideoChat = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`).first();
      await nativeVideoChat.waitFor({ state: "visible", timeout: 10_000 });
      const videoComposer = page.locator(`${COMPOSER_SEAT} textarea, ${COMPOSER_SEAT} [contenteditable="true"]`).first();
      await videoComposer.fill("先保留这段视频讨论草稿");
      await videoChatToggle.click();
      await videoSegment.getByRole("button", { name: "讨论第 1 段", exact: true }).click();
      await nativeVideoChat.waitFor({ state: "visible", timeout: 10_000 });
      const retainedVideoDraft = await videoComposer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent);
      if (retainedVideoDraft !== "先保留这段视频讨论草稿") throw new Error("Continuing a video segment in Chat overwrote the user's existing draft.");
      const retainedVideoContext = page.getByRole("complementary", { name: "带到 Chat 的讨论内容", exact: true });
      await retainedVideoContext.waitFor({ state: "visible", timeout: 10_000 });
      await retainedVideoContext.getByRole("button", { name: "关闭讨论内容", exact: true }).click();
      await videoComposer.fill("");
      await videoChatToggle.click();

      await recapPlayer.evaluate((element) => {
        element.setAttribute("data-video-native-smoke", "pending-preserved");
        const video = element as HTMLVideoElement; video.currentTime = 0.65; video.pause();
      });
      await page.waitForFunction(() => {
        const element = document.querySelector(".oh-video-player-stage > video") as HTMLVideoElement | null;
        return element !== null && element.readyState >= 2 && !element.seeking && Math.abs(element.currentTime - 0.65) < 0.2;
      });
      if (!useRealDeepSeek) {
        const assemblyUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(activeVideoSessionId)}&path=${encodeURIComponent(videoUpdatePath)}`;
        const assemblyBaseResponse = await dshFetch(assemblyUrl);
        const assemblyBase = await assemblyBaseResponse.json() as { readonly content?: string; readonly version?: string };
        if (!assemblyBaseResponse.ok || assemblyBase.content === undefined || assemblyBase.version === undefined) throw new Error("Could not prepare the pending video version fixture.");
        const stagedAssemblyResponse = await dshFetch(assemblyUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ content: assemblyBase.content.replace("recap_smoke.mp4", "recap_smoke_v2.mp4"), baseVersion: assemblyBase.version })
        });
        if (!stagedAssemblyResponse.ok) throw new Error(`Could not stage the pending video version: ${String(stagedAssemblyResponse.status)}.`);
        const beforeVideoUpdate = (await sessionEvents(origin, activeVideoSessionId)).at(-1)?.seq ?? -1;
        await rpc(origin, "session/prompt", {
          request: {
            requestId: crypto.randomUUID(), sessionId: activeVideoSessionId, mode: "queue",
            content: [{ type: "text", text: videoUpdatePrompt }]
          }
        });
        await waitForCompletedTurn(origin, activeVideoSessionId, beforeVideoUpdate);
        const tabAfterVideoUpdate = await videoTabs.getByRole("tab", { selected: true }).allTextContents();
        const playerAfterVideoUpdate = {
          marker: await recapPlayer.getAttribute("data-video-native-smoke"),
          time: await recapPlayer.evaluate((element) => (element as HTMLVideoElement).currentTime),
          source: await recapPlayer.getAttribute("src")
        };
        const updatedAssemblyResponse = await dshFetch(assemblyUrl);
        const updatedAssembly = await updatedAssemblyResponse.json() as { readonly content?: string };
        const updatedWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(activeVideoSessionId)}`);
        const updatedWorkspace = await updatedWorkspaceResponse.json() as { readonly videos?: readonly { readonly id: string; readonly previews: readonly { readonly role: string; readonly path: string }[] }[] };
        const updatedFinal = updatedWorkspace.videos?.find((item) => item.id === "smoke-recap")?.previews.find((item) => item.role === "final");
        if (!updatedAssemblyResponse.ok || !updatedAssembly.content?.includes("recap_smoke_v2.mp4")
          || !updatedWorkspaceResponse.ok || updatedFinal?.path !== "video-recaps/smoke-recap/outputs/recap_smoke_v2.mp4") {
          throw new Error(`Video update did not reach the authoritative project: ${JSON.stringify({ tabAfterVideoUpdate, playerAfterVideoUpdate, updatedAssembly, updatedFinal })}`);
        }
        if (JSON.stringify(tabAfterVideoUpdate) !== JSON.stringify(["预览"])) {
          throw new Error(`A video build preempted the active workspace tab: ${JSON.stringify({ tabAfterVideoUpdate, playerAfterVideoUpdate })}`);
        }
        await videoStudio.getByText("新版本已准备好", { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
        const oldVideoSource = await recapPlayer.getAttribute("src") ?? "";
        if (!oldVideoSource.includes("recap_smoke.mp4") || oldVideoSource.includes("recap_smoke_v2.mp4")
          || await recapPlayer.getAttribute("data-video-native-smoke") !== "pending-preserved"
          || Math.abs(await recapPlayer.evaluate((element) => (element as HTMLVideoElement).currentTime) - 0.65) > 0.2) {
          throw new Error("A pending video build replaced or reset the loaded player before explicit consent.");
        }
        await videoStudio.getByRole("button", { name: "载入新版本", exact: true }).click();
        await page.waitForFunction(() => ((document.querySelector(".oh-video-studio video") as HTMLVideoElement | null)?.src ?? "").includes("recap_smoke_v2.mp4"));
        if (await recapPlayer.getAttribute("data-video-native-smoke") !== null) throw new Error("Explicit video version loading did not replace the old player DOM.");
      }

      await recapPlayer.evaluate((element) => { element.setAttribute("data-video-native-smoke", "compact-preserved"); });
      await page.setViewportSize({ width: 500, height: 900 });
      await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === "compact");
      const compactVideoTabs = page.getByRole("group", { name: "窄屏视频工作台" });
      await compactVideoTabs.waitFor({ state: "visible", timeout: 10_000 });
      const compactVideoStudioTab = compactVideoTabs.getByRole("button", { name: "制作", exact: true });
      const compactVideoChatTab = compactVideoTabs.getByRole("button", { name: "对话", exact: true });
      const compactVideoAria = await compactSwitchContract(page, compactVideoStudioTab, compactVideoChatTab);
      const compactVideoOverflow = await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - document.documentElement.clientWidth);
      const compactVideoBoxes = await Promise.all([videoStudio.boundingBox(), videoStudio.locator(".oh-video-toolbar").boundingBox(), videoProject.boundingBox(), videoTabs.boundingBox(), compactVideoTabs.boundingBox()]);
      if (!compactSwitchHolds(compactVideoAria) || compactVideoOverflow > 1 || compactVideoBoxes.some((box) => box === null)
        || compactVideoBoxes.some((box) => box !== null && (box.x < -1 || box.x + box.width > 501))) {
        throw new Error(`500px Video Studio clipped controls or broke its tab contract: ${JSON.stringify({ compactVideoAria, compactVideoOverflow, compactVideoBoxes })}`);
      }
      if (await videoChatToggle.isVisible()) throw new Error("500px Video Studio repeated the 制作/对话 switch with a Chat button.");
      const [, compactVideoToolbar, compactVideoProject, compactVideoViews] = compactVideoBoxes;
      if (!compactVideoToolbar || !compactVideoProject || !compactVideoViews || compactVideoToolbar.height > 110 || Math.abs(compactVideoProject.y + compactVideoProject.height / 2 - compactVideoViews.y - compactVideoViews.height / 2) > 4) {
        throw new Error(`500px Video Studio stacked its project and view controls: ${JSON.stringify(compactVideoBoxes)}`);
      }
      await compactVideoChatTab.focus();
      await compactVideoChatTab.press("Enter");
      await videoComposer.waitFor({ state: "visible", timeout: 10_000 });
      await videoComposer.fill("窄屏视频对话草稿");
      await compactVideoStudioTab.press("Enter");
      await videoStudio.waitFor({ state: "visible", timeout: 10_000 });
      await compactVideoChatTab.press("Enter");
      if (await videoComposer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent) !== "窄屏视频对话草稿") {
        throw new Error("500px 制作/对话 switching lost the video Composer draft.");
      }
      await videoComposer.fill("");
      await compactVideoStudioTab.press("Enter");
      await videoStudio.waitFor({ state: "visible", timeout: 10_000 });
      if (await recapPlayer.getAttribute("data-video-native-smoke") !== "compact-preserved") throw new Error("Compact Video Studio/Chat switching remounted the video player.");
      await page.setViewportSize({ width: 1_440, height: 900 });
      await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === "wide");
      await videoTabs.getByRole("tab", { name: "预览", exact: true }).click();
      if (await videoChatToggle.getAttribute("aria-expanded") !== "true") await videoChatToggle.click();
      await videoComposer.waitFor({ state: "visible", timeout: 10_000 });
      const chatOpenScriptToggle = videoStudio.getByRole("button", { name: "解说稿", exact: true });
      if (!await chatOpenScriptToggle.isVisible() || await videoStudio.getByRole("complementary", { name: "分段解说稿", exact: true }).isVisible()) {
        throw new Error("Opening native Chat did not collapse the script panel while keeping its toggle.");
      }
      await videoChatToggle.click();

      await videoStudio.getByRole("button", { name: "制作详情", exact: true }).click();
      const videoDetails = page.getByRole("dialog", { name: "视频制作详情" });
      await videoDetails.waitFor({ state: "visible", timeout: 10_000 });
      await videoDetails.locator("summary").filter({ hasText: "运行环境" }).click();
      await videoDetails.getByLabel("视频运行环境").getByText(/^Python /u).waitFor({ state: "visible", timeout: 10_000 });
      await videoDetails.getByRole("combobox", { name: "制作记录", exact: true }).selectOption("video-recaps/smoke-recap/work/recap_run_manifest.json");
      await videoDetails.getByText('"edit_mode": "cut"', { exact: false }).waitFor({ state: "visible", timeout: 10_000 });
      await captureDemoFrame(page, "video", 4);
      await videoDetails.getByRole("button", { name: "关闭", exact: true }).click();
      await videoStudio.getByRole("tab", { name: "小说", exact: true }).click();
      await storyTree.waitFor({ state: "visible", timeout: 10_000 });

      await selectSession(page, dramaWorkspace.workspace.title, dramaSessionTitle);
      // Reading drama files with a real model does not select a UI workbench.
      await page.getByRole("tablist", { name: "创作工作台" }).getByRole("tab", { name: "短剧", exact: true }).click();
      const dramaWorkbenchTabs = page.getByRole("tablist", { name: "创作工作台" });
      await dramaWorkbenchTabs.waitFor({ state: "visible", timeout: 10_000 });
      if (await dramaWorkbenchTabs.getByRole("tab", { name: "短剧", exact: true }).getAttribute("aria-selected") !== "true"
        || await dramaWorkbenchTabs.getByRole("tab", { name: "小说", exact: true }).count() !== 1
        || await dramaWorkbenchTabs.getByRole("tab", { name: "游戏", exact: true }).count() !== 1
        || await dramaWorkbenchTabs.getByRole("tab", { name: "视频", exact: true }).count() !== 1) {
        throw new Error("Drama workspace did not expose all four persistent creation workbenches.");
      }
      const dramaWorkspaceTabs = page.getByRole("tablist", { name: "短剧工作区" });
      const productionTabs = page.getByRole("tablist", { name: "短剧生产视图" });
      const episodeSelector = page.getByRole("combobox", { name: "选择短剧剧集" });
      const dramaSurface = page.locator('.oh-story-split-surface[data-workbench="drama"]');
      const dramaTreeShell = dramaSurface.locator(".oh-story-tree");
      const dramaScroller = page.locator(`${WORKBENCH_SCROLLER}[data-oh-story-workbench="drama"]`);
      const nativeDramaChat = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`).first();
      await productionTabs.waitFor({ state: "visible", timeout: 10_000 });
      await dramaScroller.waitFor({ state: "attached", timeout: 10_000 });
      await nativeDramaChat.waitFor({ state: "attached", timeout: 10_000 });
      await nativeDramaChat.evaluate((element) => { element.dataset.nativeSmokeMount = "persistent"; });
      if (!useRealDeepSeek && await page.getByRole("button", { name: "镜头清单", exact: true }).getAttribute("aria-pressed") !== "true") {
        throw new Error("The explicit Agent focus_target intent did not open its requested shot-list auxiliary view.");
      }
      if (!useRealDeepSeek && await page.locator(".oh-story-shot-card").filter({ hasText: productionIntentArgs.targetId }).first().getAttribute("data-selected") === null) {
        throw new Error("Agent production intent did not focus the requested semantic shot target.");
      }
      await dramaWorkspaceTabs.getByRole("tab", { name: "制作", exact: true }).click();
      const closedCanvasBox = await page.locator(".oh-story-production").boundingBox();
      if (await dramaWorkspaceTabs.getByRole("tab", { name: "制作", exact: true }).getAttribute("aria-selected") !== "true"
        || await episodeSelector.inputValue() !== "剧集/EP001"
        || await dramaTreeShell.getAttribute("aria-hidden") !== "true"
        || await page.getByRole("button", { name: "展开项目文稿", exact: true }).getAttribute("aria-expanded") !== "false"
        || await page.getByRole("button", { name: "展开原生 Chat", exact: true }).getAttribute("aria-expanded") !== "false"
        || await productionTabs.getByRole("tab").allTextContents().then((labels) => JSON.stringify(labels) !== JSON.stringify(["画布", "素材", "生成记录", "成片"]))
        || await productionTabs.getByRole("tab", { name: "画布", exact: true }).getAttribute("aria-selected") !== "true"
        || await page.locator(".oh-story-canvas article").count() < 12
        || await page.locator(".oh-story-canvas img.oh-story-media-preview").count() < 1
        || await page.locator(".oh-story-canvas video.oh-story-media-preview").count() < 1
        || closedCanvasBox === null) {
        throw new Error("Drama did not open on the real episode canvas with files and native Chat collapsed.");
      }
      await captureDramaEvidence(page, "01-default-canvas");
      await episodeSelector.selectOption("剧集/EP002");
      await page.locator('.oh-story-canvas article[title="来源条目：SHOT-EP002-001"]').waitFor({ state: "visible", timeout: 10_000 });
      if (await page.locator(".oh-story-canvas .oh-story-media-preview").count() !== 0) {
        throw new Error("The episode selector leaked EP001 media into the EP002 canvas.");
      }
      await episodeSelector.selectOption("剧集/EP001");
      await page.locator('.oh-story-canvas article[title="来源条目：SHOT-EP001-001"]').waitFor({ state: "visible", timeout: 10_000 });

      await page.getByRole("button", { name: "展开原生 Chat", exact: true }).click();
      const openedCanvasBox = await page.locator(".oh-story-production").boundingBox();
      if (openedCanvasBox === null || closedCanvasBox.width <= openedCanvasBox.width
        || await nativeDramaChat.getAttribute("data-native-smoke-mount") !== "persistent") {
        throw new Error(`Collapsing native Chat did not preserve its DOM while giving canvas more room: ${JSON.stringify({ closedCanvasBox, openedCanvasBox })}`);
      }
      const dramaComposer = page.locator(`${COMPOSER_SEAT} textarea, ${COMPOSER_SEAT} [contenteditable="true"]`).first();
      await dramaComposer.waitFor({ state: "visible", timeout: 10_000 });
      const protectedChatDraft = "保留这段创作草稿，不要让画布操作覆盖";
      await dramaComposer.fill(protectedChatDraft);
      await page.getByRole("button", { name: "收起原生 Chat", exact: true }).click();
      // The explicit Agent focus may have panned to shot 008; frame the canvas
      // before selecting its first story card rather than trying to scroll it.
      await page.getByRole("button", { name: "适应", exact: true }).click();
      await page.locator(".oh-story-canvas article").first().click();
      await page.getByRole("button", { name: "在 Chat 中继续", exact: true }).click();
      await page.getByRole("button", { name: "收起原生 Chat", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      const preservedChatDraft = await dramaComposer.evaluate((element) => element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent ?? "");
      if (await nativeDramaChat.getAttribute("data-native-smoke-mount") !== "persistent"
        || preservedChatDraft !== protectedChatDraft) {
        throw new Error("Continuing from canvas remounted native Chat or overwrote its existing draft.");
      }
      await captureDramaEvidence(page, "02-chat-expanded");
      await dramaComposer.fill("");

      await page.getByRole("button", { name: "展开项目文稿", exact: true }).click();
      const dramaTree = page.getByRole("navigation", { name: "短剧项目文件" });
      await dramaTree.waitFor({ state: "visible", timeout: 10_000 });
      await selectFile(page, "剧集/EP001/剧本.md");
      if (await dramaWorkspaceTabs.getByRole("tab", { name: "文稿", exact: true }).getAttribute("aria-selected") !== "true") {
        throw new Error("Opening a drama file did not switch from canvas to the document workspace.");
      }
      await episodeSelector.selectOption("剧集/EP002");
      await page.locator('.oh-story-canvas article[title="来源条目：SHOT-EP002-001"]').waitFor({ state: "visible", timeout: 10_000 });
      if (await page.locator(".oh-story-editor-path").getAttribute("title") !== "剧集/EP001/剧本.md") {
        throw new Error("Selecting an episode replaced the independently selected document.");
      }
      await episodeSelector.selectOption("剧集/EP001");
      await dramaWorkspaceTabs.getByRole("tab", { name: "文稿", exact: true }).click();
      await page.getByRole("tab", { name: "预览", exact: true }).click();
      await page.getByRole("article", { name: "剧集/EP001/剧本.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
      await page.getByText(dramaPrompt, { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
      if (!useRealDeepSeek) await page.getByText(dramaReply, { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      if (await page.getByText("This turn failed", { exact: false }).isVisible()) throw new Error("Drama Chat contains a failed turn.");
      if (!useRealDeepSeek) {
        const scroller = page.locator(WORKBENCH_SCROLLER);
        await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
        // A long answer read to the end must stay readable across a resize. The
        // seat overlaps the Chat column, so a reader carried out of the tail by a
        // reflow does not merely lose the bottom — the lines land behind the
        // Composer (#26).
        await rpc(origin, "session/prompt", { request: { requestId: crypto.randomUUID(), sessionId: dramaSession.sessionId, mode: "queue", content: [{ type: "text", text: longReplyPrompt }] } });
        await page.getByText(longReplyTail, { exact: false }).last().waitFor({ state: "visible", timeout: 30_000 });
        for (const size of [{ width: 1_440, height: 900 }, { width: 1_000, height: 900 }, { width: 1_200, height: 640 }, { width: 600, height: 800 }, { width: 1_440, height: 900 }]) {
          await page.setViewportSize(size);
          await page.waitForTimeout(400);
          const tail = await page.evaluate((marker) => {
            const scroll = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
              .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
            const seat = scroll === undefined
              ? undefined
              : Array.from(scroll.children).find((element): element is HTMLElement => element instanceof HTMLElement && element.hasAttribute("data-oh-story-composer"));
            const flow = scroll?.querySelector<HTMLElement>("[data-oh-story-chat-flow]");
            if (scroll === undefined || seat === undefined || flow == null) return { found: false };
            const marked = Array.from(flow.querySelectorAll<HTMLElement>("*"))
              .find((element) => element.children.length === 0 && (element.textContent ?? "").includes(marker));
            if (marked === undefined) return { found: false };
            const tailBox = marked.getBoundingClientRect();
            const seatBox = seat.getBoundingClientRect();
            return {
              found: true,
              coveredBySeat: tailBox.bottom > seatBox.top + 1,
              belowViewport: tailBox.bottom > scroll.getBoundingClientRect().bottom + 1,
              clearance: Number.parseFloat(getComputedStyle(flow).paddingBottom) - seatBox.height,
              distanceFromBottom: scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight
            };
          }, longReplyTail);
          if (!tail.found || tail.coveredBySeat === true || tail.belowViewport === true || (tail.clearance ?? 0) < 15) {
            throw new Error(`Long answer lost its tail at ${String(size.width)}x${String(size.height)}: ${JSON.stringify(tail)}`);
          }
        }
        // The same carry must not become a leash: a reader who scrolled up to
        // re-read stays where they put themselves when the layout changes.
        const held = await page.evaluate(() => {
          const scroll = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
            .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
          if (scroll === undefined) return undefined;
          scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: -600, bubbles: true }));
          scroll.scrollTop = Math.max(0, scroll.scrollTop - 600);
          return Math.round(scroll.scrollTop);
        });
        await page.setViewportSize({ width: 1_200, height: 820 });
        await page.waitForTimeout(400);
        const stillHeld = await page.evaluate(() => {
          const scroll = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
            .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
          return scroll === undefined ? undefined : { top: Math.round(scroll.scrollTop), fromBottom: Math.round(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight) };
        });
        if (held === undefined || stillHeld === undefined || stillHeld.fromBottom < 100) {
          throw new Error(`Resize dragged a reader back to the tail: ${JSON.stringify({ held, stillHeld })}`);
        }
        await page.setViewportSize({ width: 1_440, height: 900 });
        await page.waitForTimeout(300);
        // DSH 0.1.7 keeps a reader who scrolled up where they are when a new Turn starts (only a
        // Composer submission returns to the tail), so come back down the way that reader would
        // before checking what the streaming Todo covers.
        await page.evaluate(() => {
          const scroll = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
            .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
          if (scroll === undefined) return;
          scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: 100_000, bubbles: true }));
          scroll.scrollTop = scroll.scrollHeight;
        });
        await page.waitForTimeout(200);
        await rpc(origin, "session/prompt", { request: { requestId: crypto.randomUUID(), sessionId: dramaSession.sessionId, mode: "queue", content: [{ type: "text", text: todoLayoutPrompt }] } });
        const todo = page.locator('[data-testid="todo-panel"]');
        await todo.waitFor({ state: "visible", timeout: 30_000 });
        await todo.getByRole("button").click();
        await todo.locator("li").last().waitFor({ state: "attached", timeout: 20_000 });
        const measureTodoLayout = () => page.evaluate(({ rowSelector, flowSelector, flowKeyAttribute }) => {
          const scroller = Array.from(document.querySelectorAll<HTMLElement>("[data-oh-story-scroller]"))
            .find((element) => element.dataset.ohStoryWorkbench === "drama" && element.getBoundingClientRect().width > 0);
          const flow = scroller?.querySelector<HTMLElement>("[data-oh-story-chat-flow]");
          const seat = scroller === undefined
            ? undefined
            : Array.from(scroller.children).find((element): element is HTMLElement => element instanceof HTMLElement && element.hasAttribute("data-oh-story-composer"));
          // DSH may retain hidden/folding rows or auxiliary nodes at the end.
          // Measure the final rendered row in this flow, including its running status.
          const tail = flow === null || flow === undefined ? undefined : Array.from(
            flow.querySelectorAll<HTMLElement>(rowSelector)
          ).filter((element) => element.closest(flowSelector) === flow
            && element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0).at(-1);
          if (!(tail instanceof HTMLElement) || seat === undefined || flow === null || flow === undefined || scroller === undefined) {
            return { ready: false, scroller: scroller !== undefined, flow: flow !== null && flow !== undefined, seat: seat !== undefined, tail: tail?.tagName };
          }
          const tailBox = tail.getBoundingClientRect();
          const seatBox = seat.getBoundingClientRect();
          const scrollBox = scroller.getBoundingClientRect();
          const clearance = Number.parseFloat(getComputedStyle(flow).paddingBottom);
          return {
            ready: clearance >= seatBox.height + 15
              && tailBox.top >= scrollBox.top - 1 && tailBox.bottom <= seatBox.top + 1
              && tailBox.bottom <= scrollBox.bottom + 1,
            clearance,
            seatHeight: Math.round(seatBox.height),
            seatTop: Math.round(seatBox.top),
            tailTop: Math.round(tailBox.top),
            tailBottom: Math.round(tailBox.bottom),
            viewportTop: Math.round(scrollBox.top),
            viewportBottom: Math.round(scrollBox.bottom),
            tailFlowKey: tail.getAttribute(flowKeyAttribute),
            tail: `${tail.tagName}.${tail.className}`,
            fromBottom: Math.round(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight)
          };
        }, { rowSelector: CHAT_FLOW_ROW_SELECTOR, flowSelector: CHAT_FLOW, flowKeyAttribute: CHAT_FLOW_KEY.slice(1, -1) });
        let todoLayout = await measureTodoLayout();
        for (const deadline = Date.now() + 10_000; !todoLayout.ready && Date.now() < deadline;) {
          await page.waitForTimeout(100);
          todoLayout = await measureTodoLayout();
        }
        if (!todoLayout.ready) throw new Error(`Streaming Todo left the Chat tail behind the Composer: ${JSON.stringify(todoLayout)}`);
      }
      await prepareDemoSurface(page);
      await selectFile(page, "剧集/EP001/剧本.md");
      await page.getByRole("article", { name: "剧集/EP001/剧本.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
      await captureDemoFrame(page, "drama", 1);
      await selectFile(page, "剧集/EP001/视觉设定.md");
      await page.getByRole("article", { name: "剧集/EP001/视觉设定.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
      await captureDemoFrame(page, "drama", 2);
      await selectFile(page, "剧集/EP001/图片提示词.md");
      await page.getByRole("article", { name: "剧集/EP001/图片提示词.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
      await selectFile(page, "剧集/EP001/分镜.md");
      await page.getByRole("article", { name: "剧集/EP001/分镜.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
      await captureDemoFrame(page, "drama", 3);
      const productionTab = page.getByRole("tab", { name: "生产", exact: true });
      await productionTab.click();
      await productionTabs.waitFor({ state: "visible", timeout: 10_000 });
      await page.getByRole("button", { name: "镜头清单", exact: true }).click();
      if (await page.locator(".oh-story-shot-card").count() !== 22
        || await page.locator(".oh-story-shot-card img.oh-story-media-preview").count() < 1
        || await page.locator(".oh-story-shot-card video.oh-story-media-preview").count() < 1
        || await productionTabs.getByRole("tab").allTextContents().then((labels) => JSON.stringify(labels) !== JSON.stringify(["画布", "素材", "生成记录", "成片"]))) {
        throw new Error("Production shot board did not project the creator-first documents and DSH workspace media.");
      }
      // Bring the lazy first keyframe into view and await decode before measuring, so this asserts
      // fixture realism independently of whichever canvas or shot selection preceded this board visit.
      const keyframePreview = page.locator(".oh-story-shot-card img.oh-story-media-preview").first();
      await keyframePreview.scrollIntoViewIfNeeded();
      await keyframePreview.evaluate(async (element) => {
        const image = element as HTMLImageElement;
        if (!image.complete || image.naturalWidth === 0) await image.decode();
      });
      const keyframeMetadata = await keyframePreview.evaluate((element) => ({
        width: (element as HTMLImageElement).naturalWidth,
        height: (element as HTMLImageElement).naturalHeight
      }));
      const videoPreview = page.locator(".oh-story-shot-card video.oh-story-media-preview").first();
      const videoMetadata = await videoPreview.evaluate(async (element) => {
        const video = element as HTMLVideoElement;
        if (video.readyState === 0) await new Promise<void>((accept, reject) => {
          video.addEventListener("loadedmetadata", () => { accept(); }, { once: true });
          video.addEventListener("error", () => { reject(new Error("mock video metadata failed to load")); }, { once: true });
        });
        return { width: video.videoWidth, height: video.videoHeight, duration: video.duration };
      });
      if (keyframeMetadata.width < 500 || keyframeMetadata.height < 900
        || videoMetadata.width < 500 || videoMetadata.height < 900 || videoMetadata.duration < 4) {
        throw new Error(`Production mock media was not realistic: ${JSON.stringify({ keyframeMetadata, videoMetadata })}`);
      }
      const firstShotVersions = page.locator(".oh-story-shot-card").first().locator(".oh-story-version-strip").getByRole("button");
      if (await firstShotVersions.count() !== 2) throw new Error("Production image versions were not grouped under their shot.");
      await firstShotVersions.first().click();
      if (await firstShotVersions.first().getAttribute("data-selected") === null) throw new Error("Production version selection did not update the Session projection.");
      await page.locator(".oh-story-shot-card").first().locator("h3").click();
      await productionTabs.getByRole("tab", { name: "素材", exact: true }).click();
      if (await page.locator(".oh-story-asset-card").count() < 6) throw new Error("Production asset board omitted creator-facing assets.");
      if (await page.locator(".oh-story-media-library-grid > article").count() !== 3) {
        throw new Error("Project media library did not expose the three realistic workspace results.");
      }
      const reusableReference = page.locator(".oh-story-media-library-grid > article").filter({ hasText: productionMediaPath })
        .getByRole("button", { name: /^(?:设为|取消) 攥紧的茶杯 的参考$/u });
      await reusableReference.click();
      await page.waitForTimeout(100);
      if (await reusableReference.getAttribute("aria-pressed") !== "true") throw new Error("Project media could not be attached as an explicit shot reference.");
      await page.locator(".oh-story-media-library").scrollIntoViewIfNeeded();
      await productionTabs.getByRole("tab", { name: "成片", exact: true }).click();
      if (await page.locator(".oh-story-sequence > ol > li").count() !== 22
        || await page.locator(".oh-story-sequence-summary").getByText("20 个阻塞项", { exact: true }).count() !== 1
        || await page.locator(".oh-story-sequence-issues li").count() !== 4
        || await page.getByRole("button", { name: "合成成片", exact: true }).isEnabled()) {
        throw new Error("Production sequence did not expose shot order and missing-media blockers.");
      }
      const explicitStillPath = "交付/EP001/IMG-ZHOUBOSEN-SHEET-select-smoke.png";
      await mkdir(dirname(join(dramaRoot, explicitStillPath)), { recursive: true });
      await cp(keyframeV2MediaFixture, join(dramaRoot, explicitStillPath));
      await page.getByRole("button", { name: "刷新", exact: true }).click();
      const stillSelector = page.getByRole("combobox", { name: "选择 攥紧的茶杯 成片素材", exact: true });
      const stillOption = stillSelector.getByRole("option", { name: /周薄森角色板 · 静帧/u });
      await stillOption.waitFor({ state: "attached", timeout: 10_000 });
      const stillVersionId = await stillOption.getAttribute("value");
      if (stillVersionId === null) throw new Error("Sequence did not expose the same-episode delivery IMG source.");
      await stillSelector.selectOption(stillVersionId);
      const selectedStill = page.locator(".oh-story-sequence > ol > li").first().locator("img");
      if (new URL((await selectedStill.getAttribute("src")) ?? "", origin).searchParams.get("path") !== explicitStillPath) {
        throw new Error("Explicit IMG composition source did not replace its automatic shot keyframe.");
      }
      await page.getByRole("button", { name: "下移 攥紧的茶杯", exact: true }).click();
      if (await page.locator(".oh-story-sequence > ol > li strong").first().getAttribute("title") !== "SHOT-EP001-002") {
        throw new Error("Production sequence did not apply an explicit shot reorder.");
      }
      await page.getByRole("button", { name: "上移 攥紧的茶杯", exact: true }).click();
      await productionTabs.getByRole("tab", { name: "画布", exact: true }).click();
      if (await page.locator(".oh-story-canvas article").count() < 12 || await page.locator(".oh-story-canvas path").count() < 8) {
        throw new Error("Production canvas omitted creator-document relationships.");
      }
      const firstCanvasNode = page.locator(".oh-story-canvas article").first();
      const leftBeforeKeyboardMove = Number.parseFloat(await firstCanvasNode.evaluate((element) => getComputedStyle(element).left));
      await firstCanvasNode.focus();
      await firstCanvasNode.press("ArrowRight");
      const leftAfterKeyboardMove = Number.parseFloat(await firstCanvasNode.evaluate((element) => getComputedStyle(element).left));
      if (leftAfterKeyboardMove !== leftBeforeKeyboardMove + 10) {
        throw new Error("Production canvas did not expose keyboard-operable Session layout controls.");
      }
      const canvasViewport = page.locator(".oh-story-canvas-viewport");
      const canvasWorld = page.locator(".oh-story-canvas");
      const canvasBox = await canvasViewport.boundingBox();
      if (canvasBox === null) throw new Error("Production canvas viewport is not laid out.");
      const canvasTransform = () => canvasWorld.evaluate((element) => (element as HTMLElement).style.transform);
      const canvasCorner = await canvasViewport.evaluate((element) => {
        const box = element.getBoundingClientRect();
        for (let y = box.bottom - 24; y > box.top + 24; y -= 24) {
          for (let x = box.right - 24; x > box.left + 24; x -= 24) {
            if (document.elementFromPoint(x, y) === element) return { x, y };
          }
        }
        throw new Error("Production canvas has no empty background to pan from.");
      });
      const transformBeforePan = await canvasTransform();
      await page.mouse.move(canvasCorner.x, canvasCorner.y);
      await page.mouse.down();
      await page.mouse.move(canvasCorner.x - 240, canvasCorner.y - 160, { steps: 8 });
      await page.mouse.up();
      const transformAfterPan = await canvasTransform();
      if (transformAfterPan === transformBeforePan || Number.parseFloat(await firstCanvasNode.evaluate((element) => getComputedStyle(element).left)) !== leftAfterKeyboardMove) {
        throw new Error(`Dragging the canvas background did not pan the view independently of node layout: ${transformBeforePan} -> ${transformAfterPan}`);
      }
      const zoomLabel = page.locator(".oh-story-canvas-controls .oh-canvas-zoom-readout");
      const zoomBeforeWheel = await zoomLabel.textContent();
      await page.mouse.move(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
      await page.mouse.wheel(0, -240);
      await page.waitForFunction((before) => document.querySelector(".oh-story-canvas-controls .oh-canvas-zoom-readout")?.textContent !== before, zoomBeforeWheel, { timeout: 5_000 });
      await page.getByRole("button", { name: "适应", exact: true }).click();
      const framedNodes = await page.locator(".oh-story-canvas article").evaluateAll((elements, box) => elements.every((element) => {
        const rect = element.getBoundingClientRect();
        return rect.left >= box.x - 1 && rect.right <= box.x + box.width + 1;
      }), canvasBox);
      if (!framedNodes) throw new Error("Canvas fit did not frame every node after panning and zooming.");
      await page.getByRole("button", { name: "镜头清单", exact: true }).click();
      await page.locator(".oh-story-shot-card").first().getByRole("button", { name: "周薄森角色板", exact: true }).click();
      await page.getByRole("textbox", { name: "剧集/EP001/图片提示词.md" }).waitFor({ state: "visible", timeout: 10_000 });
      await selectFile(page, "剧集/EP001/分镜.md");
      await productionTab.click();
      await page.locator(".oh-story-shot-card").first().waitFor({ state: "visible", timeout: 10_000 });
      if (!useRealDeepSeek) {
        const beforeShotOne = (await sessionEvents(origin, dramaSession.sessionId)).at(-1)?.seq ?? -1;
        await page.getByRole("button", { name: "收起原生 Chat", exact: true }).click();
        await productionTabs.getByRole("tab", { name: "画布", exact: true }).click();
        await page.getByRole("button", { name: "适应", exact: true }).click();
        const firstShotCanvasNode = page.locator('.oh-story-canvas article[title="来源条目：SHOT-EP001-001"]');
        await firstShotCanvasNode.getByRole("button", { name: "准备关键帧", exact: true }).click();
        await firstShotCanvasNode.locator(".oh-story-canvas-node-meta").getByText("等待确认", { exact: true })
          .waitFor({ state: "visible", timeout: 10_000 });
        await page.getByRole("button", { name: "收起原生 Chat", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
        let preparedCanvasFocus: { readonly selected: boolean; readonly node: Awaited<ReturnType<Locator["boundingBox"]>>; readonly viewport: Awaited<ReturnType<Locator["boundingBox"]>> } = {
          selected: false,
          node: null,
          viewport: null
        };
        for (const deadline = Date.now() + 5_000; Date.now() < deadline;) {
          const [selected, node, viewport] = await Promise.all([
            firstShotCanvasNode.getAttribute("data-selected").then((value) => value === "true"),
            firstShotCanvasNode.boundingBox(),
            canvasViewport.boundingBox()
          ]);
          preparedCanvasFocus = { selected, node, viewport };
          if (selected && node !== null && viewport !== null
            && node.x >= viewport.x - 1 && node.y >= viewport.y - 1
            && node.x + node.width <= viewport.x + viewport.width + 1
            && node.y + node.height <= viewport.y + viewport.height + 1) break;
          await page.waitForTimeout(100);
        }
        const preparedNode = preparedCanvasFocus.node;
        const preparedViewport = preparedCanvasFocus.viewport;
        if (await productionTabs.getByRole("tab", { name: "画布", exact: true }).getAttribute("aria-selected") !== "true"
          || await nativeDramaChat.getAttribute("data-native-smoke-mount") !== "persistent"
          || !preparedCanvasFocus.selected || preparedNode === null || preparedViewport === null
          || preparedNode.x < preparedViewport.x - 1 || preparedNode.y < preparedViewport.y - 1
          || preparedNode.x + preparedNode.width > preparedViewport.x + preparedViewport.width + 1
          || preparedNode.y + preparedNode.height > preparedViewport.y + preparedViewport.height + 1) {
          throw new Error(`Preparing production did not keep its selected shot visible on canvas while reopening the same native Chat DOM: ${JSON.stringify(preparedCanvasFocus)}`);
        }
        await productionTabs.getByRole("tab", { name: "生成记录", exact: true }).click();
        await page.locator(".oh-story-task-board article").first().waitFor({ state: "visible", timeout: 10_000 });
        await page.locator(SESSION_SLOT).getByText("/short-drama-produce", { exact: false }).last()
          .waitFor({ state: "visible", timeout: 20_000 });
        await page.getByText("等待确认", { exact: true })
          .waitFor({ state: "visible", timeout: 10_000 });
        await waitForCompletedTurn(origin, dramaSession.sessionId, beforeShotOne);

        const taskFor = (targetId: string) => page.locator(".oh-story-task-board article").filter({ hasText: targetId }).first();
        const shotCards = page.locator(".oh-story-shot-card");

        const beforeShotTwo = (await sessionEvents(origin, dramaSession.sessionId)).at(-1)?.seq ?? -1;
        await page.getByRole("button", { name: "镜头清单", exact: true }).click();
        await shotCards.nth(1).getByRole("button", { name: "准备关键帧", exact: true }).click();
        const runningQueueRemovalTask = taskFor("SHOT-EP001-002");
        await runningQueueRemovalTask.getByRole("button", { name: "停止当前生成", exact: true })
          .waitFor({ state: "visible", timeout: 10_000 });
        await page.getByRole("button", { name: "镜头清单", exact: true }).click();
        await shotCards.nth(2).getByRole("button", { name: "准备关键帧", exact: true }).click();
        const removedQueuedTask = taskFor("SHOT-EP001-003");
        const removeQueuedButton = removedQueuedTask.getByRole("button", { name: "从生成队列移除", exact: true });
        await removeQueuedButton.waitFor({ state: "visible", timeout: 10_000 });
        await removeQueuedButton.click();
        await removedQueuedTask.getByText("已取消", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
        await runningQueueRemovalTask.getByText("等待确认", { exact: true })
          .waitFor({ state: "visible", timeout: 10_000 });
        // Business confirmation state is not a host Turn-completion barrier.
        await waitForCompletedTurn(origin, dramaSession.sessionId, beforeShotTwo);

        const productionRequestsBeforeCancel = mockDeepSeek?.requests.filter((request) => request === "production").length ?? 0;
        await page.getByRole("button", { name: "镜头清单", exact: true }).click();
        await shotCards.nth(3).getByRole("button", { name: "准备关键帧", exact: true }).click();
        const canceledRunningTask = taskFor("SHOT-EP001-004");
        await canceledRunningTask.getByRole("button", { name: "停止当前生成", exact: true })
          .waitFor({ state: "visible", timeout: 10_000 });
        await page.getByRole("button", { name: "镜头清单", exact: true }).click();
        await shotCards.nth(4).getByRole("button", { name: "准备关键帧", exact: true }).click();
        const preservedQueuedTask = taskFor("SHOT-EP001-005");
        await preservedQueuedTask.getByRole("button", { name: "从生成队列移除", exact: true })
          .waitFor({ state: "visible", timeout: 10_000 });
        await canceledRunningTask.getByRole("button", { name: "停止当前生成", exact: true }).click();
        await canceledRunningTask.getByText("已取消", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
        await preservedQueuedTask.getByText("生成队列", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
        const preservedQueueRemove = preservedQueuedTask.getByRole("button", { name: "从生成队列移除", exact: true });
        await preservedQueueRemove.waitFor({ state: "visible", timeout: 10_000 });
        const productionRequestsAfterCancel = mockDeepSeek?.requests.filter((request) => request === "production").length ?? 0;
        if (productionRequestsAfterCancel !== productionRequestsBeforeCancel + 1) {
          throw new Error(`Canceling the current DSH Turn unexpectedly dropped or executed the preserved queued task (production requests ${String(productionRequestsBeforeCancel)} → ${String(productionRequestsAfterCancel)}).`);
        }
        await preservedQueueRemove.click();
        await preservedQueuedTask.getByText("已取消", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });

        await page.getByRole("button", { name: "镜头清单", exact: true }).click();
        await page.getByRole("button", { name: "准备批量视频", exact: true }).click();
        const batchTask = taskFor("BATCH-VIDEOS");
        await batchTask.getByRole("button", { name: "停止当前生成", exact: true })
          .waitFor({ state: "visible", timeout: 10_000 });
        const batchJobId = await batchTask.getAttribute("data-job-id");
        if (batchJobId === null) throw new Error("Batch production task did not expose its stable projection id.");
        const partialBatchOutput = `剧集/EP001/制作成果/SHOT-EP001-003/SHOT-EP001-003-${batchJobId}.mp4`;
        await mkdir(dirname(join(dramaRoot, partialBatchOutput)), { recursive: true });
        await cp(videoMediaFixture, join(dramaRoot, partialBatchOutput));
        const partialWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(dramaSession.sessionId)}`);
        const partialWorkspace = await partialWorkspaceResponse.json() as { readonly files?: readonly { readonly path: string }[] };
        if (!partialWorkspaceResponse.ok || !partialWorkspace.files?.some((file) => file.path === partialBatchOutput)) {
          throw new Error(`Partial batch output was not visible through the Agent FileSystem: ${JSON.stringify({ batchJobId, partialBatchOutput, partialWorkspace })}`);
        }
        await page.getByRole("button", { name: "刷新", exact: true }).click();
        try {
          await batchTask.getByText("1/22 项成果", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
        } catch (error) {
          const batchTaskCount = await batchTask.count();
          const productionSummary = page.locator(".oh-story-production-summary");
          const productionSummaryCount = await productionSummary.count();
          const main = page.locator("main");
          const mainCount = await main.count();
          const diagnostic = {
            batchJobId,
            partialBatchOutput,
            batchTaskCount,
            taskText: batchTaskCount === 0 ? undefined : await batchTask.innerText(),
            shotThreeVersions: await page.locator(".oh-story-version-strip[aria-label^='SHOT-EP001-003']").count(),
            productionSummary: productionSummaryCount === 0 ? undefined : await productionSummary.textContent(),
            selectedTabs: await page.getByRole("tab", { selected: true }).allTextContents(),
            mainText: mainCount === 0 ? undefined : (await main.innerText()).slice(0, 4_000),
            pageErrors
          };
          throw new Error(`Partial batch output did not reconcile in the Browser projection: ${JSON.stringify(diagnostic)}`, { cause: error });
        }
        await batchTask.getByText("DSH Turn 已结束，已发现 1/22 项成果；请刷新核对剩余输出。", { exact: true })
          .waitFor({ state: "visible", timeout: 15_000 });

        // Fill all videos; the explicitly selected delivery IMG must still win
        // over shot one's new video and dispatch a genuine mixed sequence.
        const readyVideoPaths = Array.from({ length: 22 }, (_, index) => {
          const shotId = `SHOT-EP001-${String(index + 1).padStart(3, "0")}`;
          return `剧集/EP001/制作成果/${shotId}/${shotId}-ready-smoke.mp4`;
        });
        await Promise.all(readyVideoPaths.map(async (path) => {
          await mkdir(dirname(join(dramaRoot, path)), { recursive: true });
          await cp(videoMediaFixture, join(dramaRoot, path));
        }));
        await page.getByRole("button", { name: "刷新", exact: true }).click();
        await productionTabs.getByRole("tab", { name: "成片", exact: true }).click();
        await page.getByText("已可合成", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
        const composeButton = page.getByRole("button", { name: "合成成片", exact: true });
        if (!await composeButton.isEnabled()) throw new Error("A complete mixed sequence still blocked composition.");
        const sequenceRows = page.locator(".oh-story-sequence > ol > li");
        if (await sequenceRows.first().locator("img").count() !== 1 || await sequenceRows.nth(1).locator("video").count() !== 1) {
          throw new Error("Mixed composition did not preview its actual image and video source types.");
        }
        if (new URL((await sequenceRows.first().locator("img").getAttribute("src")) ?? "", origin).searchParams.get("path") !== explicitStillPath) {
          throw new Error("A new video silently replaced the creator's explicit static IMG source.");
        }
        await page.getByRole("button", { name: "收起原生 Chat", exact: true }).click();
        await page.setViewportSize({ width: 500, height: 900 });
        await page.waitForTimeout(150);
        const sequenceOverflow = await page.locator(".oh-story-sequence").evaluate((element) => element.scrollWidth - element.clientWidth);
        if (sequenceOverflow > 1) throw new Error(`500px sequence source controls overflowed by ${String(sequenceOverflow)}px.`);
        const compactSourcePicker = page.getByRole("combobox", { name: "选择 攥紧的茶杯 成片素材" });
        await compactSourcePicker.scrollIntoViewIfNeeded();
        const compactSourcePickerBox = await compactSourcePicker.boundingBox();
        if (!await compactSourcePicker.isVisible() || compactSourcePickerBox === null || compactSourcePickerBox.width < 100 || compactSourcePickerBox.height < 20) {
          throw new Error(`500px sequence source selector is not usable: ${JSON.stringify(compactSourcePickerBox)}`);
        }
        await page.setViewportSize({ width: 1_440, height: 900 });
        await page.getByRole("button", { name: "展开原生 Chat", exact: true }).click();
        await composeButton.click();
        await page.locator(SESSION_SLOT).getByText("IMG-ZHOUBOSEN-SHEET · 静帧", { exact: false }).last()
          .waitFor({ state: "visible", timeout: 10_000 });
        const compositionTask = page.locator(".oh-story-task-board article").filter({ hasText: "成片" }).first();
        await compositionTask.getByRole("button", { name: "停止当前生成", exact: true })
          .waitFor({ state: "visible", timeout: 10_000 });
        const compositionJobId = await compositionTask.getAttribute("data-job-id");
        if (compositionJobId === null) throw new Error("Composition task did not expose its stable projection id.");
        // Every composition renders to the same upstream path, so a second one dispatched now
        // would be completed by this one's cut.
        await productionTabs.getByRole("tab", { name: "成片", exact: true }).click();
        if (await composeButton.isEnabled()) throw new Error("合成成片 stayed available while the first assembly was still in flight.");
        await productionTabs.getByRole("tab", { name: "生成记录", exact: true }).click();
        // short-drama-edit renders to this fixed path; the job correlates on the deliverable.
        const compositionOutput = "剧集/EP001/制作成果/成片/成片.mp4";
        await mkdir(dirname(join(dramaRoot, compositionOutput)), { recursive: true });
        await cp(videoMediaFixture, join(dramaRoot, compositionOutput));
        await page.getByRole("button", { name: "刷新", exact: true }).click();
        await compositionTask.getByText("已完成", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      }
      await selectFile(page, "剧集/EP001/视频提示词.md");
      await page.getByRole("article", { name: "剧集/EP001/视频提示词.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
      await captureDemoFrame(page, "drama", 4);
      await openFolder(page, "EP002");
      await selectFile(page, "剧集/EP002/分镜.md");
      await page.getByRole("article", { name: "剧集/EP002/分镜.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
      await productionTab.click();
      await page.getByRole("button", { name: "镜头清单", exact: true }).click();
      await page.locator(".oh-story-shot-card").first().waitFor({ state: "visible", timeout: 10_000 });
      if (await page.locator(".oh-story-shot-card").count() !== 22
        || await page.locator(".oh-story-shot-card").first().getByText("SHOT-EP002-001", { exact: true }).count() !== 1
        || await page.locator(".oh-story-shot-card .oh-story-media-preview").count() !== 0
        || await page.locator(".oh-story-production-summary").textContent() !== "22 个镜头 · 11 项素材") {
        throw new Error("EP002 production projection leaked EP001 media or task state.");
      }
      await page.locator(".oh-story-shot-card").first().locator("h3").click();
      await productionTabs.getByRole("tab", { name: "素材", exact: true }).click();
      const crossEpisodeMedia = page.locator(".oh-story-media-library-grid > article").filter({ hasText: "剧集/EP001/" });
      if (await crossEpisodeMedia.count() < 3) throw new Error("EP002 could not discover reusable EP001 project media.");
      const ep2Reference = crossEpisodeMedia.filter({ hasText: productionMediaPath })
        .getByRole("button", { name: /^(?:设为|取消) 攥紧的茶杯 的参考$/u });
      await ep2Reference.click();
      await page.waitForTimeout(100);
      if (await ep2Reference.getAttribute("aria-pressed") !== "true") throw new Error("EP002 could not attach an EP001 image as an explicit cross-episode reference.");
      await productionTabs.getByRole("tab", { name: "画布", exact: true }).click();
      const secondEpisodeCanvasLeft = Number.parseFloat(await page.locator(".oh-story-canvas article").first().evaluate((element) => getComputedStyle(element).left));
      if (secondEpisodeCanvasLeft !== 80) throw new Error("EP002 inherited EP001 canvas coordinates.");
      await openFolder(page, "EP001");
      await selectFile(page, "剧集/EP001/分镜.md");
      await productionTab.click();
      await productionTabs.getByRole("tab", { name: "生成记录", exact: true }).click();
      if (!useRealDeepSeek && await page.locator(".oh-story-task-board article").count() < 6) {
        throw new Error("EP001 task projection was not restored after switching episodes.");
      }
      await productionTabs.getByRole("tab", { name: "画布", exact: true }).click();
      const restoredFirstEpisodeCanvasLeft = Number.parseFloat(await page.locator(".oh-story-canvas article").first().evaluate((element) => getComputedStyle(element).left));
      if (restoredFirstEpisodeCanvasLeft !== leftAfterKeyboardMove) throw new Error("EP001 canvas coordinates were not restored after switching episodes.");
      await page.getByRole("button", { name: "镜头清单", exact: true }).click();
      if (await page.locator(".oh-story-shot-card").first().locator(".oh-story-version-strip").getByRole("button").first().getAttribute("data-selected") === null) {
        throw new Error("EP001 media-version selection was not restored after switching episodes.");
      }
      await selectFile(page, "剧集/EP001/视频提示词.md");
      await page.getByRole("article", { name: "剧集/EP001/视频提示词.md 渲染预览" }).waitFor({ state: "visible", timeout: 10_000 });
      if (await page.getByRole("complementary", { name: "Agent 工作详情" }).count() !== 0) {
        throw new Error("Novel workspace still duplicates the official Agent activity UI.");
      }
      const treeBox = await page.locator(".oh-story-tree").boundingBox();
      const editorBox = await page.locator(".oh-story-editor").boundingBox();
      const chatLocator = page.locator(`${WORKBENCH_SESSION_SLOT} > :not(.oh-story-split-surface)`);
      const chatBox = await chatLocator.boundingBox();
      const composerLocator = page.locator(COMPOSER_SEAT);
      const composerBox = await composerLocator.boundingBox();
      if (treeBox === null || editorBox === null || chatBox === null || composerBox === null) throw new Error("Missing three-column layout box.");
      const geometry = {
        ordered: treeBox.x + treeBox.width <= editorBox.x + 1 && editorBox.x + editorBox.width <= chatBox.x + 1,
        composerInsideChat: composerBox.x >= chatBox.x - 1 && composerBox.x + composerBox.width <= chatBox.x + chatBox.width + 1,
        widths: [treeBox.width, editorBox.width, chatBox.width]
      };
      if (!geometry.ordered || !geometry.composerInsideChat || geometry.widths.some((width) => width < 120)) {
        throw new Error(`Invalid three-column geometry: ${JSON.stringify(geometry)}`);
      }
      const scrollerLocator = page.locator(WORKBENCH_SCROLLER);
      if (await scrollerLocator.getAttribute("data-oh-story-layout") !== "wide") {
        throw new Error("Workbench did not derive its wide layout from the conversation container.");
      }
      await assertChatAnchorContract(page, chatLocator, scrollerLocator, composerLocator, "wide");
      const scrollViewport = await scrollerLocator.boundingBox();
      if (scrollViewport === null) throw new Error("Missing conversation scroll viewport.");
      const priorMinHeight = await chatLocator.evaluate((element) => element.style.minHeight);
      const viewportHeight = await scrollerLocator.evaluate((element) => element.clientHeight);
      await chatLocator.evaluate((element, height) => { element.style.minHeight = height; }, `${String(viewportHeight * 4)}px`);
      const scrollHeight = await scrollerLocator.evaluate((element) => element.scrollHeight);
      const composerScroll: { readonly top: number; readonly visible: boolean }[] = [];
      for (const top of [0, (scrollHeight - viewportHeight) / 2, scrollHeight]) {
        await scrollerLocator.evaluate((element, nextTop) => { element.scrollTo({ top: nextTop }); }, top);
        await page.waitForTimeout(50);
        const input = await composerLocator.boundingBox();
        if (input === null) throw new Error("Official Composer disappeared while scrolling.");
        composerScroll.push({
          top: input.y,
          visible: input.y >= scrollViewport.y - 1 && input.y + input.height <= scrollViewport.y + scrollViewport.height + 1
        });
      }
      await chatLocator.evaluate((element, height) => { element.style.minHeight = height; }, priorMinHeight);
      await scrollerLocator.evaluate((element) => { element.scrollTo({ top: 0 }); });
      if (composerScroll.some((sample) => !sample.visible) || Math.max(...composerScroll.map((sample) => sample.top)) - Math.min(...composerScroll.map((sample) => sample.top)) > 1) {
        throw new Error(`Official Composer did not remain fixed while Chat scrolled: ${JSON.stringify(composerScroll)}`);
      }
      // DSH's navigation/sidebar width differs by platform and font metrics.
      // Calibrate the browser until the conversation center itself reaches
      // roughly its documented 640 px minimum instead of guessing a viewport.
      let narrowViewportWidth = 842;
      let narrowScroller = { clientWidth: 0, scrollWidth: 0 };
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await page.setViewportSize({ width: narrowViewportWidth, height: 900 });
        await page.waitForTimeout(100);
        narrowScroller = await scrollerLocator.evaluate((element) => ({
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth
        }));
        if (narrowScroller.clientWidth >= 620) break;
        narrowViewportWidth += 640 - narrowScroller.clientWidth;
      }
      const narrowTree = await page.locator(".oh-story-tree").boundingBox();
      const narrowEditor = await page.locator(".oh-story-editor").boundingBox();
      const narrowChat = await chatLocator.boundingBox();
      const narrowWorkbench = await page.locator(".oh-story-split-surface").evaluate((element) => ({
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth
      }));
      if (narrowTree === null || narrowEditor === null || narrowChat === null
        || narrowScroller.clientWidth < 620
        || await scrollerLocator.getAttribute("data-oh-story-layout") !== "medium"
        || narrowWorkbench.scrollWidth > narrowWorkbench.clientWidth + 1
        || narrowTree.width < 100 || narrowEditor.width < 200 || narrowChat.width < 240) {
        throw new Error(`Workbench overflowed the minimum DSH center width: ${JSON.stringify({ narrowViewportWidth, narrowScroller, narrowWorkbench, narrowTree, narrowEditor, narrowChat })}`);
      }
      await assertChatAnchorContract(page, chatLocator, scrollerLocator, composerLocator, "medium");
      await openGroup(page, "剧集");
      await openFolder(page, "EP001");
      const compactPath = "剧集/EP001/分镜.md";
      await selectFile(page, compactPath);
      await page.getByRole("article", { name: `${compactPath} 渲染预览` }).waitFor({ state: "visible", timeout: 10_000 });
      await page.setViewportSize({ width: 500, height: 900 });
      await page.waitForTimeout(100);
      const compactScroller = await scrollerLocator.evaluate((element) => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }));
      const compactChatBoxes = await Promise.all([
        chatLocator.boundingBox(), composerLocator.boundingBox(),
        composerLocator.getByRole("button", { name: /^(?:Select model|选择模型)/u }).boundingBox(),
        composerLocator.getByRole("button", { name: /^(?:Send message|发送消息)$/u }).boundingBox()
      ]);
      if (compactChatBoxes.some((box) => box === null)) throw new Error("Compact Chat mode lost native DSH controls.");
      const compactVisible = (compactChatBoxes as Exclude<(typeof compactChatBoxes)[number], null>[])
        .every((box) => box.x >= -1 && box.x + box.width <= 501);
      const compactEditorWhileChatOpen = await page.locator(".oh-story-editor").boundingBox();
      const compactTreeWhileChatOpen = await page.locator(".oh-story-tree").boundingBox();
      const pageOverflow = await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - document.documentElement.clientWidth);
      if (!compactVisible || compactEditorWhileChatOpen !== null || compactTreeWhileChatOpen !== null
        || await scrollerLocator.getAttribute("data-oh-story-layout") !== "compact" || pageOverflow > 1) {
        throw new Error(`500px Chat mode did not give the native conversation the compact surface: ${JSON.stringify({ compactScroller, compactChatBoxes, compactEditorWhileChatOpen, compactTreeWhileChatOpen, pageOverflow })}`);
      }
      await assertChatAnchorContract(page, chatLocator, scrollerLocator, composerLocator, "compact");
      await page.getByRole("button", { name: "收起原生 Chat", exact: true }).click();
      await page.locator(".oh-story-editor").waitFor({ state: "visible", timeout: 10_000 });
      const compactFileTextWidth = await page.locator(`button[data-file-path=${JSON.stringify(compactPath)}]`).evaluate((element) => {
        const style = getComputedStyle(element);
        return element.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      });
      const compactHeaderWidth = await page.locator(".oh-story-editor-path > strong").evaluate((element) => element.getBoundingClientRect().width);
      if (compactFileTextWidth < 32 || compactHeaderWidth < 40) {
        throw new Error(`500px document mode made the project tree or editor unreadable: ${JSON.stringify({ compactFileTextWidth, compactHeaderWidth })}`);
      }
      await page.getByRole("button", { name: "收起项目文稿", exact: true }).click();
      await page.getByRole("tab", { name: "生产", exact: true }).click();
      await page.getByRole("button", { name: "镜头清单", exact: true }).click();
      await page.locator(".oh-story-shot-card").first().waitFor({ state: "visible", timeout: 10_000 });
      const compactShotHeadingWidth = await page.getByRole("heading", { name: "攥紧的茶杯", exact: true }).first().evaluate((element) => element.getBoundingClientRect().width);
      const compactProductionOverflow = await page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - document.documentElement.clientWidth);
      const compactProduction = await page.locator(".oh-story-production").evaluate((element) => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }));
      if (compactShotHeadingWidth < 32 || compactProductionOverflow > 1 || compactProduction.scrollWidth > compactProduction.clientWidth + 1) {
        throw new Error(`500px production view overflowed or made its shot list unreadable: ${JSON.stringify({ compactShotHeadingWidth, compactProductionOverflow, compactProduction })}`);
      }
      const dramaProductionTab = dramaWorkspaceTabs.getByRole("tab", { name: "制作", exact: true });
      const dramaDocumentsTab = dramaWorkspaceTabs.getByRole("tab", { name: "文稿", exact: true });
      await dramaProductionTab.focus();
      await dramaProductionTab.press("ArrowRight");
      await assertTabFocused(dramaDocumentsTab, "ArrowRight did not move the drama workspace tabs to 文稿.", true);
      await dramaDocumentsTab.press("ArrowLeft");
      await assertTabFocused(dramaProductionTab, "ArrowLeft did not move the drama workspace tabs to 制作.", true);
      await dramaProductionTab.press("ArrowRight");
      await assertTabFocused(dramaDocumentsTab, "ArrowRight did not return the drama workspace tabs to 文稿.", true);
      await page.getByRole("button", { name: "收起项目文稿", exact: true }).click();
      await page.getByRole("tab", { name: "源码" }).click();
      const compactSource = page.getByRole("textbox", { name: compactPath });
      await compactSource.press("End");
      await compactSource.type(" ");
      const compactHeaderControls = await page.locator(".oh-story-editor-actions").evaluate((element) => {
        const editor = element.closest(".oh-story-editor")?.getBoundingClientRect();
        const tabs = element.querySelector(".oh-story-editor-tabs")?.getBoundingClientRect();
        const save = element.querySelector(".oh-story-save")?.getBoundingClientRect();
        return { editor, tabs, save };
      });
      if (compactHeaderControls.editor === undefined || compactHeaderControls.tabs === undefined || compactHeaderControls.save === undefined
        || compactHeaderControls.tabs.right > compactHeaderControls.save.left + 1
        || compactHeaderControls.tabs.left < compactHeaderControls.editor.left - 1
        || compactHeaderControls.save.right > compactHeaderControls.editor.right + 1) {
        throw new Error(`500px dirty editor controls overlapped or escaped the editor: ${JSON.stringify(compactHeaderControls)}`);
      }
      // #112: hiding tabs is workspace UI preference, not deletion or a global Skill switch.
      await selectSession(page, plainWorkspace.workspace.title, plainSessionTitle);
      const settingsButton = page.getByRole("button", { name: "工作台设置", exact: true });
      const settings = page.getByRole("dialog", { name: "工作台设置", exact: true });
      const visibleWorkbenchTabs = page.getByRole("tablist", { name: "创作工作台", exact: true });
      const settingsLauncher = page.getByRole("button", { name: "打开创作工作台", exact: true });
      await settingsButton.or(settingsLauncher).waitFor({ state: "visible", timeout: 10_000 });
      if (await settingsLauncher.isVisible()) await settingsLauncher.click();
      await settingsButton.click();
      await settings.waitFor({ state: "visible" });
      for (const label of ["小说", "游戏", "视频"]) await settings.getByRole("checkbox", { name: label, exact: true }).uncheck();
      if (!await settings.getByRole("checkbox", { name: "短剧", exact: true }).isDisabled()) {
        throw new Error("Workbench settings allowed hiding the last tab.");
      }
      const settingsBox = await settings.boundingBox();
      if (settingsBox === null || settingsBox.x < 0 || settingsBox.x + settingsBox.width > 500) {
        throw new Error(`Workbench settings escaped the compact viewport: ${JSON.stringify(settingsBox)}`);
      }
      await captureDramaEvidence(page, "workbench-settings-compact");
      await settings.press("Escape");
      await settings.waitFor({ state: "detached" });
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "工作台设置");
      if (JSON.stringify(await visibleWorkbenchTabs.getByRole("tab").allTextContents()) !== JSON.stringify(["短剧"])
        || await visibleWorkbenchTabs.getByRole("tab", { selected: true }).textContent() !== "短剧") {
        throw new Error("Hiding the active tab did not switch to the remaining workbench.");
      }
      await visibleWorkbenchTabs.getByRole("tab").press("ArrowRight");
      if (await visibleWorkbenchTabs.getByRole("tab", { selected: true }).textContent() !== "短剧") {
        throw new Error("Workbench keyboard navigation reopened a hidden tab.");
      }
      // Compact modal behavior is covered above. Return to desktop before sidebar
      // navigation, whose compact sheet closes asynchronously after each selection.
      await page.setViewportSize({ width: 1_440, height: 900 });
      await page.waitForFunction(() => document.querySelector("[data-oh-story-scroller]")?.getAttribute("data-oh-story-layout") === "wide");
      const preferenceWorkspace = await workspaceInSidebar(page, plainWorkspace.workspace.title);
      await preferenceWorkspace.hover();
      await page.getByRole("button", { name: `New session in ${plainWorkspace.workspace.title}`, exact: true })
        .or(page.getByRole("button", { name: `在“${plainWorkspace.workspace.title}”中新建会话`, exact: true })).click();
      // Blank Sessions have no Session hierarchy header. Observe the mounted
      // conversation identity and selected sidebar row instead.
      // The main Conversation, as dsh-dom-contract's isMainConversation decides it (inlined: this runs in the page).
      await page.waitForFunction(({ previousId, contentSelector, sessionAttribute, variantAttribute, sidebarChat }) => {
        const content = Array.from(document.querySelectorAll<HTMLElement>(contentSelector))
          .find((element) => {
            const variant = element.getAttribute(variantAttribute);
            const main = variant !== null ? variant === "main" : element.closest(sidebarChat) === null;
            return main && element.getClientRects().length > 0;
          });
        const id = content?.getAttribute(sessionAttribute);
        return id !== undefined && id !== null && id !== previousId;
      }, { previousId: plainSession.sessionId, contentSelector: CONVERSATION_CONTENT, sessionAttribute: CONVERSATION_SESSION_ATTRIBUTE, variantAttribute: CONVERSATION_VARIANT_ATTRIBUTE, sidebarChat: SIDEBAR_CHAT });
      await page.getByRole("treeitem", { selected: true }).filter({ hasText: /^(?:New Session|新会话)$/iu }).first()
        .waitFor({ state: "visible", timeout: 10_000 });
      await visibleWorkbenchTabs.getByRole("tab", { name: "短剧", selected: true, exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      if (await visibleWorkbenchTabs.getByRole("tab").count() !== 1) throw new Error("A new Session ignored workspace tab preferences.");
      await settingsButton.click();
      await settings.getByRole("checkbox", { name: "游戏", exact: true }).check();
      await settings.getByRole("checkbox", { name: "短剧", exact: true }).uncheck();
      await settings.press("Escape");
      await settings.waitFor({ state: "detached" });
      await selectSession(page, plainWorkspace.workspace.title, plainSessionTitle);
      await visibleWorkbenchTabs.getByRole("tab", { name: "游戏", selected: true, exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      if (await visibleWorkbenchTabs.getByRole("tab").count() !== 1) throw new Error("Returning to Session A restored its stale tab preference instead of Session B's workspace choice.");
      await page.reload({ waitUntil: "networkidle" });
      await selectSession(page, plainWorkspace.workspace.title, plainSessionTitle);
      await visibleWorkbenchTabs.getByRole("tab", { name: "游戏", selected: true, exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      if (await visibleWorkbenchTabs.getByRole("tab").count() !== 1) throw new Error("Hidden workbenches did not survive reload.");
      await selectSession(page, storyWorkspace.workspace.title, storySessionTitle);
      await visibleWorkbenchTabs.getByRole("tab", { name: "小说", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
      if (await visibleWorkbenchTabs.getByRole("tab").count() !== 4) throw new Error("Tab preferences leaked to another workspace.");
      await selectSession(page, plainWorkspace.workspace.title, plainSessionTitle);
      await settingsButton.click();
      await settings.getByRole("button", { name: "显示全部", exact: true }).click();
      await settings.getByRole("button", { name: "关闭工作台设置", exact: true }).click();
      await settings.waitFor({ state: "detached" });
      if (await visibleWorkbenchTabs.getByRole("tab").count() !== 4) throw new Error("Workbench settings did not restore all tabs.");
      if (await visibleWorkbenchTabs.getByRole("tab", { selected: true }).textContent() !== "游戏") throw new Error("Restoring hidden tabs revived a stale Session selection.");
      for (const label of ["游戏", "视频", "小说"]) {
        await visibleWorkbenchTabs.getByRole("tab", { name: label, exact: true }).click();
        await settingsButton.click();
        await settings.waitFor({ state: "visible" });
        await settings.press("Escape");
        await settings.waitFor({ state: "detached" });
      }
      if (pageErrors.length > 0) throw new Error(`Browser module raised errors: ${pageErrors.join("; ")}`);
      } finally {
        await browser.close();
      }
    }

    process.stdout.write(`${JSON.stringify({
      ok: true,
      dshVersion,
      architecture: "pure-plugin",
      sessionApi: true,
      skills: ohStorySkills.length,
      dramaSkills: dramaSkills.length,
      gameSkills: gameSkills.length,
      userInvocableVideoSkills: videoSkills.length,
      provider: useRealDeepSeek ? "deepseek-official" : "local-fixture",
      fixtures: [storyProjectName, dramaProjectName, generatedGameId, altGameId],
      uiSlots: ["conversation.hero.frame", "shell.overlay", "plugins.bundle.config", "tool.call.toolview"],
      workbenchGate: "creative-project-only",
      workbenchCollapse: "per-workspace",
      workbenchTabs: "per-workspace-hide-restore-persist",
      threeColumn: true,
      gameStudio: "preview-left-chat-right",
      videoStudio: "preview-canvas-documents",
      videoPreviewRoles: ["source", "edited", "final"],
      playableIframe: true,
      gameSaveRestore: true,
      mixedStaticComposition: !useRealDeepSeek,
      previewCsp: "asset-prefix-only",
      gameModeExit: true,
      gameModeState: "preserved",
      qaArtifactChecks: 6,
      qaSurface: "hidden",
      gamePreviewState: "preserved-across-tabs",
      qaArtifactBinding: "current-build-aware",
      compactGameViewport: 500,
      agentWriteStreaming: !useRealDeepSeek,
      roleToolE2e: !useRealDeepSeek,
      atomicCasWriters: candidates.length,
      compactViewport: 500
    })}\n`);
  } catch (error) {
    const apiKey = process.env.DEEPSEEK_API_KEY;
    const redact = (value: string): string => apiKey === undefined ? value : value.replaceAll(apiKey, "[REDACTED]");
    // eslint-disable-next-line preserve-caught-error -- The original cause may contain credentials; retain only redacted diagnostics.
    throw new Error(`${redact(error instanceof Error ? error.stack ?? String(error) : String(error))}\nMock requests: ${JSON.stringify(mockDeepSeek?.requests ?? [])}\nDSH logs:\n${redact(logs.join("").slice(-16_000))}`);
  } finally {
    if (firstRunBrowser !== undefined) await firstRunBrowser.close();
    if (child !== undefined) await stopDshProcess(child);
    if (mockDeepSeek !== undefined) await closeServer(mockDeepSeek.server);
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

await main();
