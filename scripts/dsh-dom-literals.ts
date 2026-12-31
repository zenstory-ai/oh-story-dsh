/**
 * The DSH DOM boundary: every DSH selector, `data-*` attribute and `--dsh-*` variable the plugin or
 * its packaged smoke touches is declared once in `packages/dsh-plugin/src/client/dsh-dom-contract.ts`.
 * Scripts and components import the ledger's constants; the plugin's stylesheets select only
 * plugin-owned attributes and may read only the `--dsh-*` variables the ledger lists.
 */
import { DSH_DOM_CONTRACT, type DshDomHook } from "../packages/dsh-plugin/src/client/dsh-dom-contract.js";

export const DOM_LEDGER_PATH = "packages/dsh-plugin/src/client/dsh-dom-contract.ts";

/** DSH-owned DOM literal shapes. A plugin-owned attribute (`data-oh-…`) never matches. */
const DSH_LITERAL = /(?<![\w-])(?:data-slot=|data-chat[\w-]*|data-conversation[\w-]*|data-composer[\w-]*|data-sidebar-chat|data-step-process[\w-]*|--dsh-[\w-]+|class\*=)/gu;

const LEDGER_VARIABLES: ReadonlySet<string> = new Set(DSH_DOM_CONTRACT.filter((hook) => hook.kind === "css-variable").map((hook) => hook.literal));

/** Every DSH DOM literal in one file outside the ledger, as `path:line literal`. */
export function domLiteralViolations(path: string, source: string): string[] {
  if (path === DOM_LEDGER_PATH) return [];
  const stylesheet = path.endsWith(".css");
  const violations: string[] = [];
  source.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(DSH_LITERAL)) {
      const literal = match[0];
      if (stylesheet && LEDGER_VARIABLES.has(literal)) continue;
      violations.push(`${path}:${String(index + 1)} ${literal}`);
    }
  });
  return violations;
}

/** The attribute, variable or class name a ledger literal selects by. */
function hookName(literal: string): string {
  return /--[\w-]+|data-[\w-]+/u.exec(literal)?.[0] ?? /"([^"]+)"/u.exec(literal)?.[1] ?? literal;
}

/**
 * What the ledger gets wrong about the supported lines: a line it lacks or no longer needs, and a
 * recorded file that does not name its hook.
 * @param read - the file of one line, `undefined` when that DSH package is not installed for the
 *   line (nothing to check) and `null` when the package is installed without the file.
 */
export function ledgerProblems(
  hooks: readonly DshDomHook[],
  lineIds: readonly string[],
  read: (lineId: string, path: string) => string | null | undefined
): string[] {
  return hooks.flatMap(({ literal, source }) => {
    const recorded = Object.keys(source);
    const problems = [
      ...lineIds.filter((id) => !recorded.includes(id)).map((id) => `${literal}: no source recorded for host line ${id}`),
      ...recorded.filter((id) => !lineIds.includes(id)).map((id) => `${literal}: records ${id}, which is not a line in dsh-hosts.json`)
    ];
    for (const id of lineIds) {
      const path = source[id];
      if (path === undefined || path === null) continue;
      const text = read(id, path);
      if (text === undefined) continue;
      const name = hookName(literal);
      if (text === null) problems.push(`${literal}: ${path} does not exist on ${id}`);
      else if (!new RegExp(`(?<![\\w-])${name}(?![\\w-])`, "u").test(text)) problems.push(`${literal}: ${path} does not name ${name} on ${id}`);
    }
    return problems;
  });
}
