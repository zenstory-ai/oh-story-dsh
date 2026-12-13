/**
 * Packaged DSH Web smoke: pack the plugin, install the DSH line under test into a temporary home,
 * and run the scenarios in `native-dsh-smoke/scenarios` against `dsh web` with a local DeepSeek.
 * Every scenario runs even after an earlier one fails; failures are reported together at the end,
 * each with its trace, screenshots and console log under the artifacts directory.
 *
 * `tsx scripts/native-dsh-smoke.ts [version]` — an explicit version wins, so `test:dsh:alpha` and
 * `test:dsh:next` always test the line they name.
 */
import { join } from "node:path";

import { defaultLine, loadHosts } from "./dsh-hosts.js";
import { ONBOARDING_OVERLAY } from "../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { dramaSessionTitle, repositoryRoot } from "./native-dsh-smoke/fixtures.js";
import { assertScenariosPassed, playwrightScopes, runScenarios, type ScenarioResult } from "./native-dsh-smoke/harness.js";
import { EXTERNAL_CAPTURE_AFTER, SCENARIOS } from "./native-dsh-smoke/scenarios/index.js";
import { createWorld } from "./native-dsh-smoke/world.js";

const dshVersion = process.argv[2] ?? process.env.DSH_TEST_VERSION ?? defaultLine(await loadHosts(repositoryRoot)).version;
const artifacts = process.env.OH_STORY_SMOKE_ARTIFACTS ?? join(repositoryRoot, "test-results", "native-dsh-smoke", dshVersion);
const apiKey = process.env.DEEPSEEK_API_KEY;
const redact = (value: string): string => apiKey === undefined || apiKey === "" ? value : value.replaceAll(apiKey, "[REDACTED]");

const world = await createWorld(dshVersion);
try {
  const externalCapture = process.env.OH_STORY_EXTERNAL_CAPTURE === "1";
  const cut = SCENARIOS.findIndex((scenario) => scenario.name === EXTERNAL_CAPTURE_AFTER) + 1;
  const results: ScenarioResult[] = await runScenarios(externalCapture ? SCENARIOS.slice(0, cut) : SCENARIOS, {
    world,
    artifacts,
    redact,
    afterEach: () => { world.mock?.releaseAll(); },
    scopes: playwrightScopes({ browser: world.browser, tokenUrl: world.tokenUrl, onboardingOverlay: ONBOARDING_OVERLAY })
  });
  if (externalCapture) {
    assertScenariosPassed(results);
    const sessions = await world.sessions();
    process.stdout.write(`OH_STORY_CAPTURE_READY ${JSON.stringify({ origin: world.origin, dshTokenUrl: world.tokenUrl, dramaWorkspaceTitle: sessions.dramaWorkspace.title, dramaSessionTitle })}\n`);
    await new Promise<void>((accept) => {
      process.once("SIGINT", () => { accept(); });
      process.once("SIGTERM", () => { accept(); });
    });
  }
  const summary = {
    ok: results.every((result) => result.status === "passed" || result.status === "not-applicable"),
    dshVersion,
    provider: world.useRealDeepSeek ? "deepseek-official" : "local-fixture",
    scenarios: Object.fromEntries(results.map((result) => [result.name, result.status]))
  };
  process.stdout.write(`${JSON.stringify(summary)}\n`);
  try { assertScenariosPassed(results); }
  catch (error) {
    // eslint-disable-next-line preserve-caught-error -- The original cause may contain credentials; retain only redacted diagnostics.
    throw new Error(`${redact(error instanceof Error ? error.message : String(error))}\nMock requests: ${JSON.stringify(world.mock?.requests ?? [])}\nDSH logs:\n${redact(world.logs.join("").slice(-16_000))}`);
  }
} finally {
  await world.dispose();
}
