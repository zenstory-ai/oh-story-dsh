/**
 * The world every scenario shares: one temporary DSH home with the packed plugin installed, the
 * fixture projects, the local DeepSeek, a running `dsh web`, one browser, and the fixture Sessions.
 */
import { spawnSync, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "@playwright/test";

import {
  installDsh,
  isolateFirstUseWorkspace,
  rpc,
  runPnpm,
  startDshWeb,
  stopDshProcess
} from "../native-dsh-helpers.js";
import { prepareSession, turnTimeout } from "./api.js";
import {
  dramaProjectName,
  dramaPrompt,
  dramaSessionTitle,
  gamePrompt,
  gameSessionTitle,
  plainProjectName,
  plainPrompt,
  plainSessionTitle,
  repositoryRoot,
  storyProjectName,
  storyPrompt,
  storySessionTitle,
  videoPrompt,
  videoSessionTitle,
  writeProjectFixtures
} from "./fixtures.js";
import { capturingDemo } from "./browser.js";
import { startMockDeepSeek, type MockDeepSeek, type MockDeepSeekOptions } from "./mock-deepseek.js";

export interface Workspace {
  readonly workspaceId: string;
  readonly title: string;
}

export interface FixtureSessions {
  readonly storyWorkspace: Workspace;
  readonly dramaWorkspace: Workspace;
  readonly plainWorkspace: Workspace;
  readonly storySession: string;
  readonly gameSession: string;
  /** Only demo capture gives Video Studio its own conversation; the smoke reaches it from the game Session. */
  readonly videoSession: string | undefined;
  readonly dramaSession: string;
  readonly plainSession: string;
}

export interface SmokeWorld {
  readonly dshVersion: string;
  readonly useRealDeepSeek: boolean;
  readonly origin: string;
  readonly tokenUrl: string;
  readonly temporaryRoot: string;
  readonly dshHome: string;
  /** The isolated `~/.agents` (DSH_AGENTS_HOME) whose `skills/` DSH's preset layer reads. */
  readonly agentsHome: string;
  readonly storyRoot: string;
  readonly dramaRoot: string;
  readonly plainRoot: string;
  readonly archivePath: string;
  readonly mock: MockDeepSeek | undefined;
  readonly browser: Browser;
  readonly browserChannel: string;
  readonly logs: readonly string[];
  /** Per-turn timeout: minutes with the real provider, seconds with the fixture. */
  readonly turnTimeout: number;
  /**
   * The fixture workspaces and their prepared Sessions, created once on first use. The first-run
   * scenario asks for them only after it has seen DSH without any; later scenarios get the same ones.
   */
  sessions(): Promise<FixtureSessions>;
  dispose(): Promise<void>;
}

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv): void {
  const result = spawnSync(command, args, { cwd: repositoryRoot, env, encoding: "utf8", stdio: "pipe" });
  if (result.status !== 0) throw new Error(`Command failed: ${command} ${args.join(" ")}\n${result.error?.message ?? ""}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`);
}

async function packedArchive(packDirectory: string): Promise<string> {
  const provided = process.env.OH_STORY_PACKED_TARBALL;
  if (provided !== undefined && provided !== "") return provided;
  runPnpm(repositoryRoot, ["--filter", "@oh-story/dsh", "pack", "--pack-destination", packDirectory]);
  const tarball = (await readdir(packDirectory)).find((entry) => entry.endsWith(".tgz"));
  if (tarball === undefined) throw new Error("Plugin pack did not create a tarball.");
  return join(packDirectory, tarball);
}

export async function createWorld(dshVersion: string, mockOptions: MockDeepSeekOptions = {}): Promise<SmokeWorld> {
  const useRealDeepSeek = process.env.OH_STORY_DEMO_USE_REAL_DEEPSEEK === "1";
  const browserChannel = process.env.DSH_SMOKE_BROWSER_CHANNEL ?? (process.platform === "win32" ? "msedge" : "chrome");
  // DSH's Linux sandbox mounts an empty /tmp, which would hide a DSH installed there from its own `run_code` child.
  const temporaryBase = process.platform === "linux" ? join(homedir(), ".cache") : tmpdir();
  await mkdir(temporaryBase, { recursive: true });
  const temporaryRoot = await mkdtemp(join(temporaryBase, "oh-story-native-dsh-smoke-"));
  const dshHome = join(temporaryRoot, "home");
  const agentsHome = join(temporaryRoot, "agents");
  const projectsRoot = join(temporaryRoot, "projects");
  const storyRoot = join(projectsRoot, storyProjectName);
  const dramaRoot = join(projectsRoot, dramaProjectName);
  const plainRoot = join(projectsRoot, plainProjectName);
  const logs: string[] = [];
  let mock: MockDeepSeek | undefined;
  let child: ChildProcess | undefined;
  let browser: Browser | undefined;
  const dispose = async (): Promise<void> => {
    if (browser !== undefined) await browser.close();
    if (child !== undefined) await stopDshProcess(child);
    if (mock !== undefined) await mock.close();
    await rm(temporaryRoot, { recursive: true, force: true });
  };
  try {
    await writeProjectFixtures({ storyRoot, dramaRoot, plainRoot });
    // The user-level Skill root exists from the start, so DSH watches it and sees a copy added later.
    await mkdir(join(agentsHome, "skills"), { recursive: true });
    const archivePath = await packedArchive(join(temporaryRoot, "pack"));
    const dshBin = await installDsh(repositoryRoot, join(temporaryRoot, "dsh"), dshVersion);
    const realApiKey = useRealDeepSeek ? process.env.DEEPSEEK_API_KEY : undefined;
    if (useRealDeepSeek && realApiKey === undefined) throw new Error("Real demo capture requires DEEPSEEK_API_KEY.");
    if (!useRealDeepSeek) mock = await startMockDeepSeek(mockOptions);
    const env = {
      ...process.env,
      COREPACK_ENABLE_PROJECT_SPEC: "0",
      DSH_HOME: dshHome,
      // DSH also loads Skills from ~/.agents/skills and prefers them over a plugin's. An author who
      // installed Oh Story for another agent would otherwise satisfy (or break) the catalog checks;
      // the shadowed-skill scenario writes a copy here on purpose.
      DSH_AGENTS_HOME: agentsHome,
      DSH_TELEMETRY_DISABLED: "1",
      DEEPSEEK_API_KEY: realApiKey ?? "oh-story-local-fixture",
      // DSH 0.1.7 talks to DeepSeek's Anthropic-compatible Messages root, not the API root.
      DEEPSEEK_BASE_URL: mock?.baseURL ?? "https://api.deepseek.com/anthropic"
    };
    run(process.execPath, [dshBin, "plugin", "--profile", "web", "add", archivePath], env);
    await isolateFirstUseWorkspace(dshHome, join(temporaryRoot, "documents"));
    const dsh = await startDshWeb(dshBin, repositoryRoot, env, logs);
    child = dsh.child;
    browser = await chromium.launch({ channel: browserChannel, headless: true });
    const origin = dsh.origin;
    const timeout = turnTimeout(useRealDeepSeek);
    let sessions: Promise<FixtureSessions> | undefined;
    const createSessions = async (): Promise<FixtureSessions> => {
      const createWorkspace = async (path: string): Promise<Workspace> =>
        (await rpc<{ readonly workspace: Workspace }>(origin, "workspace/create", { request: { path } })).workspace;
      const createSession = async (workspace: Workspace): Promise<string> =>
        (await rpc<{ readonly sessionId: string }>(origin, "session/create", { request: { workspaceId: workspace.workspaceId } })).sessionId;
      const storyWorkspace = await createWorkspace(storyRoot);
      const dramaWorkspace = await createWorkspace(dramaRoot);
      const plainWorkspace = await createWorkspace(plainRoot);
      const storySession = await createSession(storyWorkspace);
      const gameSession = await createSession(storyWorkspace);
      // The Video Studio demo needs its own conversation beside the preview. The correctness pass
      // reaches the same workbench from the game Session.
      const videoSession = capturingDemo ? await createSession(storyWorkspace) : undefined;
      const dramaSession = await createSession(dramaWorkspace);
      const plainSession = await createSession(plainWorkspace);
      await prepareSession(origin, dshVersion, storySession, storyPrompt, storySessionTitle, timeout);
      await prepareSession(origin, dshVersion, gameSession, gamePrompt, gameSessionTitle, timeout);
      if (videoSession !== undefined) await prepareSession(origin, dshVersion, videoSession, videoPrompt, videoSessionTitle, timeout);
      await prepareSession(origin, dshVersion, dramaSession, dramaPrompt, dramaSessionTitle, timeout);
      await prepareSession(origin, dshVersion, plainSession, plainPrompt, plainSessionTitle, timeout);
      return { storyWorkspace, dramaWorkspace, plainWorkspace, storySession, gameSession, videoSession, dramaSession, plainSession };
    };
    return {
      dshVersion,
      useRealDeepSeek,
      origin,
      tokenUrl: dsh.tokenUrl,
      temporaryRoot,
      dshHome,
      agentsHome,
      storyRoot,
      dramaRoot,
      plainRoot,
      archivePath,
      mock,
      browser,
      browserChannel,
      logs,
      turnTimeout: timeout,
      sessions() {
        sessions ??= createSessions();
        return sessions;
      },
      dispose
    };
  } catch (error) {
    // The cause is not attached: it may carry the real API key. These diagnostics are redacted.
    const apiKey = process.env.DEEPSEEK_API_KEY;
    const redact = (value: string): string => apiKey === undefined || apiKey === "" ? value : value.replaceAll(apiKey, "[REDACTED]");
    const failure = new Error(redact(`Smoke setup failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\nDSH logs:\n${logs.join("").slice(-8_000)}`));
    await dispose();
    throw failure;
  }
}

/** The local DeepSeek, for assertions that script the model; a real-provider run never reaches them. */
export function fixtureModel(world: SmokeWorld): MockDeepSeek {
  if (world.mock === undefined) throw new Error("This assertion scripts the model and needs the local DeepSeek fixture.");
  return world.mock;
}
