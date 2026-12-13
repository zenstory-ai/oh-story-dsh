/** The long-form outline gate on DSH's `apply_patch`: a patch that adds a chapter without its 细纲 never reaches disk. */
import { access } from "node:fs/promises";
import { join } from "node:path";

import { dshAtLeast } from "../../native-dsh-helpers.js";
import { latestSeq, promptSession, waitForCompletedTurn } from "../api.js";
import { approveUntilDone } from "../browser.js";
import { applyPatchGateDenial, applyPatchGatePath, applyPatchGatePrompt, applyPatchGateReply } from "../fixtures.js";
import { browserScenario } from "../harness.js";
import { fixtureModel, type SmokeWorld } from "../world.js";

export const longWriteGateScenario = browserScenario<SmokeWorld>("long-write-gate", async (world, scope) => {
  const { origin } = world;
  const s = await world.sessions();
  const mock = fixtureModel(world);
  // A page only to answer an approval DSH may ask for before its pre-execute hooks run.
  const page = await scope.open();
  const before = await latestSeq(origin, s.storySession);
  const turn = promptSession(origin, s.storySession, applyPatchGatePrompt)
    .then(() => waitForCompletedTurn(origin, s.storySession, before, world.turnTimeout));
  turn.catch(() => undefined);
  const events = await approveUntilDone(page, turn);
  const results = events.filter((event) => event.type === "tool/result")
    .map((event) => (event.data as { readonly message?: { readonly toolCallId?: string; readonly isError?: boolean } }).message)
    .filter((message) => message?.toolCallId === "call_apply_patch_gate_smoke");
  const serialized = JSON.stringify(events);
  const written = await access(join(world.storyRoot, applyPatchGatePath)).then(() => true, () => false);
  if (results.length !== 1 || results[0]?.isError !== true || !serialized.includes(applyPatchGateDenial)
    || !serialized.includes(applyPatchGateReply) || written || !mock.requests.includes("apply-patch-gate-denied")) {
    throw new Error(`apply_patch wrote 正文 past the outline gate: ${JSON.stringify({ results, written, requests: mock.requests.filter((kind) => kind.startsWith("apply-patch")), eventTypes: events.map((event) => event.type) })}`);
  }
}, {
  appliesTo: (world) => world.useRealDeepSeek
    ? "scripts the model, so it runs against the local DeepSeek only"
    : dshAtLeast(world.dshVersion, "0.2.3-alpha.4") ? true : "the 0.2.2-rc.5 Standard preset does not offer apply_patch"
});
