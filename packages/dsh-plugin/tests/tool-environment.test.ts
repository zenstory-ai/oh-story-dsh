import type { ToolExecution } from "@deepseek-ai/dsh-tools";
import { describe, expect, it } from "vitest";
import { createOhStoryProductionTool } from "../src/production-tool.js";
import { createOhStoryReferenceTool } from "../src/reference-tool.js";
import { createOhStoryRoleTool } from "../src/role-tool.js";
import { baseToolName, boundToEnvironment } from "../src/tool-environment.js";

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
