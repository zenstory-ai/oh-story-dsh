import type { ToolDefinition, ToolExecution } from "@deepseek-ai/dsh-tools";

/**
 * DSH 0.2.3-alpha.4 lets a Session run tools in a selected execution environment.
 * A tool without an `environment` mode runs only locally, and a call aimed at
 * another environment is refused as ENVIRONMENT_UNSUPPORTED. The plugin's tools
 * spawn a child, read files bundled with the plugin, or return a UI intent, so
 * none of them depends on the target machine: mark them `independent`, as DSH
 * does for its own spawn and skill tools. The field is set after `defineTool`
 * because the 0.2.2-rc.5 option types do not declare it; older hosts ignore it.
 */
export function independentTool(definition: ToolDefinition): ToolDefinition {
  return Object.assign(definition, { environment: "independent" as const });
}

/**
 * True when DSH bound this call to a non-local execution environment
 * (DSH 0.2.3-alpha.4+). Its file tools then act on that environment's files,
 * so host-side checks would judge files other than the ones being written.
 */
export function boundToEnvironment(exec: ToolExecution): boolean {
  return (exec as { readonly environment?: unknown }).environment !== undefined;
}
