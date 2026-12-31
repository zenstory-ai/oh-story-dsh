/** The packaged `oh_story_role` and `oh_story_production` tools run end to end against the fixture model, in both Session modes. */

import { rpc, sessionEvents, type HistoryEvent } from "../../native-dsh-helpers.js";
import { noticesFrom, prepareSession, promptSession, waitForCompletedTurn } from "../api.js";
import {
  dramaPrompt,
  productionIntentReply,
  productionIntentSmokePrompt,
  researchChildReply,
  researchParentReply,
  researchSmokePrompt,
  roleChildPrompt,
  roleChildReply,
  roleParentReply,
  roleSmokePrompt,
  roleWaitingReply,
  storyPrompt
} from "../fixtures.js";
import { apiScenario } from "../harness.js";
import { fixtureModel, type SmokeWorld } from "../world.js";

interface ToolSessions { readonly storySession: string; readonly dramaSession: string }

/**
 * Have the main Agent start one Role. Its answer is held until the Agent's own turn has ended, so the
 * result can only arrive in the turn DSH opens for it.
 */
async function runRole(world: SmokeWorld, sessionId: string, afterSeq: number, prompt: string): Promise<{ readonly events: readonly HistoryEvent[]; readonly requests: readonly string[] }> {
  const mock = fixtureModel(world);
  const requestsBefore = mock.requests.length;
  mock.hold("role");
  await promptSession(world.origin, sessionId, prompt);
  const started = await waitForCompletedTurn(world.origin, sessionId, afterSeq, world.turnTimeout);
  await mock.waitForHeld("role");
  if (noticesFrom(started, "subagent-settled").length > 0) throw new Error("The Role reported before it had finished.");
  mock.release("role");
  const reported = await waitForCompletedTurn(world.origin, sessionId, started.at(-1)!.seq, world.turnTimeout);
  return { events: [...started, ...reported], requests: mock.requests.slice(requestsBefore) };
}

async function runAgentTools(world: SmokeWorld, s: ToolSessions): Promise<void> {
  const { origin } = world;
  const previousEvents = await sessionEvents(origin, s.storySession);
  const afterSeq = previousEvents.at(-1)?.seq ?? -1;
  const { events: roleEvents, requests: roleRequests } = await runRole(world, s.storySession, afterSeq, roleSmokePrompt);
  // Agent Mode dispatches the call from inside `run_code`, whose own call ID the result then names.
  const roleCalls = roleEvents.filter((event) => event.type === "tool/call" || event.type === "tool/ptc-dispatch-start")
    .map((event) => event.data as { readonly callId?: string; readonly name?: string; readonly arguments?: unknown })
    .filter((call) => call.name === "oh_story_role");
  // Session format V4 (DSH 0.1.7) lifts a result into a `tool`-role message that names its
  // call directly; `isError` is present only when the call failed.
  const roleResult = roleEvents.filter((event) => event.type === "tool/result")
    .map((event) => (event.data as { readonly message?: { readonly toolCallId?: string; readonly isError?: boolean } }).message)
    .find((message) => message?.toolCallId !== undefined && message.toolCallId === (roleCalls[0]?.callId ?? "call_oh_story_role_smoke"));
  let roleArguments: unknown;
  try {
    const value = roleCalls[0]?.arguments;
    roleArguments = typeof value === "string" ? JSON.parse(value) as unknown : value;
  } catch { roleArguments = undefined; }
  // The Role works while the main Agent answers, so only the order within each of the two is fixed.
  const roleTrace = ["role-parent-", "role-child-"].map((prefix) => roleRequests.filter((kind) => kind.startsWith(prefix)));
  const roleNotices = noticesFrom(roleEvents, "subagent-settled");
  const serializedRoleEvents = JSON.stringify(roleEvents);
  if (roleCalls.length !== 1
    || (roleArguments as { readonly role?: unknown } | undefined)?.role !== "narrative-writer"
    || (roleArguments as { readonly prompt?: unknown } | undefined)?.prompt !== roleChildPrompt
    || roleResult === undefined
    || roleResult.isError === true
    || roleNotices.length !== 1
    || !roleNotices[0]!.includes(roleChildReply)
    || !serializedRoleEvents.includes(roleWaitingReply)
    || !serializedRoleEvents.includes(roleParentReply)
    || JSON.stringify(roleTrace) !== JSON.stringify([
      ["role-parent-start", "role-parent-started", "role-parent-resume"],
      ["role-child-reference-start", "role-child-read-start", "role-child-read-resume"]
    ])) {
    throw new Error(`Packaged oh_story_role contract failed: ${JSON.stringify({ roleCalls, roleArguments, roleResult, roleTrace, roleNotices, eventTypes: roleEvents.map((event) => event.type), hasWaitingReply: serializedRoleEvents.includes(roleWaitingReply), hasParentReply: serializedRoleEvents.includes(roleParentReply) })}`);
  }

  // The researcher's web tools reach a child another way than its file tools; the fixture checks what it is offered.
  const { events: researchEvents, requests: researchRequests } = await runRole(world, s.storySession, roleEvents.at(-1)!.seq, researchSmokePrompt);
  const researchTrace = ["research-parent-", "research-child", "role-"].map((prefix) => researchRequests.filter((kind) => kind.startsWith(prefix)));
  if (!JSON.stringify(researchEvents).includes(researchParentReply)
    || !noticesFrom(researchEvents, "subagent-settled").join("\n").includes(researchChildReply)
    || JSON.stringify(researchTrace) !== JSON.stringify([["research-parent-start", "research-parent-started", "research-parent-resume"], ["research-child"], []])) {
    throw new Error(`Packaged story-researcher contract failed: ${JSON.stringify({ researchTrace, eventTypes: researchEvents.map((event) => event.type) })}`);
  }

  const dramaEventsBeforeIntent = await sessionEvents(origin, s.dramaSession);
  const intentAfterSeq = dramaEventsBeforeIntent.at(-1)?.seq ?? -1;
  await rpc(origin, "session/prompt", {
    request: {
      requestId: crypto.randomUUID(),
      sessionId: s.dramaSession,
      mode: "queue",
      content: [{ type: "text", text: productionIntentSmokePrompt }]
    }
  });
  const intentEvents = await waitForCompletedTurn(origin, s.dramaSession, intentAfterSeq, world.turnTimeout);
  const intentCalls = intentEvents.filter((event) => event.type === "tool/call" || event.type === "tool/ptc-dispatch-start")
    .map((event) => event.data as { readonly callId?: string; readonly name?: string; readonly arguments?: unknown })
    .filter((call) => call.name === "oh_story_production");
  const serializedIntentEvents = JSON.stringify(intentEvents);
  if (intentCalls.length !== 1 || !serializedIntentEvents.includes(productionIntentReply)
    || !serializedIntentEvents.includes("生产目标聚焦意图")
    || !serializedIntentEvents.includes("SHOT-EP001-008")) {
    throw new Error(`Packaged oh_story_production contract failed: ${JSON.stringify({ intentCalls, eventTypes: intentEvents.map((event) => event.type), serializedIntentEvents })}`);
  }
}

const appliesTo = (world: SmokeWorld): true | string => world.useRealDeepSeek ? "scripts the model, so it runs against the local DeepSeek only" : true;

export const agentToolsScenario = apiScenario<SmokeWorld>("agent-tools", async (world) => {
  await runAgentTools(world, await world.sessions());
}, { appliesTo });

/** DSH's Agent Mode (`ptc`) preset, where the model reaches every tool through `run_code`. */
export const agentModeToolsScenario = apiScenario<SmokeWorld>("agent-mode-tools", async (world) => {
  const { storyWorkspace, dramaWorkspace } = await world.sessions();
  // The first Turn also asks the model for a title, so it runs before the prompts whose requests are counted.
  // The titles share nothing with the other Sessions', which browser scenarios find by title.
  const create = async (workspaceId: string, prompt: string, title: string): Promise<string> => {
    const { sessionId } = await rpc<{ readonly sessionId: string }>(world.origin, "session/create", { request: { workspaceId, agentPreset: "ptc" } });
    await prepareSession(world.origin, world.dshVersion, sessionId, prompt, title, world.turnTimeout);
    return sessionId;
  };
  await runAgentTools(world, {
    storySession: await create(storyWorkspace.workspaceId, storyPrompt, "Agent Mode 甲"),
    dramaSession: await create(dramaWorkspace.workspaceId, dramaPrompt, "Agent Mode 乙")
  });
}, { appliesTo });
