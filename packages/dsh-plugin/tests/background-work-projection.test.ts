import { Context } from "@deepseek-ai/cordis";
import type { SessionEvent } from "@deepseek-ai/dsh-session";
import SessionProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import { describe, expect, it, vi } from "vitest";
import { backgroundWorkProjection, registerBackgroundWorkProjection } from "../src/background-work-projection.js";

interface LoggedEvent { readonly type: string; readonly data: unknown }
const log = (...events: readonly LoggedEvent[]): SessionEvent[] =>
  events.map((event, seq) => ({ ...event, seq, time: 0 }) as unknown as SessionEvent);
const fold = (...events: readonly LoggedEvent[]) => log(...events).reduce(backgroundWorkProjection.apply, backgroundWorkProjection.init());
const registered = (jobId: string, kind = "oh-story-media") => ({ type: "job/registered", data: { jobId, kind, label: `production_tool.py run . --job-id ${jobId}` } });
const settled = (jobId: string, status: string, detail?: string, cause?: string) => ({ type: "job/settled", data: { jobId, status, detail, cause } });
const message = (source: object) => ({ type: "user/message", data: { source, content: [] } });

// How DSH writes the real events is covered by the media-run-jobs and background-roles contract tests.
describe("background work folded from the Session log", () => {
  it("follows media jobs only, and keeps the first recorded end", () => {
    const { media } = fold(registered("shell", "bash"), registered("a"), registered("b"), settled("shell", "killed"), settled("b", "completed", "exit code: 0"),
      message({ kind: "oh-story-media-lost", jobIds: ["a", "b"] }));
    // `a` was running when DSH crashed, so the log holds no end but our own notice.
    expect(media.map(({ jobId, outcome }) => [jobId, outcome])).toEqual([["a", "interrupted"], ["b", "finished"]]);
    // Closing the Session kills its jobs too, which is not the creator stopping them.
    expect(fold(registered("a"), settled("a", "killed", undefined, "teardown"), registered("b"), settled("b", "killed", undefined, "kill")).media.map(({ outcome }) => outcome)).toEqual(["interrupted", "stopped"]);
    expect(fold(registered("a")).media).toEqual([{ jobId: "a", label: "production_tool.py run . --job-id a" }]);
  });

  it("does no work for unrelated events and survives a checkpoint", () => {
    const state = fold(registered("a"), settled("a", "failed", "x"), message({ kind: "subagent-settled", senderSessionId: "child", stopReason: "max-tokens" }));
    expect(state.roles).toEqual({ child: "failed" });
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
