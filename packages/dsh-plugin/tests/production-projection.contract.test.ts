import { randomUUID } from "node:crypto";
import type { SessionId } from "@deepseek-ai/dsh-session";
import { afterEach, expect, it, vi } from "vitest";
import { OH_STORY_PRODUCTION_TOOL_NAME, type ProductionIntentEntry } from "../src/production-intent.js";
import { registerOhStoryProductionTool } from "../src/production-tool.js";
import { DshHost, prompt } from "./support/dsh-host.js";

let host: DshHost | undefined;
afterEach(async () => { await host?.remove(); host = undefined; });

it("knows in a fork which jobs the original Session registered", async () => {
  host = await DshHost.start({
    setup: registerOhStoryProductionTool,
    model: ({ messages }) => {
      const last = messages.at(-1)!;
      const jobId = /JOB-\d/u.exec(JSON.stringify(last.content))?.[0];
      return last.role !== "user" || jobId === undefined ? "ok"
        : [{ tool: OH_STORY_PRODUCTION_TOOL_NAME, args: { action: "track_job", episode: "剧集/EP001", jobId, targetId: "SHOT-EP001-001", jobKind: "image" } }];
    }
  });
  const { sessionProjections, agents } = host.context;
  const jobs = (session: Parameters<typeof sessionProjections.stateOf>[0]) => (sessionProjections.stateOf(session, "ohStoryProduction") as { intents: readonly ProductionIntentEntry[] } | undefined)
    ?.intents.map(({ intent, inherited }) => [intent.action === "track_job" && intent.jobId, inherited]);
  const { agent } = await host.open();
  await vi.waitFor(() => { expect(jobs(agent.session)).toEqual([]); });
  await prompt(agent, "track JOB-1");
  const at = (await agent.session.readEvents()).at(-1)!.seq;
  const data = await agent.session.readonlyView().fork(`session-${randomUUID()}` as SessionId, { at, meta: {} });
  const fork = (await agents.createFromData(data, { agentOptions: { provider: "scripted", model: "scripted" } })).agent;
  await prompt(fork, "track JOB-2");
  await prompt(agent, "track JOB-3");
  expect(jobs(fork.session)).toEqual([["JOB-1", true], ["JOB-2", undefined]]);
  expect(jobs(agent.session)).toEqual([["JOB-1", undefined], ["JOB-3", undefined]]);
}, 20_000);
