import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DSH_DOM_CONTRACT } from "../../src/client/dsh-dom-contract.js";

const CLIENT_SOURCE = resolve(import.meta.dirname, "../../src/client");
const THEME_STYLES = "node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles";
const TOKEN = /--(?:dsw|dsh|ds)-[a-z0-9][a-z0-9-]*/gu;
/** Variables another DSH package owns; `pnpm dsh:boundary` checks those against their own source. */
const LEDGER: ReadonlySet<string> = new Set(DSH_DOM_CONTRACT.map((hook) => hook.literal));

async function read(directory: string, extension: RegExp): Promise<readonly (readonly [string, string])[]> {
  const names = (await readdir(directory)).filter((name) => extension.test(name));
  if (names.length === 0) throw new Error(`No ${String(extension)} files in ${directory}.`);
  return Promise.all(names.map(async (name) => [name, await readFile(join(directory, name), "utf8")] as const));
}

/**
 * The DSH style tokens the plugin's sheets and components name that the installed theme does not
 * define, as `<file>: <token>`; CSS drops such a declaration without a word. `projectRoot` is any
 * directory whose `node_modules` holds the theme — the plugin package for the default line,
 * `compat/hosts/<id>` for the others.
 */
export async function missingThemeTokens(projectRoot: string): Promise<string[]> {
  const theme = await read(join(projectRoot, THEME_STYLES), /\.css$/u);
  const defined = new Set(theme.flatMap(([, text]) => [...text.matchAll(/(--[\w-]+)\s*:/gu)].map((match) => match[1])));
  return (await read(CLIENT_SOURCE, /\.(?:css|tsx?)$/u)).flatMap(([name, text]) =>
    [...new Set(text.match(TOKEN) ?? [])]
      .filter((token) => !LEDGER.has(token) && !defined.has(token))
      .map((token) => `${name}: ${token}`));
}
