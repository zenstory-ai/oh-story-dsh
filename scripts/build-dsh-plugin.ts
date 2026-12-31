import { spawnSync } from "node:child_process";
import { access, cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build, transform, type Plugin } from "esbuild";

import { isLocalArtifactPath } from "../packages/dsh-plugin/build-path-policy.js";
import { matchesExcludedPrefix } from "./asset-sync-utils.js";
import { dramaPlatformGlue, dramaRoot } from "./drama-assets.js";
import { clientSourcePackages, clientViolations, evaluateClientRegistration, peerViolations, type PluginManifest } from "./dsh-packaging.js";
import { ohStoryPlatformGlue, ohStoryRoot } from "./knowledge-assets.js";
import { novelToGameRoot } from "./novel-to-game-assets.js";
import { videoRecapPlatformGlue, videoRecapRoot } from "./video-recap-assets.js";

const root = resolve(import.meta.dirname, "..");
const packageRoot = resolve(root, "packages/dsh-plugin");
const outputRoot = resolve(packageRoot, "lib");
const ohStoryBundleExcluded = [
  "skills/story-long-scan/scripts/",
  "skills/story-short-scan/scripts/",
  ...ohStoryPlatformGlue
    .filter((entry) => entry !== "story-long-analyze.zip")
    .map((entry) => `skills/${entry}`)
];
const dramaBundleExcluded = dramaPlatformGlue.map((entry) => `skills/${entry}`);
const videoRecapBundleExcluded = videoRecapPlatformGlue.map((entry) => `skills/${entry}`);

/**
 * Upstream release history and repository READMEs at a knowledge root are not read by any Skill,
 * Role or script at runtime; they only add weight to the tarball. Skill-local documents stay.
 */
function isKnowledgeRootDoc(bundledPath: string): boolean {
  return /^(?:CHANGELOG|HISTORY|README)[^/]*\.md$/iu.test(bundledPath);
}

/** Unpacked `lib/` budget; the current build is ~10 MB, mostly pinned upstream knowledge. */
const LIB_BYTES_BUDGET = 12_000_000;

await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputRoot, { recursive: true });

// One minified stylesheet for the workbench and tool cards: DSH 0.3+ installs the client
// registration's `meta().stylesheets` as a `<style data-plugin data-path>` when the module
// materializes, so the bundle carries it directly with no separate `lib/workbench.css` route.
const workbenchCssFiles = [
  resolve(packageRoot, "src/client/plugin.css"),
  resolve(packageRoot, "src/client/game-canvas.css"),
  resolve(packageRoot, "src/client/video-studio.css"),
  resolve(packageRoot, "src/client/workbench-controls.css"),
  resolve(packageRoot, "src/client/workbench-layout.css"),
  resolve(packageRoot, "src/client/workbench-states.css"),
  resolve(packageRoot, "src/client/workbench-documents.css"),
  resolve(packageRoot, "src/client/welcome-guide.css"),
  resolve(packageRoot, "src/client/media-services.css"),
  resolve(packageRoot, "src/client/tool-card.css"),
  resolve(packageRoot, "src/client/drama-generate.css")
];
const rawWorkbenchCss = (await Promise.all(workbenchCssFiles.map((file) => readFile(file, "utf8")))).join("\n");
const minifiedWorkbenchCss = await transform(rawWorkbenchCss, {
  loader: "css",
  minify: true,
  target: ["chrome120", "safari17"]
});
if (minifiedWorkbenchCss.code.trim() === "") {
  throw new Error("Minified workbench.css asset is unexpectedly empty.");
}

await build({
  entryPoints: [resolve(packageRoot, "src/index.ts")],
  outfile: resolve(outputRoot, "index.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node24",
  // File and line without the sources themselves, which would add some 600 KB to the tarball.
  sourcemap: true,
  sourcesContent: false,
  treeShaking: true,
  packages: "bundle",
  external: ["@deepseek-ai/*"],
  // Bundled CommonJS dependencies (yaml requires `process` and `buffer`) reach Node builtins through
  // esbuild's `__require` shim, which throws in an ES module unless a real `require` is in scope.
  banner: { js: "import { createRequire as __ohStoryCreateRequire } from \"node:module\";\nconst require = __ohStoryCreateRequire(import.meta.url);" }
});

const hostEntry = resolve(outputRoot, "index.js");
await writeFile(hostEntry, (await readFile(hostEntry, "utf8")).replace(/[\t ]+$/gmu, ""));

// DSH imports the Host entry as an ES module; a load-time failure there disables the whole plugin
// while every unit test (which runs `src/`) still passes. Import the built file the way DSH does.
const hostImport = spawnSync(process.execPath, [
  "--input-type=module",
  "-e",
  `const plugin = await import(${JSON.stringify(pathToFileURL(hostEntry).href)}); if (typeof plugin.apply !== "function" || typeof plugin.name !== "string") throw new Error("Host entry must export name and apply.");`
], { cwd: packageRoot, encoding: "utf8" });
if (hostImport.status !== 0) {
  throw new Error(`Built Host entry fails to import as an ES module:\n${hostImport.stderr.slice(0, 1200)}`);
}

/**
 * A JavaScript string literal for build-time text spliced into the client banner. JSON escaping
 * plus `<`, `>`, `/` and the two line separators, so the embedded stylesheet can never close a
 * script element or end the statement early, whatever the CSS contains.
 */
function jsStringLiteral(value: string): string {
  return JSON.stringify(value).replace(/[<>/\u2028\u2029]/gu, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** What the workbench takes from the React that DSH shares. esbuild fails the build when a name is missing here. */
const sharedReactNames: Readonly<Record<string, readonly string[]>> = {
  "react": ["cloneElement", "Component", "createContext", "createElement", "Fragment", "isValidElement", "memo", "useCallback", "useContext", "useDeferredValue", "useEffect", "useId", "useLayoutEffect", "useMemo", "useRef", "useState", "useSyncExternalStore"],
  "react/jsx-runtime": ["Fragment", "jsx", "jsxs"]
};
/**
 * In a CommonJS bundle esbuild writes each element as `(0,g.jsx)(…)` and each hook as
 * `(0,g.useState)(…)`, a property read per call, and requires React once per file. Reading the
 * shared module once turns that into `e(…)`, some 20 KB less over the workbench.
 */
const reactOnce: Plugin = {
  name: "react-once",
  setup: ({ onLoad, onResolve }) => {
    onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, ({ path, namespace }) => namespace === "react-once" ? { path, external: true } : { path, namespace: "react-once" });
    onLoad({ filter: /.*/, namespace: "react-once" }, ({ path }) => {
      const names = sharedReactNames[path] ?? [];
      return { contents: `import { ${names.map((name) => `${name} as shared_${name}`).join(", ")} } from "${path}"; export const ${names.map((name) => `${name} = shared_${name}`).join(", ")};` };
    });
  }
};

await build({
  entryPoints: [resolve(packageRoot, "src/client/index.tsx")],
  outfile: resolve(outputRoot, "client.js"),
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: ["chrome120", "safari17"],
  charset: "utf8",
  sourcemap: true,
  sourcesContent: false,
  treeShaking: true,
  define: { "process.env.NODE_ENV": '"production"' },
  minify: true,
  external: ["@deepseek-ai/*", "react-dom", "react-dom/client"],
  plugins: [reactOnce],
  banner: { js: `window.__ModuleLoader__.load({id:"@oh-story/dsh",meta:()=>({stylesheets:{"workbench.css":{text:()=>${jsStringLiteral(minifiedWorkbenchCss.code)}}}}),factory:(require)=>{var module={exports:{}};var exports=module.exports;` },
  footer: { js: ";return module.exports;}});" }
});

/**
 * Bytecode, Finder metadata and local agent state (`.omc/`, `.omx/`, gitignored) that a checkout
 * accumulates next to the pinned assets. The copies below take whole directories, so ignored files
 * would otherwise reach the tarball.
 */
await cp(ohStoryRoot, resolve(outputRoot, "oh-story"), {
  recursive: true,
  filter: (source) => {
    const bundledPath = relative(ohStoryRoot, source).replaceAll("\\", "/");
    return !isLocalArtifactPath(ohStoryRoot, source)
      && !isKnowledgeRootDoc(bundledPath)
      && !matchesExcludedPrefix(bundledPath, ohStoryBundleExcluded);
  }
});

await cp(dramaRoot, resolve(outputRoot, "drama"), {
  recursive: true,
  filter: (source) => {
    const bundledPath = relative(dramaRoot, source).replaceAll("\\", "/");
    return !isLocalArtifactPath(dramaRoot, source)
      && !isKnowledgeRootDoc(bundledPath)
      && !matchesExcludedPrefix(bundledPath, dramaBundleExcluded);
  }
});

await cp(novelToGameRoot, resolve(outputRoot, "novel-to-game"), {
  recursive: true,
  filter: (source) => !isLocalArtifactPath(novelToGameRoot, source)
    && !isKnowledgeRootDoc(relative(novelToGameRoot, source).replaceAll("\\", "/"))
});

await cp(videoRecapRoot, resolve(outputRoot, "video-recap"), {
  recursive: true,
  filter: (source) => {
    const bundledPath = relative(videoRecapRoot, source).replaceAll("\\", "/");
    return !isLocalArtifactPath(videoRecapRoot, source)
      && !isKnowledgeRootDoc(bundledPath)
      && !matchesExcludedPrefix(bundledPath, videoRecapBundleExcluded);
  }
});

// The plugin's own package.json declares "type": "module", which would make Node load every
// bundled upstream .js script (require-based checkers such as check-outline-contract.js) as ESM
// and fail. Upstream installs them with no enclosing package type, so give each knowledge root
// a package.json without "type": Node's default resolution then matches the upstream install.
for (const knowledgeRoot of ["oh-story", "drama", "novel-to-game", "video-recap"]) {
  await writeFile(resolve(outputRoot, knowledgeRoot, "package.json"),
    `${JSON.stringify({ private: true, description: "Bundled upstream Skills; no module type so scripts resolve as in an upstream install." }, null, 2)}\n`);
}
// A require-based checker must load as CommonJS from the bundle: it prints its JSON verdict for a
// missing outline file instead of failing to load.
const outlineCheck = spawnSync(process.execPath, [
  resolve(outputRoot, "oh-story/skills/story-long-write/scripts/check-outline-contract.js"), "--json", resolve(outputRoot, "missing-outline.md")
], { encoding: "utf8" });
if (!outlineCheck.stdout.includes("story-long-write.outline-contract")) {
  throw new Error(`Bundled CommonJS checker failed to load: ${outlineCheck.stderr.slice(0, 300)}`);
}

for (const excluded of [
  ...ohStoryBundleExcluded.map((entry) => `oh-story/${entry.replace(/\/$/u, "")}`),
  ...dramaPlatformGlue.map((entry) => `drama/skills/${entry.replace(/\/$/u, "")}`),
  ...videoRecapPlatformGlue.map((entry) => `video-recap/skills/${entry.replace(/\/$/u, "")}`)
]) {
  const present = await access(resolve(outputRoot, excluded)).then(() => true, () => false);
  if (present) throw new Error(`Release bundle retained excluded platform/scraper code: ${excluded}`);
}

const hostBundle = await readFile(hostEntry, "utf8");
for (const forbidden of ["dsh-sdk-jsonrpc", "DeepSeekHarness", "FakeRuntimeAdapter", "NativeDshRuntimeAdapter", "EventSource"]) {
  if (hostBundle.includes(forbidden)) {
    throw new Error(`Native DSH plugin bundle retained forbidden parallel runtime code: ${forbidden}`);
  }
}

const clientEntry = resolve(outputRoot, "client.js");
const clientBundle = await readFile(clientEntry, "utf8");
for (const forbidden of ["react-dom.development", "react.development", "process.env.NODE_ENV"]) {
  if (clientBundle.includes(forbidden)) {
    throw new Error(`Browser bundle retained development runtime code: ${forbidden}`);
  }
}
// The budget is for the script: the stylesheet the registration carries is budgeted on its own. The
// script holds every text of the workbench in Chinese and English, some 1,150 of them, and is 544 KB.
const stylesheetBytes = Buffer.byteLength(jsStringLiteral(minifiedWorkbenchCss.code));
const clientBytes = Buffer.byteLength(clientBundle) - stylesheetBytes;
if (clientBytes > 600_000) {
  throw new Error(`Browser bundle exceeds the 600 KB release budget: ${String(clientBytes)} bytes of script`);
}
if (stylesheetBytes > 200_000) {
  throw new Error(`Workbench stylesheet exceeds the 200 KB release budget: ${String(stylesheetBytes)} bytes`);
}

const manifest = JSON.parse(await readFile(resolve(packageRoot, "package.json"), "utf8")) as PluginManifest & { readonly name: string };
const peerProblems = peerViolations(hostBundle, manifest);
if (peerProblems.length > 0) throw new Error(`Host bundle and peerDependencies disagree:\n${peerProblems.join("\n")}`);

// The banner is hand-written: prove it registers one factory under the package name, then
// materialize it against stub modules to learn exactly which module-table entries it requests.
const registration = evaluateClientRegistration(clientBundle);
if (registration.id !== manifest.name) {
  throw new Error(`Browser bundle registers ${registration.id}, expected the package name ${manifest.name}.`);
}
if (registration.exports.name !== "oh-story" || typeof registration.exports.apply !== "function") {
  throw new Error("Browser bundle factory must export the oh-story client plugin (name and apply).");
}
if (registration.stylesheets.get("workbench.css") !== minifiedWorkbenchCss.code) {
  throw new Error("Browser bundle registration must carry lib/workbench.css as meta().stylesheets[\"workbench.css\"].");
}
async function sourceFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else if (/\.tsx?$/u.test(entry.name)) files.push(await readFile(path, "utf8"));
  }
  return files;
}
const clientProblems = clientViolations(manifest, registration.requests, clientSourcePackages(await sourceFiles(resolve(packageRoot, "src/client"))));
if (clientProblems.length > 0) throw new Error(`Browser bundle and dsh.client disagree:\n${clientProblems.join("\n")}`);

for (const doc of ["video-recap/CHANGELOG.md", "video-recap/README.md", "novel-to-game/README.md"]) {
  if (await access(resolve(outputRoot, doc)).then(() => true, () => false)) throw new Error(`Release bundle retained non-runtime upstream document: ${doc}`);
}

async function directoryBytes(directory: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    total += entry.isDirectory() ? await directoryBytes(path) : (await stat(path)).size;
  }
  return total;
}
const libBytes = await directoryBytes(outputRoot);
if (libBytes > LIB_BYTES_BUDGET) {
  throw new Error(`lib/ exceeds the ${String(LIB_BYTES_BUDGET)}-byte release budget: ${String(libBytes)} bytes. Exclude non-runtime files before raising the budget.`);
}
