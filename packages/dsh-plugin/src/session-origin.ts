import type { SessionHeader } from "@deepseek-ai/dsh-session";

/**
 * Whether a Session must never get the creative editor or top-level treatment. Only the origin
 * decides, as in DSH: `parentSession` names the Session another one came from, and an ordinary
 * Session such as a rewind records it too.
 */
export function isChildSessionHeader(header: SessionHeader): boolean {
  return header.origin === "subagent" || header.origin === "side";
}
