import type { ToolDefinition, ToolExecution } from "@deepseek-ai/dsh-tools";

/**
 * DSH 0.2.3-alpha.4 lets a Session run tools on a selected execution host. A tool
 * without a host mode runs only locally, and a call aimed at another host is refused
 * before policy (ENVIRONMENT_UNSUPPORTED on 0.2.3-alpha.4, HOST_UNSUPPORTED on 0.3.0+).
 * The plugin's tools spawn a child, read files bundled with the plugin, or return a UI
 * intent, so none of them depends on the target machine: mark them `independent`, as
 * DSH does for its own spawn and skill tools. DSH 0.3.0 renamed the field from
 * `environment` to `host`, so both are set. They are set after `defineTool` because the
 * 0.2.2-rc.5 option types declare neither; older hosts ignore them.
 */
export function independentTool(definition: ToolDefinition): ToolDefinition {
  return Object.assign(definition, { environment: "independent" as const, host: "independent" as const });
}

/**
 * True when DSH bound this call to a non-local execution host (`exec.environment` on
 * DSH 0.2.3-alpha.4, `exec.host` on 0.3.0+). Its file tools then act on that host's
 * files, so host-side checks would judge files other than the ones being written.
 */
export function boundToEnvironment(exec: ToolExecution): boolean {
  const target = exec as { readonly environment?: unknown; readonly host?: unknown };
  return target.environment !== undefined || target.host !== undefined;
}

/**
 * The name of the tool a call runs, before any host registry renamed a copy of it. DSH's
 * exec-host `prefix` style offers per-host copies such as `build_write` whose
 * `definition.origin` names the definition they were derived from; name-based checks
 * follow that chain instead of parsing the prefix, whose separator is configurable.
 * Hosts without the field (0.2.2-rc.5) or calls without a resolved definition keep `exec.name`.
 */
export function baseToolName(exec: ToolExecution): string {
  type Derived = { readonly name: string; readonly origin?: Derived };
  let definition = (exec as { readonly definition?: Derived }).definition;
  if (definition === undefined) return exec.name;
  for (let depth = 0; definition.origin !== undefined && depth < 16; depth += 1) definition = definition.origin;
  return definition.name;
}
