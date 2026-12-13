import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MUTATION_TOOL_ARGUMENTS, SKILL_TOOL_ARGUMENTS, toolArgumentContractProblems, type InstalledToolSchema } from "../src/tool-arguments.js";
import { installedToolSchemas } from "./support/installed-tool-schemas.js";

const pluginRoot = resolve(import.meta.dirname, "..");

describe("DSH tool argument contract (default host line)", () => {
  it("finds every argument the plugin's hooks read in the installed DSH tool schemas", async () => {
    const installed = await installedToolSchemas(pluginRoot);
    expect(installed.map((tool) => tool.name)).toEqual(expect.arrayContaining([...Object.keys(MUTATION_TOOL_ARGUMENTS), ...Object.keys(SKILL_TOOL_ARGUMENTS)]));
    expect(toolArgumentContractProblems(installed)).toEqual([]);
  });

  it("reports a renamed argument, a missing tool and an unclassified str_replace_editor command", () => {
    const installed: InstalledToolSchema[] = [
      { name: "write", properties: { file_path: {}, content: {} } },
      { name: "edit", properties: { path: {} } },
      { name: "apply_patch", properties: { patch: {} } },
      { name: "str_replace_editor", properties: { command: { enum: ["view", "create", "str_replace", "insert", "undo_edit"] }, path: {} } },
      { name: "skill", properties: { skill: {} } }
    ];
    expect(toolArgumentContractProblems(installed)).toEqual([
      expect.stringContaining('"edit" has no "file_path"'),
      expect.stringContaining('"apply_patch" has no "input"'),
      expect.stringContaining('command "undo_edit"'),
      expect.stringContaining('"skill" has no "name"')
    ]);
    expect(toolArgumentContractProblems(installed.slice(1))).toContainEqual(expect.stringContaining('no "write" tool'));
  });
});
