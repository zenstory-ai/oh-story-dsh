/** Agent Mode (`ptc`): a chapter shows in the workbench while its program is still streaming, and the outline gate still holds. */
import { rm } from "node:fs/promises";
import { join } from "node:path";

import { dshFetch, rpc } from "../../native-dsh-helpers.js";
import { latestSeq, prepareSession, promptSession, waitForCompletedTurn } from "../api.js";
import {
  approveUntilDone,
  openSourceAfterWrite,
  selectSession,
  waitForValue,
  documentEditor
} from "../browser.js";
import { agentMutationContent, agentMutationPath, agentMutationPrompt, storyPrompt } from "../fixtures.js";
import { browserScenario } from "../harness.js";
import { fixtureModel, type SmokeWorld } from "../world.js";
import { assertOutlineGate } from "./long-write-gate.js";

export const agentModeWritingScenario = browserScenario<SmokeWorld>("agent-mode-writing", async (world, scope) => {
  const { origin } = world;
  const { storyWorkspace } = await world.sessions();
  const mock = fixtureModel(world);
  const title = "Agent Mode 丙";
  const { sessionId } = await rpc<{ readonly sessionId: string }>(origin, "session/create", { request: { workspaceId: storyWorkspace.workspaceId, agentPreset: "ptc" } });
  await prepareSession(origin, world.dshVersion, sessionId, storyPrompt, title, world.turnTimeout);
  // The `story` scenario wrote the same chapter; without it, every character shown comes from this program.
  await rm(join(world.storyRoot, agentMutationPath), { force: true });
  const page = await scope.open();
  await selectSession(page, storyWorkspace.title, title);
  await page.getByRole("navigation", { name: "小说项目文件" }).waitFor({ state: "visible", timeout: 20_000 });

  const before = await latestSeq(origin, sessionId);
  mock.hold("write");
  const turn = promptSession(origin, sessionId, agentMutationPrompt)
    .then(() => waitForCompletedTurn(origin, sessionId, before, world.turnTimeout));
  turn.catch(() => undefined);
  await mock.waitForHeld("write");
  const editor = documentEditor(page, agentMutationPath);
  await waitForValue(() => editor.inputValue({ timeout: 1_000 }).catch(() => ""),
    (value) => value.length > 0 && value.length < agentMutationContent.length && agentMutationContent.startsWith(value),
    "Editor did not show the chapter while its Agent Mode program was still streaming", 20_000);
  // DSH stops the running Turn on a second Escape. The Escape that closes a workbench dialog is not
  // the first of the two: were the Turn stopped here, the chapter below would never be written.
  const settings = page.getByRole("dialog", { name: "工作台设置", exact: true });
  await page.getByRole("button", { name: "工作台设置", exact: true }).click();
  await settings.waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });
  mock.release("write");
  await approveUntilDone(page, turn);
  await openSourceAfterWrite(page, agentMutationPath);
  await waitForValue(() => editor.inputValue(), (value) => value === agentMutationContent, "Editor did not settle on the chapter the program wrote");
  await waitForValue(() => editor.isEditable(), Boolean, "The finished chapter stayed read-only");
  const file = await (await dshFetch(`${origin}/api/oh-story/file?sessionId=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(agentMutationPath)}`)).json() as { readonly content?: string };
  if (file.content !== agentMutationContent) throw new Error(`The program's chapter did not reach disk: ${JSON.stringify(file)}`);

  await assertOutlineGate(world, page, sessionId);
}, { appliesTo: (world) => world.useRealDeepSeek ? "scripts the model, so it runs against the local DeepSeek only" : true });
