/**
 * Compile `packages/dsh-plugin/src` against the DSH types of every non-default host line in
 * `dsh-hosts.json` (`pnpm typecheck` already covers the default line through the workspace).
 *
 * The workspace's `pnpm-workspace.yaml` overrides pin every `@deepseek-ai/dsh-*` package to the
 * default line, so another line cannot be installed into it. Each line instead has its own
 * project under `compat/hosts/<id>/` with its own `pnpm-workspace.yaml` (making it a separate pnpm
 * root that never reads the repository's overrides) and its own lockfile. The source is copied
 * into a temporary directory whose `node_modules` links to that project, so TypeScript resolves
 * every DSH import — and nothing else — from the line being checked.
 *
 * Each line's project also installs DSH's file-mutation tool packages, so after compiling, the run
 * checks that every tool argument the plugin's hooks read (`src/tool-arguments.ts`) still exists in
 * that line's installed tool schemas; the default line runs the same check in
 * `tests/tool-argument-contract.test.ts`. It checks the DSH style tokens the plugin names against
 * that line's theme package in the same way (default line: `tests/workbench-css-contract.test.ts`).
 * It then boots that line's real `WebServer` and checks the plugin's game-preview handler answers
 * ahead of DSH's route admission (`tests/support/preview-interception.ts`); the default line runs
 * the same probe in `tests/preview-interception.test.ts`.
 *
 * Usage: `pnpm typecheck:hosts [line-id ...] [--update]`. `--update` refreshes the lockfiles after
 * `pnpm hosts:write` changed a line's version; the default is a frozen install.
 */
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { toolArgumentContractProblems } from "../packages/dsh-plugin/src/tool-arguments.js";
import { installedToolSchemas } from "../packages/dsh-plugin/tests/support/installed-tool-schemas.js";
import { missingThemeTokens } from "../packages/dsh-plugin/tests/support/theme-tokens.js";
import { COMPAT_ROOT, compatManifestPath, loadHosts, type HostLine } from "./dsh-hosts.js";

const root = resolve(import.meta.dirname, "..");
const pluginSource = join(root, "packages/dsh-plugin/src");
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
const tsxCli = createRequire(import.meta.url).resolve("tsx/cli");
const previewProbe = join(root, "packages/dsh-plugin/tests/support/preview-interception.ts");

/** Runs the preview probe from the stage, so every DSH import resolves to the line's packages. */
const PREVIEW_PROBE_RUNNER = `import { previewInterceptionProblems } from "./tests/support/preview-interception.js";
const problems = await previewInterceptionProblems();
process.stdout.write(JSON.stringify(problems));
process.exit(0);
`;

function run(command: string, args: readonly string[], cwd: string): { readonly status: number; readonly output: string } {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", shell: process.platform === "win32" });
  return { status: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
}

/** The compiler options of `packages/dsh-plugin/tsconfig.json`, limited to `src`. */
function stagedTsconfig(): string {
  return `${JSON.stringify({
    extends: join(root, "tsconfig.base.json"),
    compilerOptions: {
      jsx: "react-jsx",
      lib: ["ES2023", "DOM", "DOM.Iterable"],
      module: "ESNext",
      moduleResolution: "Bundler",
      types: ["node"],
      noEmit: true,
      declaration: false,
      declarationMap: false,
      sourceMap: false
    },
    include: ["src"]
  }, null, 2)}\n`;
}

async function checkLine(line: HostLine, update: boolean): Promise<boolean> {
  const project = join(root, COMPAT_ROOT, line.id);
  if (!await exists(join(root, compatManifestPath(line)))) {
    process.stderr.write(`${compatManifestPath(line)} is missing; run pnpm hosts:check for details.\n`);
    return false;
  }
  const install = run("pnpm", ["install", update ? "--no-frozen-lockfile" : "--frozen-lockfile", "--prefer-offline", "--reporter=silent"], project);
  if (install.status !== 0) {
    process.stderr.write(`${line.version}: installing ${COMPAT_ROOT}/${line.id} failed${update ? "" : " (after pnpm hosts:write, run pnpm typecheck:hosts --update)"}\n${install.output}`);
    return false;
  }
  // The real path, so tsc's stage-relative diagnostics stay relative (macOS tmpdir is a symlink).
  const stage = await realpath(await mkdtemp(join(tmpdir(), `oh-story-typecheck-${line.id}-`)));
  try {
    await cp(pluginSource, join(stage, "src"), { recursive: true });
    await symlink(join(project, "node_modules"), join(stage, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    await writeFile(join(stage, "tsconfig.json"), stagedTsconfig());
    const result = run(process.execPath, [tsc, "-p", join(stage, "tsconfig.json"), "--pretty", "false"], stage);
    // tsc reports paths relative to the stage; name the repository's own files instead.
    const output = result.output.replace(/^src(?=[\\/])/gmu, "packages/dsh-plugin/src");
    if (result.status !== 0) {
      process.stderr.write(`DSH ${line.version} (${line.id}): packages/dsh-plugin/src does not type-check against this line\n${output}`);
      return false;
    }
    const problems = toolArgumentContractProblems(await installedToolSchemas(project));
    if (problems.length > 0) {
      process.stderr.write(`DSH ${line.version} (${line.id}): the tool argument contract is broken\n${problems.map((problem) => `  ${problem}`).join("\n")}\n`);
      return false;
    }
    const tokens = await missingThemeTokens(project);
    if (tokens.length > 0) {
      process.stderr.write(`DSH ${line.version} (${line.id}): this line's theme does not define every style token the plugin reads\n${tokens.map((token) => `  ${token}`).join("\n")}\n`);
      return false;
    }
    await cp(previewProbe, join(stage, "tests/support/preview-interception.ts"), { recursive: true });
    await writeFile(join(stage, "preview-probe.mts"), PREVIEW_PROBE_RUNNER);
    const probe = run(process.execPath, [tsxCli, join(stage, "preview-probe.mts")], stage);
    let previewProblems: string[];
    try {
      previewProblems = probe.status === 0 ? JSON.parse(probe.output.trim().split("\n").at(-1) ?? "") as string[] : [`the probe exited ${String(probe.status)}: ${probe.output}`];
    } catch {
      previewProblems = [`the probe printed no result: ${probe.output}`];
    }
    if (previewProblems.length > 0) {
      process.stderr.write(`DSH ${line.version} (${line.id}): the game-preview interception contract is broken\n${previewProblems.map((problem) => `  ${problem}`).join("\n")}\n`);
      return false;
    }
    process.stdout.write(`DSH ${line.version} (${line.id}): packages/dsh-plugin/src type-checks; the tool argument, style token and game-preview interception contracts hold.\n`);
    return true;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
const update = args.includes("--update");
const requested = args.filter((arg) => !arg.startsWith("--"));
const hosts = await loadHosts(root);
const lines = hosts.lines.slice(1).filter((line) => requested.length === 0 || requested.includes(line.id));
const unknown = requested.filter((id) => !hosts.lines.slice(1).some((line) => line.id === id));
if (unknown.length > 0) {
  process.stderr.write(`Unknown non-default line id(s): ${unknown.join(", ")}\n`);
  process.exit(1);
}
let ok = true;
for (const line of lines) ok = await checkLine(line, update) && ok;
if (!ok) process.exit(1);
process.stdout.write(`The default line ${hosts.lines[0]?.version ?? ""} is type-checked by pnpm typecheck.\n`);
