import type { Context } from "@deepseek-ai/cordis";

/** Mirror DSH's file > environment lookup, with a preview the API must discard. */
export function mediaCredentials(env: NodeJS.ProcessEnv = {}) {
  const stored = new Map<string, string>();
  const service = {
    async describe(name: string) {
      if (stored.has(name)) return { configured: true, writable: true, source: "file", masked: "private-preview" };
      return { configured: Boolean(env[name]), writable: true, source: "env" };
    },
    async resolve(name: string) {
      const value = stored.get(name) ?? env[name];
      return value === undefined ? undefined : { value };
    },
    async set(name: string, value: string) { stored.set(name, value); },
    async unset(name: string) { stored.delete(name); }
  };
  const ctx = { get: (key: string) => key === "credentials" ? service : undefined } as unknown as Context;
  return { service, ctx, stored };
}
