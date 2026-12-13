/** The packaged `oh_story_role` and `oh_story_production` tools run end to end against the fixture model. */

import { rpc, sessionEvents } from "../../native-dsh-helpers.js";
import { waitForCompletedTurn } from "../api.js";
import {
  productionIntentReply,
  productionIntentSmokePrompt,
  roleChildPrompt,
  roleChildReply,
  roleParentReply,
  roleSmokePrompt
} from "../fixtures.js";
import { apiScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const agentToolsScenario = apiScenario<SmokeWorld>("agent-tools", async (world) => {
  const { origin } = world;
  const s = await world.sessions();
  const previousEvents = await sessionEvents(origin, s.storySession);
  const afterSeq = previousEvents.at(-1)?.seq ?? -1;
  await rpc(origin, "session/prompt", {
    request: {
      requestId: crypto.randomUUID(),
      sessionId: s.storySession,
      mode: "queue",
      content: [{ type: "text", text: roleSmokePrompt }]
    }
  });
  const roleEvents = await waitForCompletedTurn(origin, s.storySession, afterSeq, world.turnTimeout);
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
  const roleTrace = world.mock?.requests.filter((kind) => kind.startsWith("role-")) ?? [];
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
  const intentCalls = intentEvents.filter((event) => event.type === "tool/call")
    .map((event) => event.data as { readonly callId?: string; readonly name?: string; readonly arguments?: unknown })
    .filter((call) => call.name === "oh_story_production");
  const serializedIntentEvents = JSON.stringify(intentEvents);
  if (intentCalls.length !== 1 || !serializedIntentEvents.includes(productionIntentReply)
    || !serializedIntentEvents.includes("生产目标聚焦意图")
    || !serializedIntentEvents.includes("SHOT-EP001-008")) {
    throw new Error(`Packaged oh_story_production contract failed: ${JSON.stringify({ intentCalls, eventTypes: intentEvents.map((event) => event.type), serializedIntentEvents })}`);
  }
}, { appliesTo: (world) => world.useRealDeepSeek ? "scripts the model, so it runs against the local DeepSeek only" : true });
