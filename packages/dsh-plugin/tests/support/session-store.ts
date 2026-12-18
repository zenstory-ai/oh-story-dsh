import { randomUUID } from "node:crypto";
import { Context } from "@deepseek-ai/cordis";
import {
  checkSessionLog,
  SessionId,
  type Session,
  type SessionEvent,
  type SessionHeader,
  type SessionHeaderMeta
} from "@deepseek-ai/dsh-session";
import {
  ArraySessionData,
  SessionDataService,
  type ReadonlySessionData,
  type SessionData,
  type SessionDataCreateOptions,
  type SessionDataReadOptions,
  type SessionDataWriteOptions
} from "@deepseek-ai/dsh-session-data";
import SessionStore from "@deepseek-ai/dsh-session-store";

class MemorySessionDataService extends SessionDataService {
  protected createData(header: SessionHeader, options: SessionDataCreateOptions): Promise<SessionData> {
    const log = checkSessionLog(header.id, header, options.seed, options.inheritedEventCount, "snapshot");
    return Promise.resolve(new ArraySessionData(log, this));
  }

  open(id: SessionId, options: SessionDataWriteOptions): Promise<SessionData>;
  open(id: SessionId, options: SessionDataReadOptions): Promise<ReadonlySessionData>;
  open(id: SessionId): Promise<SessionData | ReadonlySessionData> {
    return Promise.reject(new Error(`MemorySessionDataService does not open stored Session ${id}`));
  }
}

export async function createTestSessionStore(): Promise<Context> {
  const context = new Context();
  await context.plugin(MemorySessionDataService);
  await context.plugin(SessionStore);
  return context;
}

export async function createTestSession(
  context: Context,
  id: SessionId = SessionId(`test-${randomUUID()}`),
  options: { readonly meta?: SessionHeaderMeta; readonly seed?: readonly SessionEvent[] } = {}
): Promise<Session> {
  const data = await context.sessionData.create(id, options.meta, options.seed === undefined ? undefined : { seed: options.seed });
  const mode = options.seed !== undefined && options.seed.length > 0 ? "restore" : "create";
  const session = context.sessions.prepare(data, { mode });
  context.sessions.enter(session);
  context.sessions.announce(session);
  return session;
}
