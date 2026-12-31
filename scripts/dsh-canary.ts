/**
 * Canary for DeepSeek Harness releases the plugin does not declare yet. `plan` reads the npm
 * dist-tags of `@deepseek-ai/dsh` and lists each tagged version that is newer than the declared
 * line it would follow; `widen <version>` adds that version as a temporary line in a CI checkout,
 * so the packed plugin's `engines.dsh` and peer ranges admit it and the smoke can install it. The
 * canary never edits `dsh-hosts.json` on disk: declaring a line stays a reviewed change.
 *
 *   tsx scripts/dsh-canary.ts plan            # JSON matrix; also written to $GITHUB_OUTPUT
 *   tsx scripts/dsh-canary.ts widen <version> # rewrite packages/dsh-plugin/package.json in place
 */
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { applyPluginManifest, loadHosts, type HostLine, type HostsFile } from "./dsh-hosts.js";
import { compareVersions } from "./native-dsh-helpers.js";

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/u;

/** `0.4.1` of `0.4.1-alpha.1`: the span one declared line's range covers. */
function series(version: string): string {
  return version.split("-", 1)[0]!;
}

/**
 * The tagged versions worth a canary run: not declared, newer than the oldest declared line, and
 * newer than every declared line of the same patch series (a tag behind its own declared line, such as
 * an `alpha` tag left on 0.3.0-alpha.1 after 0.3.0-rc.1 was declared, is history, not drift).
 */
export function canaryVersions(hosts: HostsFile, distTags: Readonly<Record<string, string>>): string[] {
  const declared = hosts.lines.map((line) => line.version);
  const oldest = [...declared].sort(compareVersions)[0] ?? "0.0.0";
  const candidates = new Set<string>();
  for (const version of Object.values(distTags)) {
    if (!EXACT_VERSION.test(version) || declared.includes(version)) continue;
    if (compareVersions(version, oldest) <= 0) continue;
    if (declared.some((line) => series(line) === series(version) && compareVersions(line, version) >= 0)) continue;
    candidates.add(version);
  }
  return [...candidates].sort(compareVersions);
}

/** The temporary host line a canary run tests, shaped like a declared one so the generators accept it. */
export function canaryLine(hosts: HostsFile, version: string): HostLine {
  if (!EXACT_VERSION.test(version)) throw new Error(`Canary version must be exact, got ${JSON.stringify(version)}.`);
  const [major, minorPart, patch] = version.split("-", 1)[0]!.split(".").map((part) => Number.parseInt(part, 10));
  const newest = [...hosts.lines].sort((left, right) => compareVersions(left.version, right.version)).at(-1);
  if (major === undefined || minorPart === undefined || patch === undefined || newest === undefined) throw new Error(`Cannot derive a range for ${version}.`);
  return {
    id: "canary",
    version,
    range: `>=${version} <${String(major)}.${String(minorPart)}.${String(patch + 1)}-0`,
    node: newest.node,
    script: "test:dsh:canary",
    ciLabel: `canary-${version}`
  };
}

/** `hosts` with the canary line appended, which widens the plugin's engines and peer ranges to admit it. */
export function withCanary(hosts: HostsFile, version: string): HostsFile {
  return { ...hosts, lines: [...hosts.lines, canaryLine(hosts, version)] };
}

async function distTags(): Promise<Record<string, string>> {
  const response = await fetch("https://registry.npmjs.org/-/package/@deepseek-ai/dsh/dist-tags");
  if (!response.ok) throw new Error(`npm dist-tags for @deepseek-ai/dsh returned HTTP ${String(response.status)}.`);
  return await response.json() as Record<string, string>;
}

async function main(argv: readonly string[]): Promise<void> {
  const root = resolve(import.meta.dirname, "..");
  const hosts = await loadHosts(root);
  const [command, version] = argv;
  if (command === "plan") {
    const tags = await distTags();
    const include = canaryVersions(hosts, tags).map((candidate) => ({ version: candidate, label: canaryLine(hosts, candidate).ciLabel }));
    const matrix = JSON.stringify({ include });
    process.stdout.write(`${JSON.stringify({ distTags: tags, declared: hosts.lines.map((line) => line.version), include })}\n`);
    if (process.env.GITHUB_OUTPUT !== undefined) {
      await appendFile(process.env.GITHUB_OUTPUT, `matrix=${matrix}\nfound=${include.length > 0 ? "true" : "false"}\n`);
    }
    return;
  }
  if (command === "widen" && version !== undefined) {
    const path = resolve(root, "packages", "dsh-plugin", "package.json");
    const manifest = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    await writeFile(path, `${JSON.stringify(applyPluginManifest(manifest, withCanary(hosts, version)), null, 2)}\n`);
    process.stdout.write(`Widened @oh-story/dsh engines.dsh and peers to admit DSH ${version} for this checkout only.\n`);
    return;
  }
  throw new Error("Usage: tsx scripts/dsh-canary.ts plan | widen <version>");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
