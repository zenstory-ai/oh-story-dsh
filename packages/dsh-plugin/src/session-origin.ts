import type { SessionHeader } from "@deepseek-ai/dsh-session";

/**
 * Whether a Session must never get the creative editor or top-level treatment: subagent and side
 * children, and any child that records a parent — except a rewind child, which names its archived
 * source as `parentSession` but is an ordinary Session.
 */
export function isChildSessionHeader(header: SessionHeader): boolean {
  return header.origin === "subagent" || header.origin === "side" || (header.parentSession !== undefined && header.origin !== "rewind");
}
