import type { Session, SessionEvent } from "@deepseek-ai/dsh-session";
import { foldSubagentDescriptor } from "@deepseek-ai/dsh-subagent";
import { OH_STORY_ROLE_NAMES, type OhStoryRoleName } from "./role-provider.js";
import { isChildSessionHeader } from "./session-origin.js";

const ROLE_LABEL_PREFIX = "oh-story:";

/**
 * A child labelled `oh-story:` whose Role the plugin cannot establish: an unknown Role name, or a
 * descriptor DSH's own fold rejects (another format version, or a malformed payload). Such a child
 * may not run: `role-tool.ts` refuses its creation, and the extractor fence denies its file mutations
 * — the plugin fails closed rather than treating it as an ordinary child.
 */
export const UNRECOGNIZED_OH_STORY_ROLE = "unrecognized";

export type OhStoryRoleIdentity = OhStoryRoleName | typeof UNRECOGNIZED_OH_STORY_ROLE;

/** The durable creation label oh_story_role gives every child it starts. */
export function ohStoryRoleLabel(role: OhStoryRoleName): string {
  return `${ROLE_LABEL_PREFIX}${role}`;
}

function identityFromLabel(label: unknown): OhStoryRoleIdentity | undefined {
  if (typeof label !== "string" || !label.startsWith(ROLE_LABEL_PREFIX)) return undefined;
  const name = label.slice(ROLE_LABEL_PREFIX.length);
  return OH_STORY_ROLE_NAMES.find((role) => role === name) ?? UNRECOGNIZED_OH_STORY_ROLE;
}

/**
 * The Role a child's log declares. DSH's `foldSubagentDescriptor` reads the first
 * `subagent/descriptor` as authoritative and validates it. When the fold yields nothing usable
 * but the raw first descriptor still carries an `oh-story:` label, the child is ours in an
 * unexpected shape and is reported as {@link UNRECOGNIZED_OH_STORY_ROLE}.
 */
export function ohStoryRoleFromEvents(events: readonly SessionEvent[]): OhStoryRoleIdentity | undefined {
  const first = events.find((event) => event.type === "subagent/descriptor");
  if (first === undefined) return undefined;
  let folded: OhStoryRoleIdentity | undefined;
  try {
    folded = identityFromLabel(foldSubagentDescriptor(events)?.label);
  } catch {
    folded = undefined;
  }
  if (folded !== undefined) return folded;
  const raw = (first.data as { readonly label?: unknown } | undefined)?.label;
  return identityFromLabel(raw) === undefined ? undefined : UNRECOGNIZED_OH_STORY_ROLE;
}

// Keyed by the live Session object: a child keeps one Session while it runs, and a WeakMap releases
// the entry with it. A child that is not a Role is recorded too, so its log is read once.
const roleSessions = new WeakMap<Session, OhStoryRoleIdentity | undefined>();

/**
 * Read the Oh Story Role of a Session from its own log, once. DSH appends `subagent/descriptor`
 * while it sets the child up, before `agent/created`, so the answer is settled for every live child.
 */
export async function resolveOhStoryRole(session: Session): Promise<OhStoryRoleIdentity | undefined> {
  if (!isChildSessionHeader(session.header)) return undefined;
  if (!roleSessions.has(session)) {
    roleSessions.set(session, ohStoryRoleFromEvents(await session.readEvents(session.inheritedEventCount)));
  }
  return roleSessions.get(session);
}

/** The Role {@link resolveOhStoryRole} found, for callers that cannot await. */
export function resolvedOhStoryRole(session: Session): OhStoryRoleIdentity | undefined {
  return roleSessions.get(session);
}
