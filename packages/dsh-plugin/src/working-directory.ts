import type { Context } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import type {} from "@deepseek-ai/dsh-working-directory";

/**
 * The directory the Agent's relative paths resolve from. The Session header keeps the directory the
 * Session started in, and a worktree move does not change it.
 */
export function sessionWorkingDirectory(context: Context, agent: Agent): string | undefined {
  return context.get("workingDirectory")?.get(agent.session) ?? agent.session.header.cwd;
}
