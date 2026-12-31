/**
 * A local stand-in for DeepSeek's Anthropic-compatible Messages API. It answers each smoke prompt
 * with a scripted text or tool call, records what it was asked, and lets a test hold chosen turns
 * open so in-flight UI is asserted against a running Session rather than a timer.
 */
import { createServer as createHttpServer, type ServerResponse } from "node:http";

import { MUTATION_TOOL_ARGUMENTS } from "../../packages/dsh-plugin/src/tool-arguments.js";

import {
  agentMutationContent,
  applyPatchGateDenial,
  applyPatchGateInput,
  applyPatchGatePrompt,
  applyPatchGateReply,
  agentMutationPath,
  agentMutationPrompt,
  agentMutationReply,
  backgroundRoles,
  backgroundRolesPrompt,
  dramaReply,
  gameReply,
  gameUpdateContent,
  gameUpdatePath,
  gameUpdatePrompt,
  gameUpdateReply,
  longReplyContent,
  longReplyPrompt,
  mediaJobNoticeReply,
  mediaJobs,
  mediaJobWaitingReply,
  plainPrompt,
  plainReply,
  plainWriteContent,
  plainWritePath,
  plainWritePrompt,
  plainWriteReply,
  productionIntentArgs,
  productionIntentReply,
  productionIntentSmokePrompt,
  researchChildPrompt,
  researchChildReply,
  researchChildRequiredTools,
  researchParentReply,
  researchSmokePrompt,
  roleChildPrompt,
  roleChildReply,
  roleChildRequiredTools,
  roleParentReply,
  roleProjectExcerpt,
  roleProjectFile,
  roleReference,
  roleReferenceExcerpt,
  roleSmokePrompt,
  roleWaitingReply,
  storyProjectName,
  storyReply,
  todoLayoutItems,
  todoLayoutPrompt,
  videoReply,
  videoUpdatePrompt,
  videoUpdateReply
} from "./fixtures.js";

/** Turns a test can hold open: the drama production stages, the Agent's streamed `write`, and a Role's closing answer. */
export type HeldTurn = "production" | "write" | "role";

/** A caller's own answer to a prompt containing `prompt`, for surfaces that are shown rather than asserted. */
export interface ScriptedReply {
  readonly prompt: string;
  readonly reply: string;
}

export interface MockDeepSeekOptions {
  /** Checked before the smoke's own script; without any, every prompt gets the smoke's answer. */
  readonly replies?: readonly ScriptedReply[];
}

export interface MockDeepSeek {
  readonly baseURL: string;
  /** Every model request, by kind, in arrival order. */
  readonly requests: string[];
  /**
   * Hold the next turns of `kind` open at their hold point — a production stage or a Role's
   * closing answer after its first text delta, an Agent `write` halfway through its streamed arguments — until {@link release}.
   * The Session stays running for exactly as long as the test needs, instead of for a fixed timer.
   */
  hold(kind: HeldTurn): void;
  /** Let every held turn of `kind` finish streaming; later turns of that kind stream straight through. */
  release(kind: HeldTurn): void;
  /** Release every held kind; the harness calls this after each scenario so a failed one leaves nothing parked. */
  releaseAll(): void;
  /** Resolve once `count` requests of `kind` have arrived, or fail with the request log. */
  waitForRequests(kind: string, count: number, timeoutMs?: number): Promise<void>;
  /** Resolve once a turn of `kind` is parked at its hold point. */
  waitForHeld(kind: HeldTurn, timeoutMs?: number): Promise<void>;
  close(): Promise<void>;
}

type MessagesEvent = { readonly type: string } & Readonly<Record<string, unknown>>;

interface WireMessage {
  readonly role?: string;
  readonly content?: unknown;
}

/**
 * DSH 0.1.7's DeepSeek provider speaks the Anthropic-compatible Messages API
 * (`<base>/v1/messages`), so the fixture streams Messages events rather than
 * chat-completion chunks. A response is one text block or its tool calls.
 */
function messagesStream(blocks: readonly { readonly block: MessagesEvent; readonly deltas: readonly MessagesEvent[] }[], stopReason: "end_turn" | "tool_use"): MessagesEvent[] {
  return [
    { type: "message_start", message: { id: `msg_${crypto.randomUUID()}`, type: "message", role: "assistant", model: "deepseek-fixture", content: [], stop_reason: null, usage: { input_tokens: 12, output_tokens: 0 } } },
    ...blocks.flatMap(({ block, deltas }, index) => [
      { type: "content_block_start", index, content_block: block },
      ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })),
      { type: "content_block_stop", index }
    ]),
    { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 20 } },
    { type: "message_stop" }
  ];
}

export function messagesText(chunks: readonly string[]): MessagesEvent[] {
  return messagesStream([{ block: { type: "text", text: "" }, deltas: chunks.map((text) => ({ type: "text_delta", text })) }], "end_turn");
}

/** Arguments arrive as small JSON deltas so the workbench sees a call before it can run. */
function directToolCalls(calls: readonly { readonly id: string; readonly name: string; readonly args: unknown }[]): MessagesEvent[] {
  return messagesStream(calls.map(({ id, name, args }) => {
    const argumentsJson = JSON.stringify(args);
    const chunks = argumentsJson.match(/.{1,14}/gu) ?? [argumentsJson];
    return { block: { type: "tool_use", id, name, input: {} }, deltas: chunks.map((json) => ({ type: "input_json_delta", partial_json: json })) };
  }), "tool_use");
}

/** An Agent Mode program making one call, with file contents the way DSH's prompt asks for them: an array of lines, joined. */
function toolProgram(name: string, args: unknown): string {
  const fields = Object.entries(args as Readonly<Record<string, unknown>>).map(([key, value]) => `  ${key}: ${key === "content" && typeof value === "string"
    ? `[\n${value.split("\n").map((line) => `    ${JSON.stringify(line)}`).join(",\n")}\n  ].join("\\n")`
    : JSON.stringify(value)}`);
  return `inspect(await tools.${name}({\n${fields.join(",\n")}\n}))`;
}

function wireBlocks(message: WireMessage): readonly { readonly type?: string }[] {
  return Array.isArray(message.content) ? message.content as readonly { readonly type?: string }[] : [];
}

/** Messages carries tool results as user messages; a prompt is a user message without one. */
function isToolResult(message: WireMessage): boolean {
  return message.role === "user" && wireBlocks(message).some((block) => block.type === "tool_result");
}

interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

function deferred(): Deferred {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((accept) => { resolve = accept; });
  return { promise, resolve };
}

/** Wait until `ready()` holds, re-checking whenever `notify` fires; fail with `describe()` after the timeout. */
function waitUntil(listeners: Set<() => void>, ready: () => boolean, describe: () => string, timeoutMs: number): Promise<void> {
  if (ready()) return Promise.resolve();
  return new Promise<void>((accept, reject) => {
    const check = (): void => {
      if (!ready()) return;
      clearTimeout(timer);
      listeners.delete(check);
      accept();
    };
    const timer = setTimeout(() => {
      listeners.delete(check);
      reject(new Error(describe()));
    }, timeoutMs);
    listeners.add(check);
  });
}

/** Stream a scripted reply at a reading pace, reporting token counts in proportion to the real text. */
async function streamScripted(response: ServerResponse, reply: string, requestLength: number): Promise<void> {
  const chunks = reply.match(/[\s\S]{1,6}/gu) ?? [reply];
  const usage = { input_tokens: Math.round(requestLength / 4), output_tokens: Math.round(reply.length * 0.7) };
  response.writeHead(200, { "cache-control": "no-cache", "content-type": "text/event-stream", connection: "keep-alive" });
  for (const event of messagesText(chunks)) {
    if (response.destroyed) return;
    const counted = event.type === "message_start"
      ? { ...event, message: { ...event.message as object, usage: { input_tokens: usage.input_tokens, output_tokens: 0 } } }
      : event.type === "message_delta" ? { ...event, usage: { output_tokens: usage.output_tokens } } : event;
    response.write(`event: ${event.type}\ndata: ${JSON.stringify(counted)}\n\n`);
    if (event.type === "content_block_delta") await new Promise((accept) => setTimeout(accept, 45));
  }
  response.end();
}

/** Text of the user turn, so a scripted prompt matches whatever characters JSON would escape. */
function promptText(message: WireMessage | undefined): string {
  if (message === undefined) return "";
  if (typeof message.content === "string") return message.content;
  return wireBlocks(message).map((block) => (block as { readonly text?: unknown }).text).filter((text): text is string => typeof text === "string").join("\n");
}

export async function startMockDeepSeek(options: MockDeepSeekOptions = {}): Promise<MockDeepSeek> {
  const requests: string[] = [];
  const gates = new Map<HeldTurn, Deferred>();
  const parked = new Map<HeldTurn, number>();
  const listeners = new Set<() => void>();
  const notify = (): void => { for (const listener of [...listeners]) listener(); };
  const record = (kind: string): void => { requests.push(kind); notify(); };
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
      // An Agent Mode (`ptc`) request declares only `run_code` and lists the other tools in its SDK prompt.
      const direct = ((payload as { readonly tools?: readonly { readonly name?: unknown }[] }).tools ?? []).map((tool) => tool.name).filter((name): name is string => typeof name === "string");
      const ptc = direct.includes("run_code") && !direct.includes("write");
      const offeredTools = ptc ? [...serialized.matchAll(/Available `run_code` tool `([^`]+)`/gu)].map((match) => match[1]!) : direct;
      const messagesToolCalls = (calls: Parameters<typeof directToolCalls>[0]): MessagesEvent[] => ptc
        ? directToolCalls([{ id: calls[0]!.id, name: "run_code", args: { code: calls.map(({ name, args }) => toolProgram(name, args)).join("\n"), description: calls[0]!.name } }])
        : directToolCalls(calls);
      const messagesToolCall = (id: string, name: string, args: unknown): MessagesEvent[] => messagesToolCalls([{ id, name, args }]);
      const messages = (payload as { readonly messages?: readonly WireMessage[] }).messages ?? [];
      const lastUserIndex = messages.findLastIndex((message) => message.role === "user" && !isToolResult(message));
      const currentTurn = JSON.stringify(messages.slice(Math.max(lastUserIndex, 0)));
      const userText = promptText(messages[lastUserIndex]);
      const scripted = options.replies?.find((entry) => userText.includes(entry.prompt));
      const gameUpdateTurn = currentTurn.includes(gameUpdatePrompt);
      const videoUpdateTurn = currentTurn.includes(videoUpdatePrompt);
      const plainWriteTurn = currentTurn.includes(plainWritePrompt);
      const agentWriteTurn = currentTurn.includes(agentMutationPrompt);
      const mutationTurn = agentWriteTurn || gameUpdateTurn || plainWriteTurn;
      const todoLayoutTurn = currentTurn.includes(todoLayoutPrompt);
      const longReplyTurn = currentTurn.includes(longReplyPrompt);
      // Both drama stages the workbench dispatches can be held open, so their task cards stay in
      // flight while the running-turn controls are asserted. Assembly moved to /short-drama-edit
      // in Drama 0.7.
      const productionTurn = currentTurn.includes("/short-drama-produce") || currentTurn.includes("/short-drama-edit");
      const roleParentTurn = currentTurn.includes(roleSmokePrompt);
      const productionIntentTurn = currentTurn.includes(productionIntentSmokePrompt);
      const roleChildTurn = serialized.includes(roleChildPrompt) && !serialized.includes(roleSmokePrompt);
      const researchParentTurn = currentTurn.includes(researchSmokePrompt);
      const researchChildTurn = serialized.includes(researchChildPrompt) && !serialized.includes(researchSmokePrompt);
      const backgroundRolesTurn = currentTurn.includes(backgroundRolesPrompt);
      const backgroundRoleChild = serialized.includes(backgroundRolesPrompt) ? undefined : backgroundRoles.find((entry) => serialized.includes(entry.prompt));
      const mediaJob = mediaJobs.find((entry) => currentTurn.includes(entry.prompt));
      const hasToolResult = messages.slice(lastUserIndex + 1).some(isToolResult);
      // What reached the Agent since its last answer, tool results aside. DSH reports a finished Role
      // or job there, in a turn of its own.
      const arrived = messages.slice(messages.findLastIndex((message) => message.role === "assistant") + 1).map(promptText).join("\n");
      const roleReported = /Background subagent [\w-]+ /u.test(arrived);
      const mediaReported = /background job [\w-]+ \(oh-story-media: /u.test(arrived);
      const currentToolResults = JSON.stringify(messages.slice(lastUserIndex + 1).filter(isToolResult));
      const applyPatchGateTurn = currentTurn.includes(applyPatchGatePrompt);
      let events: MessagesEvent[];
      if (scripted !== undefined) {
        record("scripted");
        await streamScripted(response, scripted.reply, serialized.length);
        return;
      }
      if (applyPatchGateTurn && !hasToolResult) {
        const offered = offeredTools.includes("apply_patch");
        if (!offered) {
          record("apply-patch-not-offered");
          response.writeHead(422, { "content-type": "application/json" }).end('{"error":"the Session was not offered apply_patch"}');
          return;
        }
        record("apply-patch-gate-start");
      } else if (applyPatchGateTurn) {
        // Only the gate's own denial, returned as the tool result, proves the hook read `input`.
        const toolResults = JSON.stringify(messages.filter(isToolResult));
        record(toolResults.includes(applyPatchGateDenial) ? "apply-patch-gate-denied" : `apply-patch-gate-not-denied:${toolResults.slice(0, 400)}`);
      }
      if (roleParentTurn && offeredTools.includes("oh_story_bundled_reference")) {
        // Only the Roles that read the bundled references may carry this tool's long path list.
        record("role-parent-offered-reference");
        response.writeHead(422, { "content-type": "application/json" }).end('{"error":"the main Agent was offered the Role reference tool"}');
        return;
      }
      if (roleChildTurn || researchChildTurn) {
        // DSH Web registers the file and shell tools in the preset scope, not globally (#167):
        // the child must still be offered them, and the Role restriction must still hide oh_story_role.
        const offered = offeredTools;
        const missing = (roleChildTurn ? roleChildRequiredTools : researchChildRequiredTools).filter((name) => !offered.includes(name));
        if (missing.length > 0 || offered.includes("oh_story_role")) {
          record(`role-child-tools-mismatch:${JSON.stringify({ missing, offered })}`);
          response.writeHead(422, { "content-type": "application/json" }).end(JSON.stringify({ error: "Role child was offered the wrong tools", missing, offered }));
          return;
        }
      }
      const refuse = (kind: string, error: string): void => {
        record(kind);
        response.writeHead(422, { "content-type": "application/json" }).end(JSON.stringify({ error, arrived, currentToolResults }));
      };
      if (roleReported) {
        // The Role's own words must be in the message itself: the main Agent has nothing else to read.
        const findings = backgroundRoles.filter((entry) => arrived.includes(entry.reply)).map((entry) => entry.reply);
        const [kind, reply] = arrived.includes(roleChildReply) ? ["role-parent-resume", roleParentReply]
          : arrived.includes(researchChildReply) ? ["research-parent-resume", researchParentReply]
            : ["background-roles-resume", findings.join(" ")];
        if (reply === "") {
          refuse("role-notice-missing-result", "a finished Role was reported without its result");
          return;
        }
        record(kind!);
        events = messagesText([reply!]);
      } else if (mediaReported) {
        record("media-job-notice");
        events = messagesText([mediaJobNoticeReply]);
      } else if ((roleParentTurn || researchParentTurn || backgroundRolesTurn) && hasToolResult) {
        // The rendered result, or the value a `run_code` program printed.
        if (!/Started Role|kind\W{1,8}started/u.test(currentToolResults)) {
          refuse("role-parent-not-started", "oh_story_role did not report a started Role");
          return;
        }
        record(roleParentTurn ? "role-parent-started" : researchParentTurn ? "research-parent-started" : "background-roles-started");
        events = messagesText([roleWaitingReply]);
      } else if (mediaJob !== undefined && hasToolResult) {
        if (!currentToolResults.includes("started background job ")) {
          refuse("media-job-not-started", "oh_story_media_run did not start a background job");
          return;
        }
        record("media-job-started");
        events = messagesText([mediaJobWaitingReply]);
      } else if (backgroundRolesTurn) {
        record("background-roles-start");
        events = messagesToolCalls(backgroundRoles.map(({ role, prompt }, index) => ({ id: `call_background_role_${String(index)}`, name: "oh_story_role", args: { role, prompt } })));
      } else if (mediaJob !== undefined) {
        record("media-job-start");
        events = messagesToolCall(`call_media_job_${mediaJob.name}`, "oh_story_media_run", { script: "video-recap/tts.py", args: mediaJob.args });
      } else if (backgroundRoleChild !== undefined) {
        record("background-role-child");
        events = messagesText([backgroundRoleChild.reply]);
      } else if (applyPatchGateTurn && !hasToolResult) {
        events = messagesToolCall("call_apply_patch_gate_smoke", "apply_patch", { [MUTATION_TOOL_ARGUMENTS.apply_patch.patch]: applyPatchGateInput });
      } else if (applyPatchGateTurn) {
        events = messagesText([applyPatchGateReply]);
      } else if (researchChildTurn) {
        record("research-child");
        events = messagesText([researchChildReply]);
      } else if (roleChildTurn && !hasToolResult) {
        record("role-child-reference-start");
        events = messagesToolCall("call_oh_story_reference_smoke", "oh_story_bundled_reference", { reference: roleReference });
      } else if (roleChildTurn) {
        // The child's own prompt quotes neither excerpt, so only successful tool results prove the reads.
        const toolResults = JSON.stringify(messages.filter(isToolResult));
        if (!toolResults.includes(roleReferenceExcerpt) || /"is_error":true/u.test(toolResults)) {
          record("role-child-reference-missing-result");
          response.writeHead(422, { "content-type": "application/json" }).end(JSON.stringify({ error: "bundled reference result was not returned to the child", toolResults }));
          return;
        }
        if (!toolResults.includes(roleProjectExcerpt)) {
          record("role-child-read-start");
          events = messagesToolCall("call_oh_story_role_read_smoke", "read", { file_path: roleProjectFile });
        } else {
          record("role-child-read-resume");
          events = messagesText([roleChildReply]);
        }
      } else if ((mutationTurn || todoLayoutTurn || roleParentTurn || researchParentTurn || productionIntentTurn) && !hasToolResult) {
        const tool = roleParentTurn
          ? { id: "call_oh_story_role_smoke", name: "oh_story_role", args: { role: "narrative-writer", prompt: roleChildPrompt } }
          : researchParentTurn
          ? { id: "call_oh_story_research_smoke", name: "oh_story_role", args: { role: "story-researcher", prompt: researchChildPrompt } }
          : productionIntentTurn
            ? { id: "call_oh_story_production_smoke", name: "oh_story_production", args: productionIntentArgs }
          : todoLayoutTurn
            ? { id: "call_todo_layout", name: "todo_write", args: { todos: todoLayoutItems } }
            : gameUpdateTurn
              ? { id: "call_game_build_update_smoke", name: "write", args: { file_path: gameUpdatePath, content: gameUpdateContent } }
            : plainWriteTurn
              ? { id: "call_plain_write_smoke", name: "write", args: { file_path: plainWritePath, content: plainWriteContent } }
              : { id: `call_oh_story_write_${crypto.randomUUID()}`, name: "write", args: { file_path: agentMutationPath, content: agentMutationContent } };
        record(roleParentTurn ? "role-parent-start" : researchParentTurn ? "research-parent-start" : productionIntentTurn ? "production-intent" : todoLayoutTurn ? "todo" : gameUpdateTurn ? "game-write" : plainWriteTurn ? "plain-write" : "write");
        events = messagesToolCall(tool.id, tool.name, tool.args);
      } else {
        record(productionTurn ? "production" : "other");
        const content = longReplyTurn
          ? longReplyContent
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
      const closed = new Promise<void>((accept) => { response.once("close", () => { accept(); }); });
      // A production stage or a Role parks after its first text delta, so DSH reports the Session running;
      // an Agent write parks halfway through its arguments, so the editor shows partial content.
      const roleAnswer = (roleChildTurn || researchChildTurn || backgroundRoleChild !== undefined)
        && (events[1]?.content_block as { readonly type?: string } | undefined)?.type === "text";
      const heldKind: HeldTurn | undefined = productionTurn ? "production" : agentWriteTurn && !hasToolResult ? "write"
        : roleAnswer ? "role" : undefined;
      const holdAt = heldKind === "production" || heldKind === "role" ? 3 : heldKind === "write" ? 2 + Math.floor((events.length - 5) / 2) : -1;
      for (const [index, event] of events.entries()) {
        if (index === holdAt && heldKind !== undefined) {
          const gate = gates.get(heldKind);
          if (gate !== undefined) {
            parked.set(heldKind, (parked.get(heldKind) ?? 0) + 1);
            notify();
            await Promise.race([gate.promise, closed]);
            parked.set(heldKind, (parked.get(heldKind) ?? 1) - 1);
          }
        }
        // DSH canceled the turn while it was held: nothing is left to stream to.
        if (response.destroyed || response.writableEnded) return;
        response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        // Streaming cadence, not a synchronization point: these turns show progress while they run.
        if (videoUpdateTurn || todoLayoutTurn || (mutationTurn && !hasToolResult)) {
          await new Promise((accept) => setTimeout(accept, videoUpdateTurn ? 300 : todoLayoutTurn ? 500 : 180));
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
  return {
    baseURL: `http://127.0.0.1:${String(address.port)}`,
    requests,
    hold(kind) {
      if (!gates.has(kind)) gates.set(kind, deferred());
    },
    release(kind) {
      gates.get(kind)?.resolve();
      gates.delete(kind);
    },
    releaseAll() {
      for (const gate of gates.values()) gate.resolve();
      gates.clear();
    },
    waitForRequests(kind, count, timeoutMs = 20_000) {
      return waitUntil(listeners, () => requests.filter((entry) => entry === kind).length >= count,
        () => `The DeepSeek fixture saw ${String(requests.filter((entry) => entry === kind).length)} of ${String(count)} "${kind}" requests: ${JSON.stringify(requests)}`, timeoutMs);
    },
    waitForHeld(kind, timeoutMs = 20_000) {
      return waitUntil(listeners, () => (parked.get(kind) ?? 0) > 0,
        () => `No "${kind}" turn reached its hold point: ${JSON.stringify(requests)}`, timeoutMs);
    },
    async close() {
      for (const gate of gates.values()) gate.resolve();
      gates.clear();
      server.closeAllConnections();
      await new Promise<void>((accept, reject) => server.close((error) => error ? reject(error) : accept()));
    }
  };
}
