import type { Context } from "@deepseek-ai/cordis";
import type { SessionHeader } from "@deepseek-ai/dsh-session";
import type { ToolExecution } from "@deepseek-ai/dsh-tools";
import { describe, expect, it, vi } from "vitest";
import { createOhStoryProductionTool } from "../src/production-tool.js";
import { createOhStoryReferenceTool } from "../src/reference-tool.js";
import { createOhStoryRoleTool } from "../src/role-tool.js";
import { baseToolName, boundToEnvironment, isChildSessionHeader, onWebServerRequest, registerAnonymousWebRoute } from "../src/dsh-compat.js";

// DSH 0.2.3-alpha.4 (`environment`) and 0.3.0+ (`host`) refuse a tool without a host mode
// once a Session selects a remote execution host; none of the plugin's tools depends on it.
describe("plugin tool host mode", () => {
  it("marks every plugin tool independent of the selected execution host under both field names", async () => {
    const tools = [await createOhStoryRoleTool(), await createOhStoryReferenceTool(), createOhStoryProductionTool()];
    for (const tool of tools) {
      const marked = tool as { readonly environment?: string; readonly host?: string };
      expect(marked.environment, tool.name).toBe("independent");
      expect(marked.host, tool.name).toBe("independent");
    }
  });

  it("treats a call bound to a remote host as remote under either field name", () => {
    const local = { name: "write" } as unknown as ToolExecution;
    expect(boundToEnvironment(local)).toBe(false);
    expect(boundToEnvironment({ ...local, environment: { id: "remote" } } as unknown as ToolExecution)).toBe(true);
    expect(boundToEnvironment({ ...local, host: { id: "remote" } } as unknown as ToolExecution)).toBe(true);
  });

  it("names a host-prefixed copy by the definition it was derived from", () => {
    const call = (name: string, definition?: unknown) => ({ name, ...(definition === undefined ? {} : { definition }) }) as unknown as ToolExecution;
    expect(baseToolName(call("write"))).toBe("write");
    expect(baseToolName(call("write", { name: "write" }))).toBe("write");
    expect(baseToolName(call("build::write", { name: "build::write", origin: { name: "write" } }))).toBe("write");
    expect(baseToolName(call("a_b_edit", { name: "a_b_edit", origin: { name: "b_edit", origin: { name: "edit" } } }))).toBe("edit");
  });
});

describe("cross-line Session and webServer shims", () => {
  // 0.2.2-rc.5 types `origin` as "subagent" only; "side" (0.2.3-alpha.4) and "rewind" (0.3.0) still compare.
  it.each([
    [{}, false],
    [{ origin: "rewind", parentSession: "sess-0" }, false],
    [{ origin: "subagent" }, true],
    [{ origin: "side" }, true],
    [{ parentSession: "sess-0" }, true]
  ])("classifies header %o as a child Session: %s", (header, child) => {
    expect(isChildSessionHeader(header as unknown as SessionHeader)).toBe(child);
  });

  it("registers anonymous routes and webserver/request listeners on the Host as given", () => {
    const register = vi.fn(() => () => {});
    const on = vi.fn(() => () => {});
    const context = { webServer: { register }, on } as unknown as Context;
    const route = { kind: "prefix", path: "/oh-story/game-preview", auth: "anonymous", handler: () => {} } as const;
    registerAnonymousWebRoute(context, route);
    expect(register).toHaveBeenCalledWith(route);
    const listener = vi.fn(async () => {});
    onWebServerRequest(context, listener);
    expect(on).toHaveBeenCalledWith("webserver/request", listener);
  });
});
