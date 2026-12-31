import { Context } from "@deepseek-ai/cordis";
import type { SessionEvent, SessionHeader } from "@deepseek-ai/dsh-session";
import SessionProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import type { ToolDefinition, ToolRuntime } from "@deepseek-ai/dsh-tools";
import { describe, expect, it, vi } from "vitest";
import { OH_STORY_PRODUCTION_TOOL_NAME } from "../src/production-intent.js";
import { productionProjection } from "../src/production-projection.js";
import { registerOhStoryProductionTool } from "../src/production-tool.js";

const episode = "剧集/EP001";
const focus = { action: "focus_target", episode, targetId: "SHOT-EP001-008" };
const sequence = (...shotIds: string[]) => ({ action: "set_sequence", episode, shotIds });
const job = (jobId: string, extra: object = {}) => ({ action: "track_job", episode, jobId, targetId: "SHOT-EP001-001", jobKind: "image", ...extra });

interface LoggedEvent { readonly type: string; readonly data: unknown }

/** Session events in log order; `seq` is the position, as DSH numbers them. */
function log(...events: readonly LoggedEvent[]): SessionEvent[] {
  return events.map((event, seq) => ({ ...event, seq, time: 0 }) as unknown as SessionEvent);
}
const turn = { type: "turn/start", data: { turn: 1 } };
const call = (callId: string, args: unknown, name = OH_STORY_PRODUCTION_TOOL_NAME) => (
  { type: "tool/call", data: { turn: 1, step: 1, callId, name, arguments: typeof args === "string" ? args : JSON.stringify(args) } });
const result = (toolCallId: string, isError = false) => (
  { type: "tool/result", data: { turn: 1, step: 1, message: { role: "tool", toolCallId, isError, content: [] } } });
const nested = (args: unknown, isError = false) => (
  { type: "tool/ptc-dispatch", data: { rootCallId: "r", parentCallId: "r", subCallId: "r:ptc:1", name: OH_STORY_PRODUCTION_TOOL_NAME, arguments: args, isError, content: [] } });

const fold = (events: readonly SessionEvent[], inheritedEvents = 0) => events.reduce(productionProjection.apply, productionProjection.init({} as SessionHeader, inheritedEvents));
const intents = (...events: readonly LoggedEvent[]) => productionProjection.wire.view(fold(log(...events)));

describe("production intents folded from the Session log", () => {
  it("keeps only successful, valid calls of our tool, at the event that settled them", () => {
    expect(intents(
      call("a", { action: "open_section", episode, section: "assets" }), result("a"),
      call("b", focus), result("b", true),
      call("c", "{bad"), result("c"),
      call("d", focus, "read"), result("d"),
      call("e", focus)
    )).toEqual([{ seq: 1, intent: { action: "open_section", episode, section: "assets" } }]);
  });

  it("replaces an older shot order instead of handing both to the page", () => {
    expect(intents(call("a", sequence("SHOT-A", "SHOT-B")), result("a"), call("b", sequence("SHOT-B", "SHOT-A")), result("b")))
      .toEqual([{ seq: 3, intent: sequence("SHOT-B", "SHOT-A") }]);
  });

  it("keeps a re-registered job's prompt and count when the call omits them", () => {
    expect(intents(
      call("a", job("j1", { prompt: "雨夜", expectedOutputs: 3 })), result("a"),
      call("b", job("j2")), result("b"),
      call("c", job("j1", { jobKind: "video" })), result("c")
    )).toEqual([
      { seq: 3, intent: job("j2") },
      { seq: 5, intent: job("j1", { jobKind: "video", prompt: "雨夜", expectedOutputs: 3 }) }
    ]);
  });

  it("marks the jobs registered before a fork, also when one of them is registered again after it", () => {
    const events = log(call("a", sequence("SHOT-A")), result("a"), call("b", job("j1")), result("b"), call("c", job("j2")), result("c"),
      call("d", job("j3")), result("d"), call("e", job("j1")), result("e"));
    const inherited = (count: number) => productionProjection.wire.viewSchema.parse(productionProjection.wire.view(fold(events, count)))
      .map((entry) => [entry.intent.action === "track_job" ? entry.intent.jobId : entry.intent.action, entry.inherited]);
    expect(inherited(6)).toEqual([["set_sequence", undefined], ["j2", true], ["j3", undefined], ["j1", true]]);
    expect(inherited(0).every(([, flag]) => flag === undefined)).toBe(true);
  });

  it("drops a focus request once a later Turn starts, and keeps orders and jobs", () => {
    const events = [turn, call("a", focus), result("a"), call("b", sequence("SHOT-A")), result("b")];
    expect(intents(...events).map(({ intent }) => intent.action)).toEqual(["focus_target", "set_sequence"]);
    expect(intents(...events, turn).map(({ intent }) => intent.action)).toEqual(["set_sequence"]);
  });

  it("reads Agent Mode calls from their nested dispatch", () => {
    expect(intents(nested(sequence("SHOT-A")), nested(sequence("SHOT-B"), true))).toEqual([{ seq: 0, intent: sequence("SHOT-A") }]);
  });

  const asks = (text: string, kind = "user") => ({ type: "user/message", data: { role: "user", source: { kind }, content: [{ type: "text", text }] } });
  const end = (kind: string) => ({ type: "turn/end", data: { turn: 1, reason: { kind } } });
  const label = "/short-drama-produce\n\n准备生成：第 1 集。\n任务 ID：";

  it("reports a job's preparation when the turn that was asked for it ends, not before", () => {
    expect(intents(turn, asks(`${label}j1`))).toEqual([]);
    expect(intents(turn, asks(`${label}j1\n镜头：\nSHOT-1`), end("completed"))).toEqual([{ seq: 2, intent: { action: "preparation_ended", jobId: "j1", outcome: "shown" } }]);
    for (const [reason, outcome] of [["aborted", "stopped"], ["error", "failed"], ["interrupted", "failed"], ["max-tokens", "failed"]] as const) {
      expect(intents(turn, asks(`${label}j1`), end(reason))).toEqual([{ seq: 2, intent: { action: "preparation_ended", jobId: "j1", outcome } }]);
    }
    // A later turn, or one that only mentions the label in a Skill, settles nothing.
    expect(intents(turn, asks("确认"), end("completed"))).toEqual([]);
    expect(intents(turn, asks(`${label}j1`, "skill-invocation"), end("completed"))).toEqual([]);
  });

  it("files a job under the episode it was ordered for, whatever the Agent calls that episode", () => {
    const order = asks("准备生成：第 1 集 · 镜头 01「雨夜」的关键帧。\n对象：SHOT-EP001-001\n放到：我的 短剧/剧集/EP001/制作成果/SHOT-EP001-001\n任务 ID：j1\n文件名带上任务 ID；确认后先登记任务再生成。");
    expect(intents(turn, order, call("a", job("j1")), result("a"))).toMatchObject([{ intent: { jobId: "j1", episode: "我的 短剧/剧集/EP001" } }]);
    // Registered twice under two names, it is still one job.
    expect(intents(turn, order, call("a", job("j1")), result("a"), call("b", job("j1", { episode: "我的 短剧/剧集/EP001" })), result("b"))).toHaveLength(1);
    // A job of the Agent's own, and a path that is no episode, stay as given.
    expect(intents(turn, order, call("a", job("j2")), result("a"))).toMatchObject([{ intent: { episode } }]);
    expect(intents(turn, asks("放到：../剧集/EP001/制作成果\n任务 ID：j1"), call("a", job("j1")), result("a"))).toMatchObject([{ intent: { episode } }]);
  });

  it("tells the workbench which job was called off, and still which run was registered as what", () => {
    const cancel = { action: "cancel_job", episode, jobId: "j1" };
    const seen = intents(turn, call("a", job("j1")), result("a"), call("b", cancel), result("b"));
    expect(seen).toMatchObject([{ intent: { action: "track_job", jobId: "j1" } }, { intent: cancel }]);
    // Confirmed after all: the newer registration comes last and counts.
    expect(intents(turn, call("a", cancel), result("a"), call("b", job("j1")), result("b")).map(({ intent }) => intent.action)).toEqual(["cancel_job", "track_job"]);
    expect(intents(turn, call("a", { ...cancel, jobId: " " }), result("a"))).toEqual([]);
  });

  it("does no work for unrelated events and survives a checkpoint", () => {
    const state = fold(log(call("a", job("j1")), result("a"), call("b", focus)));
    for (const event of log(turn, asks("你好"), call("x", {}, "read"), result("x"), end("completed"), { type: "session/title", data: {} })) {
      expect(productionProjection.apply(state, event)).toBe(state);
    }
    expect(productionProjection.stateSchema.parse(JSON.parse(JSON.stringify(state)))).toEqual(state);
    const prepared = fold(log(turn, asks(`${label}j1`), end("completed"), asks(`${label}j2`)));
    expect(productionProjection.stateSchema.parse(JSON.parse(JSON.stringify(prepared)))).toEqual(prepared);
    expect(productionProjection.wire.viewSchema.parse(productionProjection.wire.view(prepared))).toHaveLength(1);
    expect(() => productionProjection.wire.viewSchema.parse([{ seq: 0, intent: { action: "set_sequence", episode, shotIds: [] } }])).toThrow();
  });
});

describe("registration", () => {
  it("reaches DSH's projection registry as a client view that Session lists leave out", async () => {
    const root = new Context();
    const registered: string[] = [];
    let tool: ToolDefinition | undefined;
    await root.plugin({ name: "session-data", apply: (context: Context) => {
      context.provide("sessionData", { register: (definition: { key: string }) => { registered.push(definition.key); return Promise.resolve({ dispose: vi.fn(), stateOf: vi.fn() }); } } as never);
    } });
    await root.plugin({ name: "tools", apply: (context: Context) => {
      context.provide("tools", { register: (value: ToolDefinition) => { tool = value; } } as unknown as ToolRuntime);
    } });
    await root.plugin(SessionProjectionRegistry);
    await root.plugin({ name: "oh-story-production", inject: ["tools"], apply: registerOhStoryProductionTool });
    await vi.waitFor(() => { expect(registered).toContain("ohStoryProduction"); });
    expect(tool?.name).toBe(OH_STORY_PRODUCTION_TOOL_NAME);
    expect([...root.sessionProjections.summaryKeys()]).not.toContain("ohStoryProduction");
    await root.fiber.dispose();
  });
});
