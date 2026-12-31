import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import {
  bundleValueImports,
  clientSourcePackages,
  clientViolations,
  evaluateClientRegistration,
  peerViolations,
  type PluginManifest
} from "./dsh-packaging.js";

const root = resolve(import.meta.dirname, "..");
/** Fixture specifiers are assembled so the DSH boundary scan does not mistake them for real imports. */
const ds = (name: string): string => `@deepseek-ai/${name}`;

test("value imports ignore type-only and node: imports", () => {
  const bundle = [
    `import z from "${ds("schemastery")}";`,
    `import { defineTool } from "${ds("dsh-tools")}";`,
    `import {\n  BUNDLED_SKILL_RANK\n} from "${ds("dsh-skill")}";`,
    `import type { Context } from "${ds("cordis")}";`,
    'import { readFile } from "node:fs/promises";',
    `export { x } from "${ds("dsh-fs/sub")}";`,
    `const lazy = () => import("${ds("dsh-llm")}");`
  ].join("\n");
  assert.deepEqual([...bundleValueImports(bundle)].sort(), [
    "@deepseek-ai/dsh-fs", "@deepseek-ai/dsh-llm", "@deepseek-ai/dsh-skill", "@deepseek-ai/dsh-tools", "@deepseek-ai/schemastery"
  ]);
});

test("a declared peer the Host bundle never value-imports fails, and so does an undeclared import", () => {
  const manifest: PluginManifest = { peerDependencies: { "@deepseek-ai/dsh-tools": "*", "@deepseek-ai/dsh-agent": "*", react: "*" } };
  assert.deepEqual(peerViolations(`import { defineTool } from "${ds("dsh-tools")}";\nimport { FsError } from "${ds("dsh-fs")}";\n`, manifest), [
    "peer @deepseek-ai/dsh-agent is never value-imported by lib/index.js; move it to devDependencies",
    "peer react is never value-imported by lib/index.js; move it to devDependencies",
    "lib/index.js value-imports @deepseek-ai/dsh-fs, which is not a declared peer"
  ]);
  assert.deepEqual(peerViolations(`import { defineTool } from "${ds("dsh-tools")}";\n`, { peerDependencies: { "@deepseek-ai/dsh-tools": "*" } }), []);
});

test("client inject must name exactly the non-baseline DSH packages the client source uses", () => {
  const sources = [
    `import type { Context } from "${ds("cordis")}";\nimport { defineStore } from "${ds("dsh-client-store")}";`,
    `import type { ChatProps } from "${ds("dsh-client-ui-chat/client")}";\ndeclare module "${ds("dsh-client-ui-slots")}" {}`
  ];
  const used = clientSourcePackages(sources);
  assert.deepEqual([...used].sort(), ["@deepseek-ai/cordis", "@deepseek-ai/dsh-client-store", "@deepseek-ai/dsh-client-ui-chat", "@deepseek-ai/dsh-client-ui-slots"]);
  const requests = new Set(["react", "@deepseek-ai/dsh-client-store"]);
  assert.deepEqual(clientViolations({ dsh: { client: { inject: ["@deepseek-ai/dsh-client-ui-chat"] } } }, requests, used), []);
  assert.deepEqual(clientViolations({ dsh: { client: { inject: ["@deepseek-ai/dsh-client-store", "@deepseek-ai/dsh-client-ui-layout"] } } }, requests, used), [
    "client source uses @deepseek-ai/dsh-client-ui-chat, missing from dsh.client.inject",
    "dsh.client.inject lists @deepseek-ai/dsh-client-store, which the client source never uses (a baseline module, not a client row)",
    "dsh.client.inject lists @deepseek-ai/dsh-client-ui-layout, which the client source never uses"
  ]);
});

test("a non-baseline module request needs dsh.client.external", () => {
  const requests = new Set(["react", "@deepseek-ai/dsh-client-ui-chat/client"]);
  assert.deepEqual(clientViolations({}, requests, new Set()), [
    "lib/client.js requires @deepseek-ai/dsh-client-ui-chat/client, which is neither a DSH baseline module nor in dsh.client.external"
  ]);
  assert.deepEqual(clientViolations({ dsh: { client: { external: ["@deepseek-ai/dsh-client-ui-chat/client"] } } }, requests, new Set()), []);
});

const banner = 'window.__ModuleLoader__.load({id:"@oh-story/dsh",factory:(require)=>{var module={exports:{}};var exports=module.exports;';
const footer = ";return module.exports;}});";

test("the hand-written banner registers one factory whose requests are recorded", () => {
  const body = 'var React=require("react");var store=require("@deepseek-ai/dsh-client-store");React.createContext(null);store.defineStore({});exports.name="oh-story";exports.apply=function(){};';
  const registration = evaluateClientRegistration(`${banner}${body}${footer}`);
  assert.equal(registration.id, "@oh-story/dsh");
  assert.deepEqual([...registration.requests].sort(), ["@deepseek-ai/dsh-client-store", "react"]);
  assert.equal(registration.exports.name, "oh-story");
});

test("meta stylesheets are produced the way DSH 0.2.3-alpha.4+ renderers read them", () => {
  const withMeta = 'window.__ModuleLoader__.load({id:"@oh-story/dsh",meta:()=>({stylesheets:{"workbench.css":{text:()=>".a{color:red}"}}}),factory:(require)=>{var module={exports:{}};var exports=module.exports;';
  const registration = evaluateClientRegistration(`${withMeta}exports.name="oh-story";${footer}`);
  assert.deepEqual([...registration.stylesheets], [["workbench.css", ".a{color:red}"]]);
  assert.equal(evaluateClientRegistration(`${banner}${footer}`).stylesheets.size, 0);
  assert.throws(() => evaluateClientRegistration('window.__ModuleLoader__.load({id:"@oh-story/dsh",meta:()=>({stylesheets:{"x.css":{}}}),factory:()=>({})});'), /no text producer/u);
});

test("a bundle that skips or doubles the registration fails", () => {
  assert.throws(() => evaluateClientRegistration('var registered=false;'), /registered 0 modules/u);
  assert.throws(() => evaluateClientRegistration(`${banner}${footer}${banner}${footer}`), /registered 2 modules/u);
  assert.throws(() => evaluateClientRegistration('window.__ModuleLoader__.load({id:"@oh-story/dsh"});'), /must register \{ id: string, factory/u);
});

test("the plugin manifest declares only value-imported peers and a consistent client inject", async () => {
  const manifest = JSON.parse(await readFile(resolve(root, "packages/dsh-plugin/package.json"), "utf8")) as PluginManifest & { devDependencies: Record<string, string> };
  const peers = Object.keys(manifest.peerDependencies ?? {}).sort();
  assert.deepEqual(peers, [
    "@deepseek-ai/dsh-fs", "@deepseek-ai/dsh-home-paths", "@deepseek-ai/dsh-llm", "@deepseek-ai/dsh-scope", "@deepseek-ai/dsh-session",
    "@deepseek-ai/dsh-skill", "@deepseek-ai/dsh-subagent", "@deepseek-ai/dsh-subprocess", "@deepseek-ai/dsh-system-prompt",
    "@deepseek-ai/dsh-tools",
    "@deepseek-ai/schemastery"
  ]);
  for (const peer of peers) assert.ok(manifest.devDependencies[peer], `${peer} is mirrored in devDependencies`);
  assert.ok(!(manifest.dsh?.client?.inject ?? []).includes("@deepseek-ai/dsh-client-store"));
});
