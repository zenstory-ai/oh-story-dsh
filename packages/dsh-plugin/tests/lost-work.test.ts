import type { Agent } from "@deepseek-ai/dsh-agent";
import { describe, expect, it, vi } from "vitest";
import * as plugin from "../src/index.js";
import { lostWorkNotice } from "../src/lost-work.js";
import { DshHost, delivered, prompt } from "./support/dsh-host.js";

const registered = (jobId: string) => ({ type: "job/registered", data: { jobId, owner: "s", kind: "oh-story-media", label: jobId } });
const settled = (jobId: string) => ({ type: "job/settled", data: { jobId, cause: "producer", status: "completed", detail: "exit code: 0" } });
const nested = (name: string, args: object, meta?: object, isError = false) => ({ type: "tool/ptc-dispatch", data: { name, arguments: args, isError, content: [], meta } });
const notice = (events: readonly object[], { running = 0, inheritedEventCount = 0, header = {} } = {}) => lostWorkNotice({
  ctx: { get: (name: string) => name === "subagents" ? { capacityOf: () => ({ running, limit: 8 }) } : undefined }, inbox: { nextTurn: [], nextStep: [] },
  session: { id: "s", header, inheritedEventCount, readEvents: () => Promise.resolve(events.map((event, seq) => ({ ...event, seq }))) }
} as unknown as Agent, []);

// DSH's own logs are covered by the media-run-jobs and background-roles contract tests.
describe("lost background work", () => {
  it("counts what an Agent Mode program started, read and stopped", async () => {
    const found = await notice([
      registered("read"), registered("unread"), registered("killed"),
      // Read while it still ran, which says nothing about how it ended.
      nested("job_output", { job_id: "unread" }), settled("read"), settled("unread"),
      nested("job_output", { job_id: "read" }), nested("job_output", { job_id: "unread" }, undefined, true), nested("job_kill", { job_id: "killed" }),
      nested("oh_story_role", { role: "story-explorer", prompt: "x" }, { kind: "started", runId: "child-1", name: "agent-1" }),
      nested("oh_story_role", { role: "story-explorer", prompt: "x" }, { kind: "finished", runId: "child-2" }),
      nested("oh_story_role", { role: "story-explorer", prompt: "x" }, undefined, true)
    ]);
    expect(found?.source).toMatchObject({ jobIds: ["unread"], runIds: ["child-1"], inheritedIds: [], form: "notice", summary: "1 个媒体任务已中断或结果未送达；1 个 Role 已中断或结果未送达" });
    expect(found?.content).toEqual([{ type: "text", text: expect.stringContaining("agent-1 (story-explorer)") }]);
    expect(await notice([registered("killed"), nested("job_kill", { job_id: "killed" })])).toBeUndefined();
  });

  it("waits with this Session's own Roles while a subagent works, and leaves subagents alone", async () => {
    const role = (runId: string) => nested("oh_story_role", { role: "story-explorer", prompt: "x" }, { kind: "started", runId, name: runId });
    const events = [role("copied"), role("own")];
    expect((await notice(events, { running: 1, inheritedEventCount: 1 }))?.source).toMatchObject({ runIds: [], inheritedIds: ["copied"] });
    expect((await notice(events, { inheritedEventCount: 1 }))?.source).toMatchObject({ runIds: ["own"], inheritedIds: ["copied"] });
    expect(await notice(events, { header: { origin: "subagent" } })).toBeUndefined();
  });

  it("is reported by the whole plugin, and a failed check does not stop the turn", async () => {
    const host = await DshHost.start({ model: () => "ok", setup: (context) => {
      for (const service of ["skills", "typert", "webServer"]) context.provide(service as never, { registerProvider: vi.fn(), register: vi.fn() } as never);
    } });
    await host.context.plugin(plugin, {});
    const { agent } = await host.open();
    agent.session.append("job/registered", { jobId: "gone" as never, owner: agent.id, kind: "oh-story-media", label: "tts.py", startedAt: 0 });
    const read = vi.spyOn(agent.session, "readEvents").mockRejectedValueOnce(new Error("unreadable"));
    await prompt(agent, "one");
    read.mockRestore();
    expect((await delivered(agent)).map(({ kind }) => kind)).toEqual(["user"]);
    await prompt(agent, "two");
    expect((await delivered(agent)).map(({ kind }) => kind)).toEqual(["user", "oh-story-lost-work", "user"]);
    await host.remove();
  }, 20_000);
});
