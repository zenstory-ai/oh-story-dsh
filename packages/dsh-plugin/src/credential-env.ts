/**
 * Which Host environment variables an Agent's shell can see, and which provider credentials the
 * plugin hands to the bundled upstream scripts itself.
 *
 * DSH starts every child — the bash and pwsh tools included — from `scrubbedParentEnv()`: the Host
 * environment minus every name matching `SENSITIVE_ENV_PATTERN` (`/KEY|PASSWORD|SECRET|TOKEN/i`) and
 * minus `DSH_*`; only the spawn's explicit `env` merges back afterwards (`childEnv` in
 * `packages/subprocess/subprocess-local/src/spawn.ts`). The bash tool's explicit map is the terminal
 * overrides, the call's own env, and the trusted `DSH_*` shell facts
 * (`packages/shell/bash-local/src/index.ts`), so an exported `OPENAI_API_KEY` never reaches a script
 * the Agent runs in bash. Identical on 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.1; the rule is
 * imported from `@deepseek-ai/dsh-subprocess` rather than copied, so a DSH change to it moves the
 * preflight with it.
 */
import { DSH_ENV_PREFIX, SENSITIVE_ENV_PATTERN } from "@deepseek-ai/dsh-subprocess";

/** The plugin tool that runs a bundled provider script with the Host's credentials (`media-run-tool.ts`). */
export const OH_STORY_MEDIA_RUN_TOOL_NAME = "oh_story_media_run";

/** True when DSH passes the Host's value of `name` into the Agent's shell; false when it scrubs it. */
export function visibleToAgentShell(name: string): boolean {
  return !SENSITIVE_ENV_PATTERN.test(name) && !name.toUpperCase().startsWith(DSH_ENV_PREFIX);
}

/** Set and non-empty in the Host process environment. */
export function presentOnHost(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return (env[name] ?? "").trim() !== "";
}

/** The named variables that are set on the Host, by name: only these values ever leave the process. */
export function pickHostEnv(names: Iterable<string>, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const name of names) {
    const value = env[name];
    if (value !== undefined && value.trim() !== "") picked[name] = value;
  }
  return picked;
}

/** Replace every forwarded credential value in `text`, so a script that echoes one never puts it in context. */
export function redactCredentials(text: string, credentials: Readonly<Record<string, string>>): string {
  let redacted = text;
  for (const [name, value] of Object.entries(credentials)) {
    if (value.length < 4) continue;
    redacted = redacted.split(value).join(`[${name} redacted]`);
  }
  return redacted;
}
