import { Context } from "@deepseek-ai/cordis";
import SessionStore, { SessionId, type SessionEvent } from "@deepseek-ai/dsh-session";
import { foldSubagentDescriptor, snapshotSubagentDescriptor } from "@deepseek-ai/dsh-subagent";
import { describe, expect, it } from "vitest";
import { ohStoryRoleLabel, ohStoryRoleOfSession, UNRECOGNIZED_OH_STORY_ROLE } from "../src/role-identity.js";
import { roleToolFilter } from "../src/role-tool.js";

/**
 * The Role identity of a child must survive DSH persisting and resuming it. These tests write the
 * descriptor with DSH's own `snapshotSubagentDescriptor` (as the spawn manager does for a
 * continuable child), replay the log into a new Session the way a store restore does, and read the
 * Role back with no help from the live `session/event` listener.
 */
describe("Role identity resume round trip", () => {
  async function store(): Promise<Context> {
    const context = new Context();
    await context.plugin(SessionStore);
    return context;
  }

  it("reads the Role from a resumed child's own log with DSH's descriptor fold", async () => {
    const context = await store();
    try {
      const parent = context.sessions.create();
      const meta = { parentSession: parent.id, origin: "subagent" as const, cwd: "/book" };
      const original = context.sessions.create(SessionId("child-original"), { meta });
      original.append("subagent/descriptor", snapshotSubagentDescriptor({
        mode: "continuable",
        provider: "spawn",
        label: ohStoryRoleLabel("chapter-extractor"),
        persona: "persona",
        toolFilter: roleToolFilter("chapter-extractor")
      }));
      const persisted: readonly SessionEvent[] = JSON.parse(JSON.stringify(original.ownEvents())) as SessionEvent[];
      expect(foldSubagentDescriptor(persisted)?.label).toBe("oh-story:chapter-extractor");

      const resumed = context.sessions.create(SessionId("child-resumed"), { seed: persisted, meta });
      expect(resumed).not.toBe(original);
      expect(ohStoryRoleOfSession(resumed)).toBe("chapter-extractor");
    } finally {
      await context.fiber.dispose();
    }
  });

  it("fails closed for a resumed child whose oh-story label names no bundled Role", async () => {
    const context = await store();
    try {
      const parent = context.sessions.create();
      const meta = { parentSession: parent.id, origin: "subagent" as const };
      const seed = context.sessions.create(SessionId("child-seed"), { meta });
      seed.append("subagent/descriptor", { version: 3, mode: "one-shot", provider: "spawn", label: "oh-story:retired-role" });
      const resumed = context.sessions.create(SessionId("child-retired"), { seed: seed.ownEvents(), meta });
      expect(ohStoryRoleOfSession(resumed)).toBe(UNRECOGNIZED_OH_STORY_ROLE);
    } finally {
      await context.fiber.dispose();
    }
  });

  it("never folds a top-level Session, whatever its log holds", async () => {
    const context = await store();
    try {
      const main = context.sessions.create();
      main.append("subagent/descriptor", { version: 3, mode: "one-shot", provider: "spawn", label: ohStoryRoleLabel("narrative-writer") });
      const reopened = context.sessions.create(SessionId("main-reopened"), { seed: main.ownEvents() });
      expect(ohStoryRoleOfSession(reopened)).toBeUndefined();
    } finally {
      await context.fiber.dispose();
    }
  });
});
