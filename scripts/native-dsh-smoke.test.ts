import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { compareVersions, dshAtLeast, dshInstallWorkspace, inactiveDshEntries, parseDshWebEntry } from "./native-dsh-helpers.js";
import {
  DSH_CONSOLE_TRIPWIRE,
  apiScenario,
  assertScenariosPassed,
  browserScenario,
  createConsoleTripwire,
  runScenarios,
  type BrowserScope,
  type ScopeFactory
} from "./native-dsh-smoke/harness.js";
import { agentMutationPrompt } from "./native-dsh-smoke/fixtures.js";
import { messagesText, startMockDeepSeek } from "./native-dsh-smoke/mock-deepseek.js";

test("parseDshWebEntry reads the port DSH bound for --port 0 from its signed entry line", () => {
  assert.equal(parseDshWebEntry("booting…\n"), undefined);
  const entry = parseDshWebEntry("[i] ready\ndsh web: http://127.0.0.1:53817/?token=abc_DEF-1.2\nmore\n");
  assert.deepEqual(entry, { origin: "http://127.0.0.1:53817", tokenUrl: "http://127.0.0.1:53817/?token=abc_DEF-1.2" });
});

test("inactiveDshEntries reads which DSH plugins did not start, without the stack", () => {
  assert.deepEqual(inactiveDshEntries("dsh web: http://127.0.0.1:53817/?token=abc\n"), []);
  assert.deepEqual(inactiveDshEntries(`dsh: warning: 2 entries did not activate
approval (@deepseek-ai/dsh-user-approval): FiberError: fiber is pending: missing systemPrompt
    at file:///home/runner/dsh/node_modules/@deepseek-ai/cordis/lib/index.js:910:80
permission (@deepseek-ai/dsh-permission-presets): pending (waiting for service: approval)
dsh web: http://127.0.0.1:38925/?token=abc
`), [
    "approval (@deepseek-ai/dsh-user-approval): FiberError: fiber is pending: missing systemPrompt",
    "permission (@deepseek-ai/dsh-permission-presets): pending (waiting for service: approval)"
  ]);
});

test("version boundaries order prereleases numerically and put a release after its prereleases", () => {
  assert.ok(compareVersions("0.2.3-alpha.4", "0.2.3-alpha.10") < 0);
  assert.ok(compareVersions("0.2.2-rc.5", "0.2.2") < 0);
  assert.ok(compareVersions("0.3.0-alpha.1", "0.3.0-rc.1") < 0);
  assert.equal(compareVersions("0.3.0-rc.1", "0.3.0-rc.1"), 0);
  // The meta-stylesheet branch used to test `startsWith("0.2.2-")`, which a 0.2.2 release would miss.
  assert.equal(dshAtLeast("0.2.2", "0.2.3-alpha.4"), false);
  assert.equal(dshAtLeast("0.2.2-rc.5", "0.2.3-alpha.4"), false);
  assert.equal(dshAtLeast("0.2.3-alpha.4", "0.2.3-alpha.4"), true);
  assert.equal(dshAtLeast("0.3.0-rc.1", "0.2.3-alpha.4"), true);
});

test("the temporary DSH install keeps pnpm's release cooldown and exempts only DeepSeek Harness", () => {
  const workspace = dshInstallWorkspace("0.4.0-rc.2");
  assert.doesNotMatch(workspace, /minimumReleaseAge:/u);
  assert.match(workspace, /minimumReleaseAgeExclude:\n {2}- '@deepseek-ai\/\*'\n/u);
  assert.doesNotMatch(workspace, /overrides:/u);
  // This DSH's own ranges accept the later alpha.2 family, which breaks its approval plugin.
  const alpha = dshInstallWorkspace("0.4.1-alpha.1");
  assert.match(alpha, /\noverrides:\n {2}'@deepseek-ai\/cordis': 4\.3\.1-alpha\.1\n/u);
  assert.match(alpha, /\n {2}'@deepseek-ai\/cordis-plugin-loader': 1\.3\.1-alpha\.1\n/u);
});

test("the console tripwire is DSH's own and fails a scenario at the first warning", async () => {
  for (const text of ["web boot: warning: 1 entries did not activate", "Connection lost; reconnecting", "gap repair requested", "discontinuous sequence"]) {
    assert.match(text, DSH_CONSOLE_TRIPWIRE);
  }
  assert.doesNotMatch("ResizeObserver loop completed with undelivered notifications.", DSH_CONSOLE_TRIPWIRE);
  const tripwire = createConsoleTripwire("story");
  tripwire.observeConsole("[vite] connected");
  tripwire.assertClean();
  // An intentional reload forgives the connection loss it causes, and nothing else.
  await tripwire.acknowledgeReload(async () => { tripwire.observeConsole("connection lost"); });
  tripwire.assertClean();
  const failed = tripwire.acknowledgeReload(async () => { tripwire.observeConsole("web boot: warning: 1 entries did not activate"); });
  await failed;
  await assert.rejects(tripwire.tripped, /DSH console tripwire in story: web boot: warning: 1 entries did not activate/u);
  assert.throws(() => { tripwire.assertClean(); }, /web boot: warning/u);
});

function fakeScopes(onScope: (scope: BrowserScope) => void = () => undefined): { readonly factory: ScopeFactory; readonly finished: { scenario: string; failed: boolean }[] } {
  const finished: { scenario: string; failed: boolean }[] = [];
  const factory: ScopeFactory = async (scenario) => {
    const tripwire = createConsoleTripwire(scenario);
    const scope = {
      tripwire,
      pages: [],
      newPage: () => Promise.reject(new Error("no browser in unit tests")),
      open: () => Promise.reject(new Error("no browser in unit tests")),
      reload: () => Promise.resolve()
    } as unknown as BrowserScope;
    onScope(scope);
    return { scope, finish: async (failed) => { finished.push({ scenario, failed }); } };
  };
  return { factory, finished };
}

test("a failing scenario is reported by name, keeps its artifacts, and the scenarios after it still run", async () => {
  const artifacts = await mkdtemp(join(tmpdir(), "oh-story-smoke-harness-"));
  try {
    const ran: string[] = [];
    const { factory, finished } = fakeScopes();
    const results = await runScenarios([
      apiScenario("routes", async () => { ran.push("routes"); }),
      browserScenario("story", async () => { ran.push("story"); throw new Error("editor lost the draft"); }),
      browserScenario("game", async () => { ran.push("game"); }),
      apiScenario("drama", async () => { ran.push("drama"); }, { dependsOn: ["story"] }),
      apiScenario("real-only", async () => { ran.push("real-only"); }, { appliesTo: () => "needs the real provider" }),
      apiScenario("after-skip", async () => { ran.push("after-skip"); }, { dependsOn: ["real-only"] })
    ], { world: {}, artifacts, scopes: factory, log: () => undefined });
    assert.deepEqual(ran, ["routes", "story", "game", "after-skip"]);
    assert.deepEqual(results.map((result) => [result.name, result.status]), [
      ["routes", "passed"], ["story", "failed"], ["game", "passed"], ["drama", "blocked"], ["real-only", "not-applicable"], ["after-skip", "passed"]
    ]);
    assert.deepEqual(finished, [{ scenario: "story", failed: true }, { scenario: "game", failed: false }]);
    assert.match(await readFile(join(artifacts, "story", "error.txt"), "utf8"), /editor lost the draft/u);
    assert.throws(() => { assertScenariosPassed(results); }, (error: Error) =>
      /2 of 6 smoke scenarios did not pass/u.test(error.message)
      && /- story \(failed\): Error: editor lost the draft/u.test(error.message)
      && /- drama \(blocked\): Blocked: dependency story did not pass\./u.test(error.message));
  } finally {
    await rm(artifacts, { recursive: true, force: true });
  }
});

test("a scenario that fails while a model Turn is held still releases it before the next scenario", async () => {
  const artifacts = await mkdtemp(join(tmpdir(), "oh-story-smoke-harness-"));
  const mock = await startMockDeepSeek();
  try {
    const { factory } = fakeScopes();
    let heldDuringNext: boolean | undefined;
    const results = await runScenarios([
      apiScenario("story", async () => {
        mock.hold("write");
        throw new Error("draft assertion failed with the write held");
      }),
      apiScenario("shadowed-skill", async () => {
        const stream = await fetch(`${mock.baseURL}/v1/messages`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ stream: true, messages: [{ role: "user", content: agentMutationPrompt }] }),
          // A write still held from the failed scenario would park this request; fail instead of hanging.
          signal: AbortSignal.timeout(10_000)
        });
        await stream.text();
        heldDuringNext = false;
      })
    ], { world: {}, artifacts, scopes: factory, log: () => undefined, afterEach: () => { mock.releaseAll(); } });
    assert.deepEqual(results.map((result) => [result.name, result.status]), [["story", "failed"], ["shadowed-skill", "passed"]]);
    assert.equal(heldDuringNext, false);
  } finally {
    await mock.close();
    await rm(artifacts, { recursive: true, force: true });
  }
});

test("a tripwire warning ends a hung browser scenario at once with the warning text", async () => {
  const artifacts = await mkdtemp(join(tmpdir(), "oh-story-smoke-harness-"));
  try {
    let tripwireScope: BrowserScope | undefined;
    const { factory } = fakeScopes((scope) => { tripwireScope = scope; });
    const started = Date.now();
    const results = await runScenarios([
      browserScenario("first-run", async () => {
        tripwireScope?.tripwire.observeConsole("web boot: warning: 1 entries did not activate (@oh-story/dsh)");
        await new Promise(() => undefined);
      })
    ], { world: {}, artifacts, scopes: factory, log: () => undefined, abandonGraceMs: 100 });
    assert.ok(Date.now() - started < 5_000);
    assert.equal(results[0]?.status, "failed");
    assert.match(results[0]?.error ?? "", /DSH console tripwire in first-run: web boot: warning: 1 entries did not activate \(@oh-story\/dsh\)/u);
  } finally {
    await rm(artifacts, { recursive: true, force: true });
  }
});

test("a scenario abandoned to its tripwire finishes its late model calls before shared state is reset", async () => {
  const artifacts = await mkdtemp(join(tmpdir(), "oh-story-smoke-harness-"));
  const mock = await startMockDeepSeek();
  try {
    let tripwireScope: BrowserScope | undefined;
    const { factory } = fakeScopes((scope) => { tripwireScope = scope; });
    let heldDuringNext: boolean | undefined;
    const results = await runScenarios([
      browserScenario("drama", async () => {
        tripwireScope?.tripwire.observeConsole("connection lost");
        // The run lost the race but keeps going: a fixture-model call needs no browser, so it does not fail.
        await new Promise((resolve) => setTimeout(resolve, 200));
        mock.hold("write");
      }),
      apiScenario("shadowed-skill", async () => {
        const stream = await fetch(`${mock.baseURL}/v1/messages`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ stream: true, messages: [{ role: "user", content: agentMutationPrompt }] }),
          signal: AbortSignal.timeout(5_000)
        });
        await stream.text();
        heldDuringNext = false;
      })
    ], { world: {}, artifacts, scopes: factory, log: () => undefined, afterEach: () => { mock.releaseAll(); } });
    assert.deepEqual(results.map((result) => [result.name, result.status]), [["drama", "failed"], ["shadowed-skill", "passed"]]);
    assert.equal(heldDuringNext, false);
  } finally {
    await mock.close();
    await rm(artifacts, { recursive: true, force: true });
  }
});

test("the fixture model holds a production Turn open until the test releases it", async () => {
  const mock = await startMockDeepSeek();
  try {
    mock.hold("production");
    const response = await fetch(`${mock.baseURL}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "/short-drama-produce SHOT-EP001-004" }] })
    });
    assert.equal(response.status, 200);
    await mock.waitForRequests("production", 1);
    await mock.waitForHeld("production");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let received = "";
    while (!received.includes("content_block_delta")) received += decoder.decode((await reader.read()).value, { stream: true });
    assert.doesNotMatch(received, /message_stop/u);
    mock.release("production");
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) received += decoder.decode(chunk.value, { stream: true });
    assert.match(received, /event: message_stop/u);
    assert.deepEqual(mock.requests, ["production"]);
    await assert.rejects(mock.waitForRequests("production", 2, 50), /saw 1 of 2 "production" requests/u);
  } finally {
    await mock.close();
  }
  assert.equal(messagesText(["a"]).at(-1)?.type, "message_stop");
});
