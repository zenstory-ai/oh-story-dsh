import { Context } from "@deepseek-ai/cordis";
import type { SessionEvent, SessionId } from "@deepseek-ai/dsh-session";
import SessionProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import { describe, expect, it, vi } from "vitest";
import { backgroundWorkProjection, registerBackgroundWorkProjection } from "../src/background-work-projection.js";

interface LoggedEvent { readonly type: string; readonly data: unknown }
const log = (...events: readonly LoggedEvent[]): SessionEvent[] =>
  events.map((event, seq) => ({ ...event, seq, time: 0 }) as unknown as SessionEvent);
const init = () => backgroundWorkProjection.init({ id: "s" as SessionId });
const fold = (...events: readonly LoggedEvent[]) => backgroundWorkProjection.wire.view(log(...events).reduce(backgroundWorkProjection.apply, init()));
const registered = (jobId: string, kind = "oh-story-media", owner = "s") => ({ type: "job/registered", data: { jobId, kind, owner, label: `production_tool.py run . --job-id ${jobId}` } });
const settled = (jobId: string, status: string, detail?: string, cause?: string) => ({ type: "job/settled", data: { jobId, status, detail, cause } });
const message = (source: object) => ({ type: "user/message", data: { source, content: [] } });

// How DSH writes the real events is covered by the media-run-jobs and background-roles contract tests.
describe("background work folded from the Session log", () => {
  it("follows media jobs only, and keeps the first recorded end", () => {
    const { media } = fold(registered("shell", "bash"), registered("a"), registered("b"), settled("shell", "killed"), settled("b", "completed", "exit code: 0"),
      message({ kind: "oh-story-lost-work", jobIds: ["a", "b"], runIds: [], inheritedIds: [] }));
    // `a` was running when DSH was killed, so the log holds no end but our own notice, and the script may still run.
    expect(media.map(({ jobId, outcome }) => [jobId, outcome])).toEqual([["a", "lost"], ["b", "finished"]]);
    // Closing the Session kills its jobs too, which is not the creator stopping them.
    expect(fold(registered("a"), settled("a", "killed", undefined, "teardown"), registered("b"), settled("b", "killed", undefined, "kill")).media.map(({ outcome }) => outcome)).toEqual(["interrupted", "stopped"]);
    expect(fold(registered("a")).media).toEqual([{ jobId: "a", label: "production_tool.py run . --job-id a" }]);
  });

  it("marks a run of the Session this one was copied from and leaves its end open", () => {
    expect(fold(registered("a", "oh-story-media", "original"), registered("b"), message({ kind: "oh-story-lost-work", jobIds: [], runIds: [], inheritedIds: ["a"] })).media)
      .toEqual([expect.objectContaining({ jobId: "a", elsewhere: true }), { jobId: "b", label: "production_tool.py run . --job-id b" }]);
    expect(fold(registered("a", "oh-story-media", "original")).media[0]).not.toHaveProperty("outcome");
  });

  it("shows a Role that DSH cut off as interrupted, until it reports again", () => {
    const settledRole = message({ kind: "subagent-settled", senderSessionId: "child", stopReason: "completed" });
    const cutOff = message({ kind: "oh-story-lost-work", jobIds: [], runIds: ["child"], inheritedIds: ["other"] });
    expect(fold(settledRole, cutOff).roles).toEqual({ child: "interrupted" });
    expect(fold(cutOff, settledRole).roles).toEqual({ child: "finished" });
  });

  it("does no work for unrelated events and survives a checkpoint", () => {
    const state = log(registered("a"), settled("a", "failed", "x"), message({ kind: "subagent-settled", senderSessionId: "child", stopReason: "max-tokens" })).reduce(backgroundWorkProjection.apply, init());
    expect(state.work.roles).toEqual({ child: "failed" });
    for (const event of log({ type: "turn/start", data: { turn: 1 } }, registered("b", "bash"), settled("a", "killed"), message({ kind: "user" }), message({ kind: "subagent-settled", senderSessionId: "old" }))) {
      expect(backgroundWorkProjection.apply(state, event)).toBe(state);
    }
    expect(backgroundWorkProjection.stateSchema.parse(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it("reaches DSH's projection registry as a client view that Session lists leave out", async () => {
    const root = new Context();
    const keys: string[] = [];
    await root.plugin({ name: "session-data", apply: (context: Context) => {
      context.provide("sessionData", { register: (definition: { key: string }) => { keys.push(definition.key); return Promise.resolve({ dispose: vi.fn(), stateOf: vi.fn() }); } } as never);
    } });
    await root.plugin(SessionProjectionRegistry);
    await root.plugin({ name: "oh-story-background", apply: registerBackgroundWorkProjection });
    await vi.waitFor(() => { expect(keys).toContain("ohStoryBackground"); });
    expect([...root.sessionProjections.summaryKeys()]).not.toContain("ohStoryBackground");
    await root.fiber.dispose();
  });
});
