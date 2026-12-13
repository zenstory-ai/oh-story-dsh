import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { InstalledToolSchema } from "../../src/tool-arguments.js";

/** The DSH packages that register the tools whose arguments the plugin's hooks read. */
export const HOOKED_TOOL_PACKAGES = ["@deepseek-ai/dsh-tool-fs", "@deepseek-ai/dsh-tool-str-replace-editor", "@deepseek-ai/dsh-tool-skill"] as const;

/**
 * An inert stand-in for every Context member a tool package touches while it registers: property
 * reads, calls and constructions all return another stand-in, and it never resolves as a thenable.
 * Only `tools.register` is real, so `apply` runs DSH's own `defineTool` calls unchanged.
 */
function inert(): unknown {
  return new Proxy(function stub() {}, {
    get(_target, property) {
      if (property === Symbol.toPrimitive) return () => 0;
      if (property === Symbol.iterator) return function* empty() {};
      if (property === "then") return undefined;
      if (property === "length") return 0;
      return inert();
    },
    apply: () => inert(),
    construct: () => inert() as object,
    ownKeys: () => ["prototype"]
  });
}

interface ToolPackage {
  readonly Config?: (input: Record<string, unknown>) => unknown;
  readonly apply: (context: unknown, config: unknown) => void;
}

interface RegisteredTool {
  readonly name: string;
  readonly parameters?: { readonly properties?: InstalledToolSchema["properties"] };
}

/**
 * Run the installed DSH tool packages' `apply` against a recording `tools.register` and return the
 * parameter schemas they define. `projectRoot` is any directory whose `node_modules` holds
 * {@link HOOKED_TOOL_PACKAGES} — the plugin package for the default line, `compat/hosts/<id>` for
 * the others. apply_patch is opt-in in tool-fs's Config, so it is enabled here.
 */
export async function installedToolSchemas(projectRoot: string): Promise<InstalledToolSchema[]> {
  const require = createRequire(join(projectRoot, "package.json"));
  const registered: RegisteredTool[] = [];
  const tools = new Proxy(inert() as object, {
    get: (target, property) => property === "register"
      ? (definition: RegisteredTool) => { registered.push(definition); return () => {}; }
      : Reflect.get(target, property) as unknown
  });
  const context = new Proxy(inert() as object, {
    get: (target, property) => property === "tools" ? tools : Reflect.get(target, property) as unknown
  });
  for (const name of HOOKED_TOOL_PACKAGES) {
    const module = await import(pathToFileURL(require.resolve(name)).href) as ToolPackage;
    const config = module.Config?.(name === "@deepseek-ai/dsh-tool-fs" ? { applyPatch: true } : {}) ?? {};
    module.apply(context, config);
  }
  return registered.map((definition) => ({ name: definition.name, properties: definition.parameters?.properties ?? {} }));
}
