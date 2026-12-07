import { describe, expect, it } from "vitest";
import { createOhStoryProductionTool } from "../src/production-tool.js";
import { createOhStoryReferenceTool } from "../src/reference-tool.js";
import { createOhStoryRoleTool } from "../src/role-tool.js";

// DSH 0.2.3-alpha.4 refuses a tool without an environment mode once a Session selects a
// remote execution environment; none of the plugin's tools depends on the target machine.
describe("plugin tool environment mode", () => {
  it("marks every plugin tool independent of the selected execution environment", async () => {
    const tools = [await createOhStoryRoleTool(), await createOhStoryReferenceTool(), createOhStoryProductionTool()];
    for (const tool of tools) expect((tool as { readonly environment?: string }).environment, tool.name).toBe("independent");
  });
});
