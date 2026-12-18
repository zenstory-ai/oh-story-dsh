import type { ToolExecution } from "@deepseek-ai/dsh-tools";

/**
 * The DSH tool arguments the plugin's hooks read. DSH owns these schemas (`@deepseek-ai/dsh-tool-fs`
 * for write, edit and apply_patch; `@deepseek-ai/dsh-tool-str-replace-editor` for str_replace_editor;
 * `@deepseek-ai/dsh-tool-skill` for skill); a renamed field would silently turn the outline gate, the
 * post-write reminder, the chapter-extractor fence or the shadowed-Skill check into no-ops. `tests/tool-argument-contract.test.ts` checks
 * this table against the default line's installed tool packages and `pnpm typecheck:hosts` against
 * every other line's, so a rename fails the gate instead.
 */
export const MUTATION_TOOL_ARGUMENTS = {
  write: { path: "file_path" },
  edit: { path: "file_path" },
  /** The whole patch text; target paths come from its `*** Add/Update/Delete File:` and `*** Move to:` lines. */
  apply_patch: { patch: "input" },
  str_replace_editor: { command: "command", path: "path" }
} as const;

export type MutationToolName = keyof typeof MUTATION_TOOL_ARGUMENTS;

/** The `skill` loader's argument naming the Skill to load. */
export const SKILL_TOOL_ARGUMENTS = { skill: { name: "name" } } as const;

/** str_replace_editor commands that write a file. */
export const STR_REPLACE_EDITOR_WRITE_COMMANDS = ["create", "str_replace", "insert"] as const;
/** The read-only str_replace_editor command; every other command counts as a mutation. */
export const STR_REPLACE_EDITOR_VIEW_COMMAND = "view";

export function isMutationToolName(name: string): name is MutationToolName {
  return Object.hasOwn(MUTATION_TOOL_ARGUMENTS, name);
}

/**
 * The name of the tool a call runs, before any host registry renamed a copy of it. DSH's exec-host
 * `prefix` style offers per-host copies such as `build_write` whose `definition.origin` names the
 * definition they were derived from; name-based checks follow that chain instead of parsing the
 * prefix, whose separator is configurable. Calls without a resolved definition keep `exec.name`.
 */
export function baseToolName(exec: Pick<ToolExecution, "name" | "definition">): string {
  let definition = exec.definition;
  if (definition === undefined) return exec.name;
  for (let depth = 0; definition.origin !== undefined && depth < 16; depth += 1) definition = definition.origin;
  return definition.name;
}

/** One installed tool's parameter schema as `defineTool` compiled it. */
export interface InstalledToolSchema {
  readonly name: string;
  readonly properties: Readonly<Record<string, { readonly enum?: readonly unknown[] }>>;
}

/** Contract violations between {@link MUTATION_TOOL_ARGUMENTS} and the installed DSH tool schemas. */
export function toolArgumentContractProblems(installed: readonly InstalledToolSchema[]): string[] {
  const problems: string[] = [];
  for (const [tool, fields] of Object.entries({ ...MUTATION_TOOL_ARGUMENTS, ...SKILL_TOOL_ARGUMENTS })) {
    const schema = installed.find((candidate) => candidate.name === tool);
    if (schema === undefined) {
      problems.push(`DSH registered no "${tool}" tool; the plugin's hooks read its arguments.`);
      continue;
    }
    for (const field of Object.values(fields)) {
      if (!Object.hasOwn(schema.properties, field)) {
        problems.push(`DSH "${tool}" has no "${field}" argument (it has ${Object.keys(schema.properties).join(", ")}); the plugin's hooks read it.`);
      }
    }
    if (tool === "str_replace_editor") {
      const commands = schema.properties[MUTATION_TOOL_ARGUMENTS.str_replace_editor.command]?.enum ?? [];
      for (const command of [...STR_REPLACE_EDITOR_WRITE_COMMANDS, STR_REPLACE_EDITOR_VIEW_COMMAND]) {
        if (!commands.includes(command)) problems.push(`DSH "str_replace_editor" no longer offers command "${command}"; the plugin's hooks classify it.`);
      }
      for (const command of commands) {
        if (typeof command === "string" && command !== STR_REPLACE_EDITOR_VIEW_COMMAND && !(STR_REPLACE_EDITOR_WRITE_COMMANDS as readonly string[]).includes(command)) {
          problems.push(`DSH "str_replace_editor" offers command "${command}" that the plugin's hooks do not classify as a write.`);
        }
      }
    }
  }
  return problems;
}
