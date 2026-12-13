import type { Session, SessionEvent } from "@deepseek-ai/dsh-session";
import { foldSubagentDescriptor } from "@deepseek-ai/dsh-subagent";
import { isChildSessionHeader } from "./dsh-compat.js";
import { OH_STORY_ROLE_NAMES, type OhStoryRoleName } from "./role-provider.js";

const ROLE_LABEL_PREFIX = "oh-story:";

/**
 * A child labelled `oh-story:` whose Role the plugin cannot establish: an unknown Role name, or a
 * descriptor DSH's own fold rejects (another format version, or a malformed payload). Such a child
 * gets no persona, and the extractor fence denies its file mutations — the plugin fails closed
 * rather than treating it as an ordinary child.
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
 * The Role a child's log declares. DSH's `foldSubagentDescriptor` (exported by
 * `@deepseek-ai/dsh-subagent` on 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.1) reads the first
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

// Keyed by the live Session object: a one-shot child keeps one Session for its
// whole life, and a WeakMap releases the entry with the child.
const roleSessions = new WeakMap<Session, OhStoryRoleIdentity>();
// Sessions whose own log was folded without finding a Role, so the fold runs once per Session.
const foldedSessions = new WeakSet<Session>();

/**
 * Record the Role of a child whose Session DSH has just stamped with its
 * `subagent/descriptor`. The in-process spawn driver appends that event inside
 * the child's first step, before its first model request, so the identity is
 * known before the child can call any tool.
 */
export function observeOhStoryRoleDescriptor(session: Session, event: SessionEvent): void {
  if (event.type !== "subagent/descriptor" || roleSessions.has(session)) return;
  const role = ohStoryRoleFromEvents([event]);
  if (role !== undefined) roleSessions.set(session, role);
}

/** Record a Role for a child Session the Role tool started itself. */
export function markOhStoryRoleSession(session: Session, role: OhStoryRoleName): void {
  if (!roleSessions.has(session)) roleSessions.set(session, role);
}

/**
 * The Oh Story Role running in this Session, if it is an oh_story_role child. A child Session the
 * plugin has not recorded yet — a resumed child, or one whose descriptor arrived before the plugin
 * listened — is folded from its own log on first use, so the answer never depends on when DSH
 * appends the descriptor relative to the plugin's listeners.
 */
export function ohStoryRoleOfSession(session: Session | undefined): OhStoryRoleIdentity | undefined {
  if (session === undefined) return undefined;
  const recorded = roleSessions.get(session);
  if (recorded !== undefined || foldedSessions.has(session)) return recorded;
  if (session.header === undefined || !isChildSessionHeader(session.header) || typeof session.ownEvents !== "function") return undefined;
  const events = session.ownEvents();
  const role = ohStoryRoleFromEvents(events);
  if (role !== undefined) roleSessions.set(session, role);
  // A child without a descriptor yet may still receive one; only a settled answer is remembered.
  else if (events.some((event) => event.type === "subagent/descriptor")) foldedSessions.add(session);
  return role;
}
