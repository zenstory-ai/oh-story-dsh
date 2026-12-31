import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-working-directory";

/**
 * Where the Session works now. The user can move a Session to another checkout while it runs, and
 * DSH's own tools follow the move, but `header.cwd` keeps the directory it was created in.
 */
export function sessionWorkingDirectory(context: Context, agent: Agent): string | undefined {
  return context.get("workingDirectory")?.get(agent.session) ?? agent.session.header.cwd;
}

/**
 * {@link sessionWorkingDirectory} for a call about to touch files: like DSH's file tools, it first
 * returns the Session to its original project when the current directory is gone.
 */
export async function ensureSessionWorkingDirectory(context: Context, agent: Agent, signal: AbortSignal): Promise<string | undefined> {
  return await context.get("workingDirectory")?.ensure(agent, signal) ?? agent.session.header.cwd;
}

/** The execution host the Session's tool calls run on, or undefined on the local one. */
export function sessionExecutionHost(context: Context, agent: Agent): { readonly id: string; readonly cwd: string } | undefined {
  return context.get("workingDirectory")?.host(agent.session);
}
