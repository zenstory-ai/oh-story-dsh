/**
 * `dsh-hosts.json` is the single source of the DeepSeek Harness host lines the plugin supports.
 * This script derives every site that repeats them — `engines.dsh`, the peer ranges, the
 * development pins, the `test:dsh*` scripts, the CI smoke matrix, the workspace overrides and the
 * README compatibility sentences, the per-line type-check projects under `compat/hosts/` — and
 * either rewrites them (`--write`) or fails on drift (default).
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export interface HostLine {
  readonly id: string;
  readonly version: string;
  readonly range: string;
  readonly node: string;
  readonly npmTag?: string;
  readonly script: string;
  readonly ciLabel: string;
}

export interface HostsFile {
  readonly lines: readonly HostLine[];
  /** The newest plugin release that still supports hosts older than the default line. */
  readonly legacyPlugin: string;
  /** The oldest DSH that release accepts; anything older has to upgrade. */
  readonly legacySince: string;
  readonly dev: { readonly cordis: string; readonly schemastery: string };
  readonly peers: { readonly dsh: readonly string[]; readonly pinned: Readonly<Record<string, string>> };
}

type Json = Record<string, unknown>;
type Dict = Record<string, string>;

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/u;
const PRERELEASE_TOKEN = /\d+\.\d+\.\d+-(?:alpha|beta|rc)\.\d+/gu;

function fail(message: string): never {
  throw new Error(`dsh-hosts.json: ${message}`);
}

/** Validate the parsed file so every generator below can trust its shape. */
export function parseHosts(value: unknown): HostsFile {
  if (typeof value !== "object" || value === null) fail("expected an object");
  const file = value as Partial<HostsFile>;
  const lines = file.lines;
  if (!Array.isArray(lines) || lines.length === 0) fail("`lines` must list at least one host line");
  const ids = new Set<string>();
  for (const line of lines as HostLine[]) {
    for (const key of ["id", "version", "range", "node", "script", "ciLabel"] as const) {
      if (typeof line[key] !== "string" || line[key] === "") fail(`line ${JSON.stringify(line.id)} needs a non-empty \`${key}\``);
    }
    if (ids.has(line.id)) fail(`duplicate line id ${line.id}`);
    ids.add(line.id);
    if (!EXACT_VERSION.test(line.version)) fail(`line ${line.id} version must be exact, got ${line.version}`);
    // A line's tested version is its lower bound: claiming anything older would be untested.
    if (!new RegExp(`^>=${line.version.replaceAll(".", "\\.")} <\\d+\\.\\d+\\.\\d+-0$`, "u").test(line.range)) {
      fail(`line ${line.id} range must be ">=${line.version} <next-minor-0", got ${line.range}`);
    }
    if (!/^test:dsh(?::[a-z0-9-]+)?$/u.test(line.script)) fail(`line ${line.id} script must be test:dsh or test:dsh:<name>`);
  }
  const first = (lines as HostLine[])[0];
  if (first?.id !== "default" || first.script !== "test:dsh") fail("the first line must be `default` with script `test:dsh`");
  if (typeof file.legacyPlugin !== "string" || !/^\d+\.\d+\.\d+$/u.test(file.legacyPlugin)) fail("`legacyPlugin` must be the stable plugin version older hosts pin");
  if (typeof file.legacySince !== "string" || !EXACT_VERSION.test(file.legacySince)) fail("`legacySince` must be the oldest exact DSH version `legacyPlugin` accepts");
  if (typeof file.dev?.cordis !== "string" || typeof file.dev.schemastery !== "string") fail("`dev` must pin cordis and schemastery");
  if (!Array.isArray(file.peers?.dsh) || file.peers.dsh.some((name) => !name.startsWith("@deepseek-ai/dsh-"))) {
    fail("`peers.dsh` must list @deepseek-ai/dsh-* packages");
  }
  if (typeof file.peers.pinned !== "object") fail("`peers.pinned` must map package names to ranges");
  return file as HostsFile;
}

export async function loadHosts(root: string): Promise<HostsFile> {
  return parseHosts(JSON.parse(await readFile(resolve(root, "dsh-hosts.json"), "utf8")));
}

export function defaultLine(hosts: HostsFile): HostLine {
  return hosts.lines[0] as HostLine;
}

export function engineRange(hosts: HostsFile): string {
  return hosts.lines.map((line) => line.range).join(" || ");
}

function sortedDict(entries: Iterable<[string, string]>): Dict {
  return Object.fromEntries([...entries].sort(([left], [right]) => left.localeCompare(right)));
}

/** Peers are only the packages the Host bundle value-imports and must share with the running DSH. */
export function expectedPeers(hosts: HostsFile): Dict {
  const range = engineRange(hosts);
  return sortedDict([
    ...hosts.peers.dsh.map((name): [string, string] => [name, range]),
    ...Object.entries(hosts.peers.pinned)
  ]);
}

/** Rewrite the host-derived fields of `packages/dsh-plugin/package.json`, keeping every other key in place. */
export function applyPluginManifest(manifest: Json, hosts: HostsFile): Json {
  const version = defaultLine(hosts).version;
  const engines = { ...(manifest.engines as Dict | undefined), dsh: engineRange(hosts) };
  const devDependencies = { ...(manifest.devDependencies as Dict | undefined) };
  for (const name of Object.keys(devDependencies)) {
    if (name.startsWith("@deepseek-ai/dsh-")) devDependencies[name] = version;
  }
  devDependencies["@deepseek-ai/cordis"] = hosts.dev.cordis;
  devDependencies["@deepseek-ai/schemastery"] = hosts.dev.schemastery;
  // Peers are mirrored in devDependencies so the compiler and tests see the default line.
  for (const name of hosts.peers.dsh) devDependencies[name] = version;
  return { ...manifest, engines, peerDependencies: expectedPeers(hosts), devDependencies: sortedDict(Object.entries(devDependencies)) };
}

function smokeCommand(line: HostLine, hosts: HostsFile): string {
  return line === defaultLine(hosts) ? "tsx scripts/native-dsh-smoke.ts" : `tsx scripts/native-dsh-smoke.ts ${line.version}`;
}

/** Rewrite the root `test:dsh*` and `verify:release` scripts. */
export function applyRootScripts(manifest: Json, hosts: HostsFile): Json {
  const scripts = { ...(manifest.scripts as Dict) };
  for (const name of Object.keys(scripts)) {
    if (/^test:dsh:(?!native$|real$)[a-z0-9-]+$/u.test(name)) delete scripts[name];
  }
  scripts["test:dsh"] = "pnpm test:dsh:native";
  scripts["test:dsh:native"] = smokeCommand(defaultLine(hosts), hosts);
  for (const line of hosts.lines.slice(1)) scripts[line.script] = smokeCommand(line, hosts);
  scripts["verify:release"] = ["pnpm verify", ...hosts.lines.map((line) => `pnpm ${line.script}`)].join(" && ");
  return { ...manifest, scripts };
}

/** Replace the text between `begin` and `end` markers; a missing marker is drift, not a silent no-op. */
export function replaceMarked(text: string, begin: string, end: string, body: string, file: string): string {
  const start = text.indexOf(begin);
  const stop = start < 0 ? -1 : text.indexOf(end, start + begin.length);
  if (start < 0 || stop < 0) throw new Error(`${file}: missing generated block markers ${begin} … ${end}`);
  return `${text.slice(0, start + begin.length)}${body}${text.slice(stop)}`;
}

export function ciMatrix(hosts: HostsFile): string {
  return hosts.lines.map((line) => `          - label: ${line.ciLabel}\n            script: ${line.script}\n`).join("");
}

export function applyCi(text: string, hosts: HostsFile): string {
  return replaceMarked(text, "# dsh-hosts:begin smoke-matrix\n", "          # dsh-hosts:end", ciMatrix(hosts), ".github/workflows/ci.yml");
}

/** `>=24.9.0` → `24.9+`; `^24.22.3 || >=26.13.1` → `24.22.3+`, `26.13.1+`. */
export function nodeMinimums(range: string): string[] {
  return range.split("||").map((part) => {
    const match = /^\s*(?:\^|>=)(\d+\.\d+\.\d+)\s*$/u.exec(part);
    if (match?.[1] === undefined) fail(`node range must be ^x.y.z / >=x.y.z alternatives, got ${range}`);
    return `${match[1].replace(/\.0$/u, "")}+`;
  });
}

function joinList(items: readonly string[], conjunction: string, separator: string): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(separator)}${conjunction}${items.at(-1) ?? ""}`;
}

/** English series: `a and b`, `a, b, and c`. */
function englishList(items: readonly string[], conjunction: "and" | "or"): string {
  return items.length > 2 ? joinList(items, `, ${conjunction} `, ", ") : joinList(items, ` ${conjunction} `, ", ");
}

function code(value: string): string {
  return `\`${value}\``;
}

/** Non-default lines whose Node requirement differs from the default line, grouped in declaration order. */
function nodeGroups(hosts: HostsFile): { readonly versions: string[]; readonly minimums: string[] }[] {
  const baseNode = defaultLine(hosts).node;
  const groups = new Map<string, string[]>();
  for (const line of hosts.lines.slice(1)) {
    if (line.node === baseNode) continue;
    groups.set(line.node, [...(groups.get(line.node) ?? []), line.version]);
  }
  return [...groups].map(([node, versions]) => ({ versions, minimums: nodeMinimums(node) }));
}

export type CompatBlock = "readme-zh" | "readme-en" | "plugin-zh";

/** The compatibility sentence each README carries, rendered from the host lines. */
export function compatSentence(block: CompatBlock, hosts: HostsFile): string {
  const base = defaultLine(hosts);
  const others = hosts.lines.slice(1).map((line) => code(line.version));
  const ranges = hosts.lines.map((line) => code(line.range));
  const groups = nodeGroups(hosts);
  const legacy = code(hosts.legacyPlugin);
  const legacyRange = code(`>=${hosts.legacySince} <${base.version}`);
  if (block === "readme-en") {
    const node = groups.map((group) => `${englishList(group.versions.map(code), "and")} ${group.versions.length > 1 ? "need" : "needs"} Node.js ${englishList(group.minimums, "or")}`).join("; ");
    const trial = others.length === 0 ? "" : `; update both commands together if you run ${englishList(others, "or")}`;
    return `Use the **same DSH version** for both \`plugin add\` and \`web\` (${englishList(ranges, "and")} ${ranges.length > 1 ? "are" : "is"} supported${trial}${node === "" ? "" : `; ${node}`}. On DSH ${legacyRange}, pin \`@oh-story/dsh@${hosts.legacyPlugin}\` or upgrade DSH; anything older must upgrade).`;
  }
  const node = groups.map((group) => `${joinList(group.versions.map(code), " 与 ", "、")} 需 Node.js ${joinList(group.minimums, " 或 ", "、")}`).join("；");
  if (block === "readme-zh") {
    const trial = others.length === 0 ? "" : `；试用 ${joinList(others, " 或 ", "、")} 时把两条命令里的版本号一起替换`;
    return `安装和启动请保持同一个 DSH 版本（支持 ${joinList(ranges, " 与 ", "、")}${trial}${node === "" ? "" : `，${node}`}；DSH ${legacyRange} 请使用插件 ${legacy} 或升级 DSH，更早的 DSH 需要升级）。`;
  }
  const also = others.length === 0 ? "" : `，并支持 ${joinList(others, " 与 ", "、")}`;
  return `安装和启动请保持同一个 DSH 版本。默认配套 ${code(base.version)}${also}（${node === "" ? "" : `${node}；`}兼容范围 ${code(engineRange(hosts))}；DSH ${legacyRange} 请固定插件 ${legacy}，更早的 DSH 需要升级）。`;
}

export function applyCompat(text: string, block: CompatBlock, hosts: HostsFile, file: string): string {
  return replaceMarked(text, `<!-- dsh-hosts:begin ${block} -->\n`, "\n<!-- dsh-hosts:end -->", compatSentence(block, hosts), file);
}

/** Workspace overrides and release-age exclusions pin the installed DSH tree to the default line. */
export function applyWorkspace(text: string, hosts: HostsFile): string {
  const version = defaultLine(hosts).version;
  return text
    .replace(/^(\s+'@deepseek-ai\/dsh-[a-z0-9-]+': ).+$/gmu, `$1${version}`)
    .replace(/^(\s+- '@deepseek-ai\/dsh-[a-z0-9-]+@)[^']+(')$/gmu, `$1${version}$2`)
    .replace(/^(\s+- '@deepseek-ai\/cordis@)[^']+(')$/gmu, `$1${hosts.dev.cordis}$2`)
    .replace(/^(\s+- '@deepseek-ai\/schemastery@)[^']+(')$/gmu, `$1${hosts.dev.schemastery}$2`);
}

/**
 * Hand-written prose may name a DSH prerelease only when it is a declared line (or the
 * `<oldest` boundary); install commands in READMEs always pin the default line.
 */
export function proseViolations(file: string, text: string, hosts: HostsFile, installMustBeDefault: boolean): string[] {
  const declared = new Set(hosts.lines.map((line) => line.version));
  const prose = text.replace(/<!-- dsh-hosts:begin [a-z-]+ -->\n[\s\S]*?\n<!-- dsh-hosts:end -->/gu, "");
  const violations: string[] = [];
  for (const match of prose.matchAll(PRERELEASE_TOKEN)) {
    const before = prose.slice(Math.max(0, (match.index ?? 0) - 1), match.index);
    if (declared.has(match[0])) continue;
    if (before === "<" && match[0] === defaultLine(hosts).version) continue;
    violations.push(`${file}: DSH ${match[0]} is not a declared host line`);
  }
  if (installMustBeDefault) {
    for (const match of prose.matchAll(/@deepseek-ai\/dsh@([^\s"'`]+)/gu)) {
      if (match[1] !== defaultLine(hosts).version) violations.push(`${file}: install command pins @deepseek-ai/dsh@${match[1] ?? ""}, expected the default line ${defaultLine(hosts).version}`);
    }
  }
  return violations;
}

function stringify(value: Json): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Every non-default line has a type-check project that `pnpm typecheck:hosts` compiles `src` in. */
export const COMPAT_ROOT = "compat/hosts";

export function compatManifestPath(line: HostLine): string {
  return `${COMPAT_ROOT}/${line.id}/package.json`;
}

/**
 * A line's type-check project installs exactly the DSH packages the plugin compiles against
 * (its `@deepseek-ai/dsh-*` devDependencies), at that line's version. Other entries — the line's
 * Cordis, Schemastery and React typings — are the project's own and stay as they are.
 */
export function applyCompatManifest(manifest: Json, line: HostLine, pluginManifest: Json): Json {
  const own = Object.entries((manifest.devDependencies as Dict | undefined) ?? {}).filter(([name]) => !name.startsWith("@deepseek-ai/dsh-"));
  const dsh = Object.keys((pluginManifest.devDependencies as Dict | undefined) ?? {})
    .filter((name) => name.startsWith("@deepseek-ai/dsh-"))
    .map((name): [string, string] => [name, line.version]);
  return { ...manifest, name: `oh-story-dsh-typecheck-${line.id}`, devDependencies: sortedDict([...own, ...dsh]) };
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Drift in `compat/hosts/<id>/package.json`, plus missing projects and projects for undeclared lines. */
async function syncCompat(root: string, hosts: HostsFile, write: boolean): Promise<string[]> {
  const problems: string[] = [];
  const pluginManifest = JSON.parse(await readFile(resolve(root, "packages/dsh-plugin/package.json"), "utf8")) as Json;
  const typed = hosts.lines.slice(1);
  for (const line of typed) {
    const path = compatManifestPath(line);
    const current = await readOptional(resolve(root, path));
    if (current === undefined) {
      problems.push(`${path} is missing: every non-default line needs a type-check project (copy another line's directory, then run pnpm hosts:write and pnpm typecheck:hosts --update)`);
      continue;
    }
    const expected = stringify(applyCompatManifest(JSON.parse(current) as Json, line, pluginManifest));
    if (expected === current) continue;
    if (write) await writeFile(resolve(root, path), expected);
    else problems.push(`${path} drifted from dsh-hosts.json (run pnpm hosts:write, then pnpm typecheck:hosts --update to refresh its lockfile)`);
  }
  const declared = new Set(typed.map((line) => line.id));
  const present = await readdir(resolve(root, COMPAT_ROOT), { withFileTypes: true }).catch(() => []);
  for (const entry of present) {
    if (entry.isDirectory() && !declared.has(entry.name)) problems.push(`${COMPAT_ROOT}/${entry.name} types a line dsh-hosts.json no longer declares (delete it)`);
  }
  return problems;
}

export interface Site {
  readonly path: string;
  readonly render: (current: string, hosts: HostsFile) => string;
}

export const SITES: readonly Site[] = [
  { path: "packages/dsh-plugin/package.json", render: (current, hosts) => stringify(applyPluginManifest(JSON.parse(current) as Json, hosts)) },
  { path: "package.json", render: (current, hosts) => stringify(applyRootScripts(JSON.parse(current) as Json, hosts)) },
  { path: ".github/workflows/ci.yml", render: (current, hosts) => applyCi(current, hosts) },
  { path: "pnpm-workspace.yaml", render: (current, hosts) => applyWorkspace(current, hosts) },
  { path: "README.md", render: (current, hosts) => applyCompat(current, "readme-zh", hosts, "README.md") },
  { path: "README_EN.md", render: (current, hosts) => applyCompat(current, "readme-en", hosts, "README_EN.md") },
  { path: "packages/dsh-plugin/README.md", render: (current, hosts) => applyCompat(current, "plugin-zh", hosts, "packages/dsh-plugin/README.md") }
];

const PROSE: readonly { readonly path: string; readonly installMustBeDefault: boolean }[] = [
  { path: "README.md", installMustBeDefault: true },
  { path: "README_EN.md", installMustBeDefault: true },
  { path: "packages/dsh-plugin/README.md", installMustBeDefault: true },
  { path: "docs/RELEASING.md", installMustBeDefault: false },
  { path: "DESIGN.md", installMustBeDefault: false }
];

/** Every drifted site and stale prose mention; `write` rewrites the generated sites first. */
export async function syncHosts(root: string, write: boolean): Promise<string[]> {
  const hosts = await loadHosts(root);
  const problems: string[] = [];
  for (const site of SITES) {
    const path = resolve(root, site.path);
    const current = await readFile(path, "utf8");
    const expected = site.render(current, hosts);
    if (expected === current) continue;
    if (write) await writeFile(path, expected);
    else problems.push(`${site.path} drifted from dsh-hosts.json (run pnpm hosts:write)`);
  }
  // After SITES, so a written plugin manifest is the one the compat projects follow.
  problems.push(...await syncCompat(root, hosts, write));
  for (const doc of PROSE) {
    problems.push(...proseViolations(doc.path, await readFile(resolve(root, doc.path), "utf8"), hosts, doc.installMustBeDefault));
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const root = resolve(import.meta.dirname, "..");
  const write = process.argv.includes("--write");
  const problems = await syncHosts(root, write);
  if (problems.length > 0) {
    process.stderr.write(`${problems.join("\n")}\n`);
    process.exit(1);
  }
  const hosts = await loadHosts(root);
  process.stdout.write(`DSH hosts ${write ? "written" : "OK"}: ${hosts.lines.map((line) => `${line.id} ${line.version}`).join(", ")} (engines.dsh ${engineRange(hosts)}).\n`);
}
