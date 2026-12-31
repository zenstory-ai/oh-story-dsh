import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import {
  applyCi,
  applyCompatManifest,
  applyPluginManifest,
  applyRootScripts,
  applyWorkspace,
  compatManifestPath,
  compatSentence,
  engineRange,
  loadHosts,
  nodeMinimums,
  parseHosts,
  proseViolations,
  SITES,
  syncHosts,
  type HostsFile
} from "./dsh-hosts.js";

const root = resolve(import.meta.dirname, "..");

const twoLines: HostsFile = parseHosts({
  lines: [
    { id: "default", version: "0.3.0", range: ">=0.3.0 <0.3.1-0", node: ">=24.9.0", npmTag: "latest", script: "test:dsh", ciLabel: "current" },
    { id: "next", version: "0.4.0-rc.1", range: ">=0.4.0-rc.1 <0.4.1-0", node: "^24.22.3 || >=26.13.1", script: "test:dsh:next", ciLabel: "0.4.0-rc.1" }
  ],
  legacyPlugin: "0.1.33",
  legacySince: "0.2.2",
  dev: { cordis: "4.2.0", schemastery: "3.20.0" },
  peers: { dsh: ["@deepseek-ai/dsh-fs"], pinned: { "@deepseek-ai/schemastery": "^3.20.0" } }
});
const oneLine: HostsFile = parseHosts({ ...twoLines, lines: [twoLines.lines[0]], legacyPlugin: "0.1.34" });

test("the repository's generated sites match dsh-hosts.json", async () => {
  assert.deepEqual(await syncHosts(root, false), []);
});

test("the declared host lines cover the smoke-tested 0.4.0-rc.2 and 0.4.1-alpha.1", async () => {
  const hosts = await loadHosts(root);
  assert.equal(engineRange(hosts), ">=0.4.0-rc.2 <0.4.1-0 || >=0.4.1-alpha.1 <0.4.2-0");
  assert.equal(hosts.legacyPlugin, "0.2.1");
  assert.equal(hosts.legacySince, "0.3.0-rc.4");
  const manifest = JSON.parse(await readFile(join(root, "packages/dsh-plugin/package.json"), "utf8")) as { engines: { dsh: string } };
  assert.equal(manifest.engines.dsh, engineRange(hosts));
});

test("a line's range must start at its tested version", () => {
  assert.throws(() => parseHosts({
    ...twoLines,
    lines: [twoLines.lines[0], { ...twoLines.lines[1], range: ">=0.4.0-alpha.1 <0.4.1-0" }]
  }), /range must be ">=0\.4\.0-rc\.1/u);
  assert.throws(() => parseHosts({ ...twoLines, lines: [twoLines.lines[1]] }), /first line must be `default`/u);
  assert.throws(() => parseHosts({ ...twoLines, legacyPlugin: "0.1.34-rc.1" }), /legacyPlugin/u);
  assert.throws(() => parseHosts({ ...twoLines, legacySince: ">=0.2.2" }), /legacySince/u);
});

test("the plugin manifest gets one engines range, value-import peers only, and default-line dev pins", () => {
  const manifest = applyPluginManifest({
    engines: { node: ">=24.0.0", dsh: "stale" },
    peerDependencies: { "@deepseek-ai/dsh-agent": "stale", react: "^18" },
    devDependencies: { "@deepseek-ai/dsh-agent": "0.2.2-rc.5", "@deepseek-ai/cordis": "4.1.0", react: "18.3.1" }
  }, twoLines);
  assert.deepEqual(manifest.engines, { node: ">=24.0.0", dsh: ">=0.3.0 <0.3.1-0 || >=0.4.0-rc.1 <0.4.1-0" });
  assert.deepEqual(manifest.peerDependencies, {
    "@deepseek-ai/dsh-fs": ">=0.3.0 <0.3.1-0 || >=0.4.0-rc.1 <0.4.1-0",
    "@deepseek-ai/schemastery": "^3.20.0"
  });
  assert.deepEqual(manifest.devDependencies, {
    "@deepseek-ai/cordis": "4.2.0",
    "@deepseek-ai/dsh-agent": "0.3.0",
    "@deepseek-ai/dsh-fs": "0.3.0",
    "@deepseek-ai/schemastery": "3.20.0",
    react: "18.3.1"
  });
});

test("smoke scripts follow the lines and stale line scripts disappear", () => {
  const manifest = applyRootScripts({
    scripts: {
      "test:dsh": "x", "test:dsh:native": "x", "test:dsh:real": "keep", "test:dsh:alpha": "stale", "verify:release": "x"
    }
  }, twoLines);
  assert.deepEqual(manifest.scripts, {
    "test:dsh": "pnpm test:dsh:native",
    "test:dsh:native": "tsx scripts/native-dsh-smoke.ts",
    "test:dsh:real": "keep",
    "verify:release": "pnpm verify && pnpm test:dsh && pnpm test:dsh:next",
    "test:dsh:next": "tsx scripts/native-dsh-smoke.ts 0.4.0-rc.1"
  });
});

test("CI matrix rows are generated between markers, and missing markers are drift", () => {
  const ci = "    include:\n          # dsh-hosts:begin smoke-matrix\n          - label: old\n            script: test:dsh:old\n          # dsh-hosts:end\n";
  assert.equal(applyCi(ci, twoLines), "    include:\n          # dsh-hosts:begin smoke-matrix\n          - label: current\n            script: test:dsh\n          - label: 0.4.0-rc.1\n            script: test:dsh:next\n          # dsh-hosts:end\n");
  assert.throws(() => applyCi("include:\n", twoLines), /missing generated block markers/u);
});

test("workspace overrides and release-age exclusions pin the default line", () => {
  const yaml = "overrides:\n  '@deepseek-ai/dsh-agent': 0.2.2-rc.5\n  '@deepseek-ai/cordis-plugin-loader': 1.1.0\nminimumReleaseAgeExclude:\n  - '@deepseek-ai/dsh-agent@0.2.2-rc.5'\n  - '@deepseek-ai/cordis@4.1.0'\n  - '@deepseek-ai/schemastery@3.19.0'\n";
  assert.equal(applyWorkspace(yaml, twoLines), "overrides:\n  '@deepseek-ai/dsh-agent': 0.3.0\n  '@deepseek-ai/cordis-plugin-loader': 1.1.0\nminimumReleaseAgeExclude:\n  - '@deepseek-ai/dsh-agent@0.3.0'\n  - '@deepseek-ai/cordis@4.2.0'\n  - '@deepseek-ai/schemastery@3.20.0'\n");
});

test("README compatibility sentences render every range and the Node requirement", () => {
  assert.deepEqual(nodeMinimums(">=24.9.0"), ["24.9+"]);
  assert.deepEqual(nodeMinimums("^24.22.3 || >=26.13.1"), ["24.22.3+", "26.13.1+"]);
  assert.equal(compatSentence("readme-en", twoLines),
    "Use the **same DSH version** for both `plugin add` and `web` (`>=0.3.0 <0.3.1-0` and `>=0.4.0-rc.1 <0.4.1-0` are supported; update both commands together if you run `0.4.0-rc.1`; `0.4.0-rc.1` needs Node.js 24.22.3+ or 26.13.1+. On DSH `>=0.2.2 <0.3.0`, pin `@oh-story/dsh@0.1.33` or upgrade DSH; anything older must upgrade).");
  assert.match(compatSentence("readme-zh", twoLines), /支持 `>=0\.3\.0 <0\.3\.1-0` 与 `>=0\.4\.0-rc\.1 <0\.4\.1-0`/u);
  assert.match(compatSentence("plugin-zh", twoLines), /兼容范围 `>=0\.3\.0 <0\.3\.1-0 \|\| >=0\.4\.0-rc\.1 <0\.4\.1-0`/u);
});

test("a single declared line renders without a trial clause and names the legacy plugin", () => {
  assert.equal(compatSentence("readme-en", oneLine),
    "Use the **same DSH version** for both `plugin add` and `web` (`>=0.3.0 <0.3.1-0` is supported. On DSH `>=0.2.2 <0.3.0`, pin `@oh-story/dsh@0.1.34` or upgrade DSH; anything older must upgrade).");
  assert.equal(compatSentence("readme-zh", oneLine),
    "安装和启动请保持同一个 DSH 版本（支持 `>=0.3.0 <0.3.1-0`；DSH `>=0.2.2 <0.3.0` 请使用插件 `0.1.34` 或升级 DSH，更早的 DSH 需要升级）。");
  assert.equal(compatSentence("plugin-zh", oneLine),
    "安装和启动请保持同一个 DSH 版本。默认配套 `0.3.0`（兼容范围 `>=0.3.0 <0.3.1-0`；DSH `>=0.2.2 <0.3.0` 请固定插件 `0.1.34`，更早的 DSH 需要升级）。");
});

test("hand-written prose may only name declared lines, and READMEs install the default line", () => {
  const text = "默认 `0.3.0` 与 `0.4.0-rc.1`；旧版 `<0.3.0`。\nnpx @deepseek-ai/dsh@0.4.0-rc.1 web\n试用 `0.2.3-alpha.3`\n<!-- dsh-hosts:begin readme-zh -->\n`0.1.0-rc.1`\n<!-- dsh-hosts:end -->\n";
  assert.deepEqual(proseViolations("README.md", text, twoLines, true), [
    "README.md: DSH 0.2.3-alpha.3 is not a declared host line",
    "README.md: install command pins @deepseek-ai/dsh@0.4.0-rc.1, expected the default line 0.3.0"
  ]);
  assert.deepEqual(proseViolations("docs/RELEASING.md", "npx @deepseek-ai/dsh@0.4.0-rc.1 web\n", twoLines, false), []);
});

test("check mode reports drift and write mode repairs every generated site", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "dsh-hosts-"));
  try {
    const hosts = await loadHosts(root);
    const compat = hosts.lines.slice(1).map(compatManifestPath);
    for (const path of ["dsh-hosts.json", "docs/RELEASING.md", "DESIGN.md", ...SITES.map((site) => site.path), ...compat]) {
      await cp(join(root, path), join(scratch, path), { recursive: true });
    }
    const pluginManifest = join(scratch, "packages/dsh-plugin/package.json");
    const manifest = JSON.parse(await readFile(pluginManifest, "utf8")) as { engines: { dsh: string } };
    manifest.engines.dsh = ">=0.2.3-alpha.3 <0.2.4-0";
    await writeFile(pluginManifest, `${JSON.stringify(manifest, null, 2)}\n`);
    assert.deepEqual(await syncHosts(scratch, false), ["packages/dsh-plugin/package.json drifted from dsh-hosts.json (run pnpm hosts:write)"]);
    assert.deepEqual(await syncHosts(scratch, true), []);
    assert.deepEqual(await syncHosts(scratch, false), []);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("each non-default line's type-check project pins the plugin's DSH dev packages to that line", () => {
  const plugin = { devDependencies: { "@deepseek-ai/dsh-tools": "0.3.0", "@deepseek-ai/dsh-settings": "0.3.0", "@deepseek-ai/cordis": "4.2.0", react: "18.3.1" } };
  const compat = applyCompatManifest({
    name: "stale",
    private: true,
    devDependencies: { "@deepseek-ai/dsh-tools": "0.3.0", "@deepseek-ai/dsh-removed": "0.3.0", "@deepseek-ai/cordis": "4.3.0", "@types/react": "18.3.28" }
  }, twoLines.lines[1]!, plugin);
  assert.deepEqual(compat, {
    name: "oh-story-dsh-typecheck-next",
    private: true,
    devDependencies: {
      "@deepseek-ai/cordis": "4.3.0",
      "@deepseek-ai/dsh-settings": "0.4.0-rc.1",
      "@deepseek-ai/dsh-tools": "0.4.0-rc.1",
      "@types/react": "18.3.28"
    }
  });
});

test("check mode reports a missing type-check project and one for an undeclared line", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "dsh-hosts-compat-"));
  try {
    const hosts = await loadHosts(root);
    for (const path of ["dsh-hosts.json", "docs/RELEASING.md", "DESIGN.md", ...SITES.map((site) => site.path), ...hosts.lines.slice(1).map(compatManifestPath)]) {
      await cp(join(root, path), join(scratch, path), { recursive: true });
    }
    // Declare one more line without its project, and leave a project for a line nobody declares.
    const extra = { ...twoLines.lines[1]!, id: "extra", script: "test:dsh:extra", ciLabel: "extra" };
    await writeFile(join(scratch, "dsh-hosts.json"), `${JSON.stringify({ ...hosts, lines: [...hosts.lines, extra] }, null, 2)}\n`);
    await mkdir(join(scratch, "compat/hosts/retired"), { recursive: true });
    assert.deepEqual((await syncHosts(scratch, true)).map((problem) => problem.split(" ").slice(0, 2).join(" ")), [
      `${compatManifestPath(extra)} is`,
      "compat/hosts/retired types"
    ]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
