/**
 * The DSH DOM boundary: every DSH selector, `data-*` attribute and `--dsh-*` variable the plugin or
 * its packaged smoke touches is declared once in `packages/dsh-plugin/src/client/dsh-dom-contract.ts`.
 * Scripts and components import the ledger's constants; the plugin's stylesheets select only
 * plugin-owned attributes and may read only the `--dsh-*` variables the ledger lists.
 */
import { DSH_DOM_CONTRACT } from "../packages/dsh-plugin/src/client/dsh-dom-contract.js";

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
