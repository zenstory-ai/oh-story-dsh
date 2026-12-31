/** Work that outlives the turn that started it: three Roles at once, and media runs as DSH background jobs. */
import { createServer } from "node:http";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";

import { OWNED, owned, WIDTH_HANDLE } from "../../../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { dshFetch, rpc, type HistoryEvent } from "../../native-dsh-helpers.js";
import { latestSeq, noticesFrom, prepareSession, promptSession, waitForCompletedTurn, waitForEvents } from "../api.js";
import { approveUntilDone, expandTurnProcesses, selectSession } from "../browser.js";
import {
  backgroundRoles,
  backgroundRolesPrompt,
  mediaJobNoticeReply,
  mediaJobs,
  mediaJobSegments,
  storyPrompt
} from "../fixtures.js";
import { browserScenario } from "../harness.js";
import { fixtureModel, type SmokeWorld } from "../world.js";

const appliesTo = (world: SmokeWorld): true | string => world.useRealDeepSeek ? "scripts the model, so it runs against the local DeepSeek only" : true;

async function createSession(world: SmokeWorld, title: string): Promise<string> {
  const { storyWorkspace } = await world.sessions();
  const { sessionId } = await rpc<{ readonly sessionId: string }>(world.origin, "session/create", { request: { workspaceId: storyWorkspace.workspaceId } });
  await prepareSession(world.origin, world.dshVersion, sessionId, storyPrompt, title, world.turnTimeout);
  return sessionId;
}

const answers = (events: readonly HistoryEvent[]): string => JSON.stringify(events.filter((event) => event.type === "assistant/message"));

/** The plugin's tool cards in the Chat, by the subject and state each one shows. */
async function expectCards(page: Page, cards: readonly string[], timeout: number): Promise<void> {
  await expect(async () => {
    // DSH folds the calls of a finished turn.
    await expandTurnProcesses(page);
    // DSH's shimmer paints a hidden copy of a running row.
    const shown = await page.locator('.oh-story-tool-summary:not([aria-hidden="true"] *)').allTextContents();
    expect(shown.sort()).toEqual([...cards].sort());
  }).toPass({ timeout });
}

export const backgroundRolesScenario = browserScenario<SmokeWorld>("background-roles", async (world, scope) => {
  const { origin } = world;
  const mock = fixtureModel(world);
  const { storyWorkspace } = await world.sessions();
  const title = "后台角色 甲";
  const sessionId = await createSession(world, title);
  const page = await scope.open();
  await selectSession(page, storyWorkspace.title, title);
  // DSH's column width strips would lie across the Chat text here and take its clicks.
  await expect(page.locator(`${WIDTH_HANDLE}${owned(OWNED.widthHandle)}`)).toHaveCount(2);
  await expect(page.locator(WIDTH_HANDLE).filter({ visible: true })).toHaveCount(0);
  const before = await latestSeq(origin, sessionId);
  const earlierRequests = mock.requests.filter((kind) => kind === "background-role-child").length;
  mock.hold("role");
  await promptSession(origin, sessionId, backgroundRolesPrompt);
  const started = await waitForCompletedTurn(origin, sessionId, before, world.turnTimeout);
  // None may finish yet, so three requests mean three Roles running at the same time.
  await mock.waitForRequests("background-role-child", earlierRequests + backgroundRoles.length);
  if (noticesFrom(started, "subagent-settled").length > 0) throw new Error("A Role reported before it had finished.");
  await expectCards(page, backgroundRoles.map(({ role }) => `${role}运行中`), world.turnTimeout);
  // The Session is idle and only the Roles work: a file written now still reaches the open workbench.
  const written = join(world.storyRoot, "设定", "后台写入.md");
  const listed = page.waitForResponse(async (response) => response.url().includes("/api/oh-story/workspace?") && response.ok() && (await response.text().catch(() => "")).includes("设定/后台写入.md"), { timeout: 15_000 });
  await mkdir(join(world.storyRoot, "设定"), { recursive: true });
  try {
    await Promise.all([listed, writeFile(written, "后台任务烟测\n")]);
  } finally {
    await rm(written, { force: true });
  }
  mock.release("role");
  // Roles that finish close together may be reported in one turn or in several.
  const events = await waitForEvents(origin, sessionId, started.at(-1)!.seq,
    (reported) => reported.findLast((event) => event.type === "turn/start" || event.type === "turn/end")?.type === "turn/end" && backgroundRoles.every((role) => answers(reported).includes(role.reply)),
    "An answer from each of the three Roles", world.turnTimeout);
  const notices = noticesFrom(events, "subagent-settled");
  if (notices.length !== backgroundRoles.length || !backgroundRoles.every((role) => notices.filter((notice) => notice.includes(role.reply)).length === 1)) {
    throw new Error(`Each Role must report exactly once: ${JSON.stringify(notices)}`);
  }
  await expectCards(page, backgroundRoles.map(({ role }) => `${role}完成`), world.turnTimeout);
}, { appliesTo });

/** 0.2 seconds of a quiet 8 kHz square wave: something `tts.py` accepts as speech. */
function voiceSample(): Buffer {
  const samples = Buffer.alloc(3_200);
  for (let index = 0; index < 1_600; index += 1) samples.writeInt16LE(index % 16 < 8 ? 4_000 : -4_000, index * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8_000, 24);
  header.writeUInt32LE(16_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

/** An IndexTTS server on this machine that keeps every request waiting until the scenario answers it. */
async function startVoiceProvider(): Promise<{
  readonly endpoint: string;
  /** Requests received so far; each would be a charge at a real provider. */
  readonly received: () => number;
  /** Requests whose client is still connected. */
  readonly open: () => number;
  readonly answer: () => void;
  readonly close: () => Promise<void>;
}> {
  let received = 0;
  const waiting = new Set<() => void>();
  const server = createServer((request, response) => {
    request.resume();
    received += 1;
    const send = (): void => { response.writeHead(200, { "content-type": "audio/wav" }).end(voiceSample()); };
    waiting.add(send);
    response.once("close", () => { waiting.delete(send); });
  });
  await new Promise<void>((accept, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", accept);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Could not start the local voice provider.");
  return {
    endpoint: `http://127.0.0.1:${String(address.port)}/tts`,
    received: () => received,
    open: () => waiting.size,
    answer: () => { for (const send of waiting) send(); },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((accept) => { server.close(() => { accept(); }); });
    }
  };
}

async function setEndpoint(world: SmokeWorld, body: { readonly action: "save"; readonly value: string } | { readonly action: "remove" }): Promise<void> {
  const response = await dshFetch(`${world.origin}/api/oh-story/media-settings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "INDEX_TTS_ENDPOINT", ...body })
  });
  if (!response.ok) throw new Error(`Could not ${body.action} INDEX_TTS_ENDPOINT: ${String(response.status)} ${await response.text()}`);
}

async function until(ready: () => boolean, what: string, timeout: number): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error(`${what} did not happen within ${String(timeout / 1_000)} seconds.`);
    await new Promise((accept) => setTimeout(accept, 50));
  }
}

export const backgroundMediaScenario = browserScenario<SmokeWorld>("background-media", async (world, scope) => {
  const { origin } = world;
  const { storyWorkspace } = await world.sessions();
  const title = "后台配音 乙";
  const sessionId = await createSession(world, title);
  await mkdir(join(world.storyRoot, "voice-smoke"), { recursive: true });
  await writeFile(join(world.storyRoot, "voice-smoke", "segments.json"), JSON.stringify(mediaJobSegments));
  // The page answers the approval DSH asks for before a run that uses the creator's keys.
  const page = await scope.open();
  await selectSession(page, storyWorkspace.title, title);
  const provider = await startVoiceProvider();
  try {
    await setEndpoint(world, { action: "save", value: provider.endpoint });
    for (const [index, media] of mediaJobs.entries()) {
      const before = await latestSeq(origin, sessionId);
      const turn = promptSession(origin, sessionId, media.prompt)
        .then(() => waitForCompletedTurn(origin, sessionId, before, world.turnTimeout));
      turn.catch(() => undefined);
      const started = await approveUntilDone(page, turn);
      const jobId = /started background job ([\w-]+)\./u.exec(JSON.stringify(started))?.[1];
      if (jobId === undefined) throw new Error(`The media run did not start a background job: ${JSON.stringify(started.map((event) => event.type))}`);
      // The turn is over and the provider has not answered: the run lives on without it.
      await until(() => provider.received() === index + 1 && provider.open() === 1, "The media script's request to its provider", world.turnTimeout);
      const ended = ["配音完成", "配音已停止（可能已计费）"];
      await expectCards(page, [...ended.slice(0, index), "配音运行中"], world.turnTimeout);
      if (media.name === "kill") await rpc(origin, "job/kill", { request: { sessionId, jobId } });
      else provider.answer();

      const reported = await waitForCompletedTurn(origin, sessionId, started.at(-1)!.seq, world.turnTimeout);
      await expectCards(page, ended.slice(0, index + 1), world.turnTimeout);
      const notices = noticesFrom(reported, "tool-jobs");
      const status = media.name === "kill" ? "[status: killed" : "[status: completed, exit code: 0]";
      if (notices.length !== 1 || !notices[0]!.includes(jobId) || !notices[0]!.includes(status) || !answers(reported).includes(mediaJobNoticeReply)) {
        throw new Error(`The ${media.name} run was not reported as ${status}: ${JSON.stringify(notices)}`);
      }
      const saved = await stat(join(world.storyRoot, media.outDir, `${mediaJobSegments[0]!.id}.wav`)).then((file) => file.size > 44, () => false);
      if (saved !== (media.name === "finish")) throw new Error(`The ${media.name} run left the wrong files.`);
      await until(() => provider.open() === 0, "The end of the media script", world.turnTimeout);
      if (provider.received() !== index + 1) throw new Error("A media run reached its provider more than once.");
    }
    // The cards read how the runs ended from the Session, not from what this page happened to see.
    await page.reload();
    await selectSession(page, storyWorkspace.title, title);
    await expectCards(page, ["配音完成", "配音已停止（可能已计费）"], world.turnTimeout);
  } finally {
    await provider.close();
    await setEndpoint(world, { action: "remove" });
  }
}, { appliesTo });
