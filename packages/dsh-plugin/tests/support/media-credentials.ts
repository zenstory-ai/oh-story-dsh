import type { Context } from "@deepseek-ai/cordis";

/** Mirror DSH's file > environment lookup, with a preview the API must discard. */
export function mediaCredentials(env: NodeJS.ProcessEnv = {}, project: NodeJS.ProcessEnv = {}) {
  const stored = new Map<string, string>();
  const launchEnvironment = {
    get(name: string) {
      if (env[name] !== undefined) return { value: env[name], source: "process" };
      return project[name] === undefined ? undefined : { value: project[name], source: "project-env" };
    }
  };
  const service = {
    async describe(name: string) {
      if (stored.has(name)) return { configured: true, writable: true, source: "file", masked: "private-preview" };
      const entry = launchEnvironment.get(name);
      return { configured: Boolean(entry), writable: true, source: entry?.source === "project-env" ? "project-env" : "env" };
    },
    async resolve(name: string) {
      if (stored.has(name)) return { value: stored.get(name), source: "file" };
      return launchEnvironment.get(name);
    },
    async set(name: string, value: string) { stored.set(name, value); },
    async unset(name: string) { stored.delete(name); }
  };
  const ctx = { get: (key: string) => key === "credentials" ? service : key === "launchEnvironment" ? launchEnvironment : undefined } as unknown as Context;
  return { service, ctx, stored };
}
