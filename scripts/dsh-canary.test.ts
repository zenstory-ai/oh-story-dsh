import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import { canaryLine, canaryVersions, withCanary } from "./dsh-canary.js";
import { applyPluginManifest, engineRange, loadHosts, parseHosts } from "./dsh-hosts.js";

const root = resolve(import.meta.dirname, "..");

test("canary picks undeclared dist-tags newer than the line they would follow", async () => {
  const hosts = await loadHosts(root);
  const declared = Object.fromEntries(hosts.lines.map((line) => [line.id, line.version]));
  // Today's tags: everything is declared or behind its declared minor.
  const next = declared.next ?? declared.default!;
  assert.deepEqual(canaryVersions(hosts, { latest: declared.default!, next, alpha: "0.3.0-alpha.1" }), []);
  const [major, minor] = next.split(".");
  const newestMinor = Math.max(...hosts.lines.map((line) => Number(line.version.split(".")[1])));
  const newerSameMinor = `${major!}.${minor!}.0-rc.99`;
  const newerMinor = `${major!}.${String(newestMinor + 1)}.0-alpha.1`;
  assert.deepEqual(canaryVersions(hosts, { next: newerSameMinor, alpha: newerMinor, latest: declared.default!, beta: "not-a-version" }), [newerSameMinor, newerMinor]);
  assert.deepEqual(canaryVersions(hosts, { old: "0.1.0" }), []);
});

test("a canary line widens engines and peers the way a declared line would", async () => {
  const hosts = await loadHosts(root);
  const line = canaryLine(hosts, "0.3.0-rc.2");
  assert.equal(line.range, ">=0.3.0-rc.2 <0.3.1-0");
  assert.equal(line.id, "canary");
  // The widened file still passes the declared-line validation.
  const widened = parseHosts(JSON.parse(JSON.stringify(withCanary(hosts, "0.3.0-rc.2"))));
  const manifest = applyPluginManifest({ name: "@oh-story/dsh", devDependencies: {} }, widened) as { engines: { dsh: string }; peerDependencies: Record<string, string> };
  assert.equal(manifest.engines.dsh, `${engineRange(hosts)} || >=0.3.0-rc.2 <0.3.1-0`);
  for (const name of hosts.peers.dsh) assert.match(manifest.peerDependencies[name] ?? "", />=0\.3\.0-rc\.2 <0\.3\.1-0/u);
  assert.throws(() => canaryLine(hosts, "next"), /exact/u);
});
