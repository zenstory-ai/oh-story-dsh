/**
 * Runs the packaged smoke as named scenarios. Each browser scenario gets its own browser context,
 * a Playwright trace and DSH's console tripwire; a failing scenario writes its trace, screenshots,
 * console log and error under the artifacts directory, and the scenarios after it still run.
 * The run fails at the end with every failure, each naming its scenario.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "@playwright/test";

/**
 * DSH's own e2e console tripwire, copied from `watchConsole` in `apps/web/tests/scaffold.ts`
 * (dsh-v0.2.2-rc.5:1794, dsh-v0.2.3-alpha.4:1813, dsh-v0.3.0-rc.1:1865). `web boot: warning` is the
 * boot audit's report that a client entry did not activate — for this plugin, the workbench never
 * mounting; the reconnect and gap-repair copy means a dead wire healed itself behind the test.
 */
export const DSH_CONSOLE_TRIPWIRE = /connection lost|gap repair|discontinuous|web boot: warning/iu;

/** DSH's `acknowledgeReloadConnectionLoss` forgives only connection loss during an intentional reload. */
const RELOAD_CONNECTION_LOSS = /connection lost/iu;

export interface ConsoleTripwire {
  /** Warnings that matched {@link DSH_CONSOLE_TRIPWIRE} and were not acknowledged. */
  readonly warnings: readonly string[];
  readonly pageErrors: readonly string[];
  /** Rejects as soon as a warning matches, so the scenario stops at the cause rather than at a later timeout. */
  readonly tripped: Promise<never>;
  observeConsole(text: string): void;
  observePageError(text: string): void;
  /** Run an intentional reload; connection-loss warnings it causes are expected, everything else stays fatal. */
  acknowledgeReload<T>(action: () => Promise<T>): Promise<T>;
  /** Fail when the scenario raised a page error or a tripwire warning. */
  assertClean(): void;
}

export function createConsoleTripwire(scenario: string): ConsoleTripwire {
  const warnings: string[] = [];
  const pageErrors: string[] = [];
  let reloading = 0;
  let trip: (error: Error) => void = () => undefined;
  const tripped = new Promise<never>((_, reject) => { trip = reject; });
  // A scenario that finishes first never awaits this promise.
  tripped.catch(() => undefined);
  return {
    warnings,
    pageErrors,
    tripped,
    observeConsole(text) {
      if (!DSH_CONSOLE_TRIPWIRE.test(text)) return;
      if (reloading > 0 && RELOAD_CONNECTION_LOSS.test(text)) return;
      warnings.push(text);
      trip(new Error(`DSH console tripwire in ${scenario}: ${text}`));
    },
    observePageError(text) {
      pageErrors.push(text);
    },
    async acknowledgeReload(action) {
      reloading += 1;
      try { return await action(); }
      finally { reloading -= 1; }
    },
    assertClean() {
      if (warnings.length > 0) throw new Error(`DSH console tripwire in ${scenario}: ${warnings.join("\n")}`);
      if (pageErrors.length > 0) throw new Error(`Browser module raised errors in ${scenario}: ${pageErrors.join("; ")}`);
    }
  };
}

/** What a browser scenario receives: its own context, tripwired pages and the DSH entry. */
export interface BrowserScope {
  readonly context: BrowserContext;
  readonly tripwire: ConsoleTripwire;
  /** A new page in this context, watched by the tripwire. */
  newPage(): Promise<Page>;
  /** A new page signed in through the DSH entry URL, once DSH has finished its first-run onboarding. */
  open(): Promise<Page>;
  /** Reload `page`, acknowledging the connection loss a reload causes. */
  reload(page: Page): Promise<void>;
  /** The pages this scope opened, for failure screenshots. */
  readonly pages: readonly Page[];
}

export interface Scenario<World> {
  readonly name: string;
  /** Earlier scenarios whose state this one reads; when one failed, this one is reported blocked instead of run. */
  readonly dependsOn?: readonly string[];
  /** Whether the scenario needs a browser; it then receives a fresh {@link BrowserScope}. */
  readonly browser?: boolean;
  /**
   * The DSH lines the scenario applies to. A version-scoped scenario reports `not-applicable` on
   * the others with the reason, instead of passing.
   */
  readonly appliesTo?: (world: World) => string | true;
  run(world: World, scope: BrowserScope | undefined): Promise<void>;
}

export interface ScenarioOptions<World> {
  readonly dependsOn?: readonly string[];
  readonly appliesTo?: (world: World) => string | true;
}

/** A scenario that drives DSH Web in its own browser context. */
export function browserScenario<World>(name: string, run: (world: World, scope: BrowserScope) => Promise<void>, options: ScenarioOptions<World> = {}): Scenario<World> {
  return {
    ...options,
    name,
    browser: true,
    run(world, scope) {
      if (scope === undefined) throw new Error(`${name} needs a browser scope.`);
      return run(world, scope);
    }
  };
}

/** A scenario that talks to DSH and the plugin over HTTP only. */
export function apiScenario<World>(name: string, run: (world: World) => Promise<void>, options: ScenarioOptions<World> = {}): Scenario<World> {
  return { ...options, name, run: (world) => run(world) };
}

export type ScenarioStatus = "passed" | "failed" | "blocked" | "not-applicable";

export interface ScenarioResult {
  readonly name: string;
  readonly status: ScenarioStatus;
  readonly durationMs: number;
  readonly error?: string;
  readonly artifacts?: string;
}

/** One scenario's browser plumbing; {@link playwrightScopes} is the real one, tests pass fakes. */
export interface ScopeHandle {
  readonly scope: BrowserScope;
  /** Stop tracing; on failure keep the trace, screenshots and console log in `directory`. */
  finish(failed: boolean, directory: string): Promise<void>;
}

export type ScopeFactory = (scenario: string) => Promise<ScopeHandle>;

export interface RunOptions<World> {
  readonly world: World;
  /** Where a failing scenario writes `<scenario>/{error.txt,trace.zip,*.png,console.log}`. */
  readonly artifacts: string;
  readonly scopes?: ScopeFactory;
  /** Remove credentials from anything written or reported. */
  readonly redact?: (value: string) => string;
  readonly log?: (line: string) => void;
  /** Runs after every scenario that ran, passed or not, to reset shared state such as held model Turns. */
  readonly afterEach?: () => Promise<void> | void;
  /**
   * How long a browser scenario that lost the race to its tripwire may keep running after its
   * context closed. Its browser calls fail at once, but API and fixture-model calls do not, and one
   * that lands after {@link afterEach} (say a `mock.hold`) would park the next scenario's Turns.
   */
  readonly abandonGraceMs?: number;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.stack ?? error.message : String(error);
}

/** Run every scenario in order; a failure is recorded and the next scenario still runs. */
export async function runScenarios<World>(scenarios: readonly Scenario<World>[], options: RunOptions<World>): Promise<ScenarioResult[]> {
  const redact = options.redact ?? ((value: string) => value);
  const log = options.log ?? ((line: string) => { process.stderr.write(`${line}\n`); });
  const results: ScenarioResult[] = [];
  for (const scenario of scenarios) {
    const started = Date.now();
    const applies = scenario.appliesTo?.(options.world) ?? true;
    if (applies !== true) {
      results.push({ name: scenario.name, status: "not-applicable", durationMs: 0, error: applies });
      log(`[smoke] ${scenario.name}: not applicable (${applies})`);
      continue;
    }
    // A dependency that does not apply to this run leaves nothing for the dependant to read, but it
    // did not fail either; only a failed, blocked or missing one blocks.
    const failedDependency = scenario.dependsOn?.find((name) => {
      const status = results.find((result) => result.name === name)?.status;
      return status !== "passed" && status !== "not-applicable";
    });
    if (failedDependency !== undefined) {
      results.push({ name: scenario.name, status: "blocked", durationMs: 0, error: `Blocked: dependency ${failedDependency} did not pass.` });
      log(`[smoke] ${scenario.name}: blocked by ${failedDependency}`);
      continue;
    }
    log(`[smoke] ${scenario.name}: running`);
    const directory = join(options.artifacts, scenario.name);
    let handle: ScopeHandle | undefined;
    let abandoned: Promise<unknown> | undefined;
    let failure: unknown;
    try {
      if (scenario.browser === true) {
        if (options.scopes === undefined) throw new Error(`${scenario.name} needs a browser, but the run has none.`);
        handle = await options.scopes(scenario.name);
        const running = scenario.run(options.world, handle.scope);
        // When the tripwire wins the race, the abandoned run fails once its context closes.
        running.catch(() => undefined);
        try { await Promise.race([running, handle.scope.tripwire.tripped]); }
        catch (error) {
          abandoned = running;
          throw error;
        }
        handle.scope.tripwire.assertClean();
      } else {
        await scenario.run(options.world, undefined);
      }
    } catch (error) {
      failure = error;
    }
    let artifactError: unknown;
    if (handle !== undefined) {
      try { await handle.finish(failure !== undefined, directory); }
      catch (error) { artifactError = error; }
    }
    // The context is closed now; let the abandoned run reach its end before shared state is reset.
    if (abandoned !== undefined) {
      const graceMs = options.abandonGraceMs ?? 30_000;
      let timer: NodeJS.Timeout | undefined;
      const settled = await Promise.race([
        abandoned.then(() => true, () => true),
        new Promise<false>((resolve) => { timer = setTimeout(() => { resolve(false); }, graceMs); })
      ]);
      clearTimeout(timer);
      if (!settled) log(`[smoke] ${scenario.name}: abandoned run still active after ${String(graceMs)}ms; resetting shared state anyway`);
    }
    // After the artifacts, so screenshots show the state the scenario failed in.
    try { await options.afterEach?.(); }
    catch (error) { failure ??= error; }
    const durationMs = Date.now() - started;
    if (failure === undefined) {
      results.push({ name: scenario.name, status: "passed", durationMs });
      log(`[smoke] ${scenario.name}: passed in ${String(Math.round(durationMs / 1_000))}s`);
      continue;
    }
    const error = redact(describe(failure)) + (artifactError === undefined ? "" : `\n(failure artifacts incomplete: ${redact(describe(artifactError))})`);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "error.txt"), `${error}\n`);
    results.push({ name: scenario.name, status: "failed", durationMs, error, artifacts: directory });
    log(`[smoke] ${scenario.name}: FAILED after ${String(Math.round(durationMs / 1_000))}s — ${error.split("\n", 1)[0] ?? ""}`);
  }
  return results;
}

/** Throw one error naming every scenario that did not pass, or return when all applicable ones passed. */
export function assertScenariosPassed(results: readonly ScenarioResult[]): void {
  const problems = results.filter((result) => result.status === "failed" || result.status === "blocked");
  if (problems.length === 0) return;
  throw new Error([
    `${String(problems.length)} of ${String(results.length)} smoke scenarios did not pass:`,
    ...problems.map((result) => `- ${result.name} (${result.status}): ${result.error ?? ""}${result.artifacts === undefined ? "" : `\n  artifacts: ${result.artifacts}`}`)
  ].join("\n"));
}

export interface PlaywrightScopeOptions {
  readonly browser: Browser;
  readonly tokenUrl: string;
  /** DSH's first-run onboarding overlay; {@link BrowserScope.open} waits until it is gone. */
  readonly onboardingOverlay: string;
}

/**
 * Real browser scopes: a 1440×900 context per scenario with tracing, every page tripwired, and
 * `open()` signing in through the DSH entry URL. DSH keeps onboarding progress in Host settings,
 * so once the first-run scenario has accepted its notice every later page loads straight into the
 * workspace; `open()` waits for that instead of probing for steps that will not come. The browser is
 * Chinese, which DSH follows while no language is set in it, because the scenarios find the workbench's
 * controls by their Chinese labels; `english-ui` sets one and leaves the setting as it was.
 */
export function playwrightScopes(options: PlaywrightScopeOptions): ScopeFactory {
  return async (scenario) => {
    const context = await options.browser.newContext({ viewport: { width: 1_440, height: 900 }, locale: "zh-CN" });
    await context.tracing.start({ name: scenario, screenshots: true, snapshots: true });
    const tripwire = createConsoleTripwire(scenario);
    const consoleLog: string[] = [];
    const pages: Page[] = [];
    const watch = (page: Page): void => {
      pages.push(page);
      page.on("console", (message) => {
        consoleLog.push(`[${new Date().toISOString()}] ${message.type()}: ${message.text()}`);
        tripwire.observeConsole(message.text());
      });
      page.on("pageerror", (error) => {
        consoleLog.push(`[${new Date().toISOString()}] pageerror: ${error.message}`);
        tripwire.observePageError(error.message);
      });
    };
    context.on("page", watch);
    const newPage = (): Promise<Page> => context.newPage();
    const scope: BrowserScope = {
      context,
      tripwire,
      pages,
      newPage,
      async open() {
        const page = await newPage();
        await page.goto(options.tokenUrl, { waitUntil: "networkidle" });
        try {
          await page.waitForFunction((overlay) => document.querySelector(overlay) === null
            && document.querySelector('[role="treeitem"]') !== null, options.onboardingOverlay, { timeout: 30_000 });
        } catch (error) {
          const overlay = await page.locator(options.onboardingOverlay).allInnerTexts().catch(() => []);
          throw new Error(`DSH did not finish loading its workspace (onboarding overlay: ${JSON.stringify(overlay)}).`, { cause: error });
        }
        return page;
      },
      async reload(page) {
        await tripwire.acknowledgeReload(() => page.reload({ waitUntil: "networkidle" }));
      }
    };
    return {
      scope,
      async finish(failed, directory) {
        context.off("page", watch);
        try {
          if (!failed) {
            await context.tracing.stop();
            return;
          }
          await mkdir(directory, { recursive: true });
          for (const [index, page] of pages.entries()) {
            if (page.isClosed()) continue;
            await page.screenshot({ path: join(directory, `page-${String(index + 1)}.png`), timeout: 10_000 }).catch((error: unknown) => {
              consoleLog.push(`screenshot of page ${String(index + 1)} failed: ${String(error)}`);
            });
          }
          await context.tracing.stop({ path: join(directory, "trace.zip") });
          await writeFile(join(directory, "console.log"), `${consoleLog.join("\n")}\n`);
        } finally {
          await context.close();
        }
      }
    };
  };
}
