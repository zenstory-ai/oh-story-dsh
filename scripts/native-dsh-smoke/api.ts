/** Host-side calls the scenarios share: Session prompts and turns, and raw HTTP for header checks. */
import { request as httpRequest } from "node:http";

import { modelCatalog, rpc, sessionEvents, type HistoryEvent } from "../native-dsh-helpers.js";

/** A real model can take minutes per turn; the fixture answers at once. */
export function turnTimeout(useRealDeepSeek: boolean): number {
  return useRealDeepSeek ? 600_000 : 30_000;
}

export async function waitForCompletedTurn(origin: string, sessionId: string, afterSeq = -1, timeout = 30_000): Promise<readonly HistoryEvent[]> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const events = (await sessionEvents(origin, sessionId)).filter((event) => event.seq > afterSeq);
    const end = [...events].reverse().find((event) => event.type === "turn/end");
    if (end !== undefined) {
      const reason = (end.data as { readonly reason?: { readonly kind?: string } }).reason?.kind;
      if (reason !== "completed") {
        throw new Error(`DSH Agent turn ended with ${String(reason)}: ${JSON.stringify({ end: end.data, tail: events.slice(-12).map((event) => ({ seq: event.seq, type: event.type, data: event.data })) })}`);
      }
      if (!events.some((event) => event.type === "assistant/message")) throw new Error("DSH Agent turn has no assistant result.");
      return events;
    }
    await new Promise((accept) => setTimeout(accept, 100));
  }
  throw new Error(`DSH Agent turn did not complete within ${String(timeout / 1_000)} seconds.`);
}

/** Wait until the events after `afterSeq` satisfy `ready`, for work that reports in a turn nobody prompted. */
export async function waitForEvents(origin: string, sessionId: string, afterSeq: number, ready: (events: readonly HistoryEvent[]) => boolean, what: string, timeout: number): Promise<readonly HistoryEvent[]> {
  const deadline = Date.now() + timeout;
  while (true) {
    const events = (await sessionEvents(origin, sessionId)).filter((event) => event.seq > afterSeq);
    if (ready(events)) return events;
    if (Date.now() >= deadline) throw new Error(`${what} did not happen within ${String(timeout / 1_000)} seconds: ${JSON.stringify(events.slice(-12).map((event) => ({ seq: event.seq, type: event.type, data: event.data })))}`);
    await new Promise((accept) => setTimeout(accept, 100));
  }
}

/** The text of the messages DSH itself delivered to the Agent from one kind of source, oldest first. */
export function noticesFrom(events: readonly HistoryEvent[], kind: string): readonly string[] {
  return events.filter((event) => event.type === "user/message")
    .map((event) => event.data as { readonly source?: { readonly kind?: string }; readonly content?: readonly { readonly text?: string }[] })
    .filter((message) => message.source?.kind === kind)
    .map((message) => (message.content ?? []).map((block) => block.text ?? "").join("\n"));
}

/** The newest event sequence number of a Session, so a later wait reads only the next turn. */
export async function latestSeq(origin: string, sessionId: string): Promise<number> {
  return (await sessionEvents(origin, sessionId)).at(-1)?.seq ?? -1;
}

/** Add a folder to DSH as a workspace, as 添加工作区 does. */
export async function createWorkspace(origin: string, path: string): Promise<{ readonly workspaceId: string; readonly title: string }> {
  return (await rpc<{ readonly workspace: { readonly workspaceId: string; readonly title: string } }>(origin, "workspace/create", { request: { path } })).workspace;
}

/** Queue one prompt on a Session, as the Composer would. */
export async function promptSession(origin: string, sessionId: string, text: string): Promise<void> {
  await rpc(origin, "session/prompt", {
    request: { requestId: crypto.randomUUID(), sessionId, mode: "queue", content: [{ type: "text", text }] }
  });
}

export async function prepareSession(origin: string, dshVersion: string, sessionId: string, prompt: string, title: string, timeout: number): Promise<void> {
  const models = await modelCatalog(origin);
  const deepseek = models.groups.find((group) => group.id === "deepseek-official");
  // DSH 0.1.7 renamed deepseek-v4-flash to deepseek-flash. Fail on a missing id instead of falling
  // back to whatever the catalog lists first, so a catalog change cannot swap the tested model.
  const model = deepseek?.models.find((candidate) => candidate.id === "deepseek-flash")?.id;
  if (deepseek === undefined || model === undefined) {
    throw new Error(`DSH did not expose deepseek-official/deepseek-flash: ${JSON.stringify(models.groups.map((group) => ({ id: group.id, models: group.models.map((candidate) => candidate.id) })))}`);
  }
  await rpc(origin, "session/selectModel", { request: { sessionId, provider: deepseek.id, model } });
  await promptSession(origin, sessionId, prompt);
  await waitForCompletedTurn(origin, sessionId, -1, timeout);
  await rpc(origin, "session/rename", { request: { sessionId, title } });
}

/** GET over node:http (which, unlike fetch, sends a chosen Host) and return status and headers. */
export async function rawGet(target: string, headers: Readonly<Record<string, string>>): Promise<{ readonly status: number; readonly headers: Readonly<Record<string, string | string[] | undefined>> }> {
  const url = new URL(target);
  return new Promise((accept, reject) => {
    const call = httpRequest({
      host: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: { host: url.host, ...headers }
    }, (response) => {
      response.resume();
      response.once("end", () => { accept({ status: response.statusCode ?? 0, headers: response.headers }); });
    });
    call.once("error", reject);
    call.end();
  });
}

/** Send one request with headers verbatim; fetch silently drops a forged Host. */
export async function rawStatus(target: string, headers: Readonly<Record<string, string>>): Promise<number> {
  return (await rawGet(target, headers)).status;
}
