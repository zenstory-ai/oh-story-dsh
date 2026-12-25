/**
 * README screenshots: boot an isolated DSH Web with the packed plugin, open the showcase projects and
 * write 2x WebP captures of the four workbenches.
 *
 * `pnpm demo:screenshots [name…]` renders every image, or only the named ones. Output goes to
 * `docs/images`, or to OH_STORY_SCREENSHOT_DIR. Needs Chrome, ffmpeg and a novel-to-game checkout
 * beside this repository (NOVEL_TO_GAME_UPSTREAM_DIR overrides it).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { chromium, type BrowserContext, type Frame, type Page } from "@playwright/test";

import { ONBOARDING_OVERLAY } from "../packages/dsh-plugin/src/client/dsh-dom-contract.js";
import { defaultLine, loadHosts } from "./dsh-hosts.js";
import { rpc } from "./native-dsh-helpers.js";
import { prepareSession } from "./native-dsh-smoke/api.js";
import { openFolder, selectFile, selectSession, selectWorkbenchMode, settleLayout } from "./native-dsh-smoke/browser.js";
import { chapterPath, repositoryRoot, storyProjectName } from "./native-dsh-smoke/fixtures.js";
import { createWorld, type SmokeWorld, type Workspace } from "./native-dsh-smoke/world.js";
import { showcaseUpstream } from "./readme-showcase/artwork.js";
import { CHATS, type Workbench } from "./readme-showcase/chats.js";
import { battleSave, showcaseName, writeShowcaseProjects } from "./readme-showcase/projects.js";

const VIEWPORT = { width: 1_440, height: 900 } as const;
const QUALITY = 88;
const MODE = { story: "小说", drama: "短剧", game: "游戏", video: "视频" } as const;
/** Where the recap player stops: the duel with 牛魔王, a scene the drama does not show. */
const RECAP_SECONDS = 26;

interface Shot {
  readonly workbench: Workbench;
  /** Whether DSH's conversation shows beside the workbench. */
  readonly chat: boolean;
  /** Bring the open workbench to the state the image shows. */
  readonly prepare: (page: Page) => Promise<void>;
}

const productionTab = async (page: Page, name: string): Promise<void> => {
  await page.getByRole("tab", { name, exact: true }).click();
};

const SHOTS: Readonly<Record<string, Shot>> = {
  "story-workbench": { workbench: "story", chat: true, prepare: openChapter },
  "drama-workbench": { workbench: "drama", chat: false, prepare: async (page) => {
    await productionTab(page, "概况");
    await page.locator(".oh-drama-overview video").first().waitFor({ state: "visible" });
    await seek(page, ".oh-drama-overview video", 23);
  } },
  "drama-shots": { workbench: "drama", chat: false, prepare: (page) => productionTab(page, "分镜") },
  "drama-canvas": { workbench: "drama", chat: false, prepare: frameCanvas },
  "game-workbench": { workbench: "game", chat: true, prepare: startBattle },
  "video-workbench": { workbench: "video", chat: false, prepare: async (page) => {
    await page.locator(".oh-video-studio video").first().waitFor({ state: "visible" });
    await seek(page, ".oh-video-studio video", RECAP_SECONDS);
  } }
};

async function openChapter(page: Page): Promise<void> {
  const chapter = page.locator(`button[data-file-path=${JSON.stringify(chapterPath)}]`);
  if (!await chapter.isVisible()) await openFolder(page, "正文");
  await selectFile(page, chapterPath);
  await page.getByRole("article", { name: `${chapterPath} 渲染预览` }).waitFor({ state: "visible", timeout: 10_000 });
}

/** Zoom the canvas until its columns span the stage, then bring the top row into view. */
async function frameCanvas(page: Page): Promise<void> {
  await productionTab(page, "画布");
  const canvas = page.locator(".oh-story-canvas-viewport");
  await canvas.locator("article").first().waitFor({ state: "visible" });
  await page.getByRole("button", { name: "适应", exact: true }).click();
  const spread = (): Promise<{ readonly top: number; readonly width: number }> => canvas.locator("article").evaluateAll((cards) => {
    const boxes = cards.map((card) => card.getBoundingClientRect());
    return { top: Math.min(...boxes.map((box) => box.top)), width: Math.max(...boxes.map((box) => box.right)) - Math.min(...boxes.map((box) => box.left)) };
  });
  const stage = await canvas.boundingBox();
  if (stage === null) throw new Error("The canvas has no box.");
  for (let before = await spread(), step = 0; step < 12; step += 1) {
    await page.getByRole("button", { name: /^放大/u }).click();
    const after = await spread();
    if (after.width * (after.width / before.width) > stage.width - 32) break;
    before = after;
  }
  const { top } = await spread();
  const [x, y] = [stage.x + 6, stage.y + 10];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + stage.y + 48 - top, { steps: 4 });
  await page.mouse.up();
}

/** Continue the seeded save and play up to the first command of the 牛魔王 battle. */
async function startBattle(page: Page): Promise<void> {
  const frame = async (): Promise<Frame> => {
    await page.waitForFunction(() => document.querySelector("iframe[src*='/oh-story/game-preview/']") !== null, undefined, { timeout: 20_000 });
    const found = page.frames().find((candidate) => candidate.url().includes("/oh-story/game-preview/"));
    if (found === undefined) throw new Error("The game preview did not load.");
    return found;
  };
  const game = await frame();
  await game.locator('[data-act="continue"]').click({ timeout: 30_000 });
  await game.locator('[data-quest="main"]').click({ timeout: 30_000 });
  await game.locator('[data-ui="battle"][data-phase="command"] [data-ui="commands"][data-armed="1"]').waitFor({ state: "visible", timeout: 60_000 });
}

/** Pause a player on `seconds` and wait for that frame, so no poster or spinner is captured. */
async function seek(page: Page, selector: string, seconds: number): Promise<void> {
  await page.locator(selector).first().evaluate(async (element, time) => {
    const video = element as HTMLVideoElement;
    video.pause();
    if (video.readyState < 1) await new Promise((accept) => { video.addEventListener("loadedmetadata", accept, { once: true }); });
    const sought = new Promise((accept) => { video.addEventListener("seeked", accept, { once: true }); });
    video.currentTime = time;
    await sought;
  }, seconds);
}

/** Players preload metadata only and show a spinner over it; have them fetch the frames too. */
async function loadVisibleVideos(page: Page): Promise<void> {
  await page.locator("video:visible").evaluateAll((videos) => {
    for (const video of videos as HTMLVideoElement[]) {
      if (video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) continue;
      const time = video.currentTime;
      video.preload = "auto";
      video.load();
      video.currentTime = time;
    }
  });
}

/** Every visible picture is decoded and every visible video can paint a frame. */
async function mediaReady(page: Page): Promise<void> {
  // Inline callbacks only: tsx rewrites named functions to call a helper the page does not have.
  await page.waitForFunction(() => [...document.querySelectorAll("img, video")].every((element) => {
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) return true;
    return element instanceof HTMLVideoElement ? element.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA && !element.seeking : (element as HTMLImageElement).complete && (element as HTMLImageElement).naturalWidth > 0;
  }), undefined, { timeout: 30_000 });
}

/** The one toggle every workbench has for DSH's conversation, found by its state rather than its label. */
async function showChat(page: Page, open: boolean): Promise<void> {
  const toggle = page.locator('button[class*="chat-toggle"][aria-expanded]:visible').first();
  if (await toggle.getAttribute("aria-expanded") !== String(open)) await toggle.click();
}

async function collapseSidebar(page: Page): Promise<void> {
  const collapse = page.getByRole("button", { name: /^(?:Collapse sidebar|收起侧边栏)$/u }).first();
  if (!await collapse.isVisible()) return;
  await collapse.click();
  await page.getByRole("button", { name: /^(?:Open sidebar|打开侧边栏)$/u }).first().waitFor({ state: "visible", timeout: 10_000 });
}

/** DSH's preview notice appears once per home; its settings arrive after the page loads. */
async function acceptNotice(page: Page, tokenUrl: string): Promise<void> {
  await page.goto(tokenUrl, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^(?:Continue|继续)$/u }).click({ timeout: 20_000 });
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 10_000 });
}

async function capture(context: BrowserContext, page: Page, output: string): Promise<number> {
  await page.mouse.move(VIEWPORT.width / 2, 4);
  await page.evaluate(async () => {
    if (document.activeElement instanceof HTMLElement && document.activeElement.tagName !== "IFRAME") document.activeElement.blur();
    await document.fonts.ready;
  });
  await settleLayout(page);
  await loadVisibleVideos(page);
  await mediaReady(page);
  // Hover fades and the spinner Chrome's own video controls wind down have no event to wait for.
  await page.waitForTimeout(await page.locator("video:visible").count() > 0 ? 2_500 : 600);
  const session = await context.newCDPSession(page);
  const { data } = await session.send("Page.captureScreenshot", { format: "webp", quality: QUALITY });
  await session.detach();
  const image = Buffer.from(data, "base64");
  await writeFile(output, image);
  return image.byteLength;
}

async function createSessions(world: SmokeWorld, roots: { readonly story: string; readonly showcase: string }, workbenches: ReadonlySet<Workbench>): Promise<ReadonlyMap<Workbench, Workspace>> {
  const workspace = async (path: string): Promise<Workspace> =>
    (await rpc<{ readonly workspace: Workspace }>(world.origin, "workspace/create", { request: { path } })).workspace;
  const story = await workspace(roots.story);
  const showcase = await workspace(roots.showcase);
  const homes = new Map<Workbench, Workspace>();
  await Promise.all([...workbenches].map(async (workbench) => {
    const home = workbench === "story" ? story : showcase;
    homes.set(workbench, home);
    const { sessionId } = await rpc<{ readonly sessionId: string }>(world.origin, "session/create", { request: { workspaceId: home.workspaceId } });
    await prepareSession(world.origin, world.dshVersion, sessionId, CHATS[workbench].prompt, CHATS[workbench].title, world.turnTimeout);
  }));
  return homes;
}

const requested = process.argv.slice(2);
const unknown = requested.filter((name) => !(name in SHOTS));
if (unknown.length > 0) throw new Error(`Unknown image: ${unknown.join(", ")}. Choose from ${Object.keys(SHOTS).join(", ")}.`);
const targets = Object.entries(SHOTS).filter(([name]) => requested.length === 0 || requested.includes(name));
const outputDirectory = resolve(process.env.OH_STORY_SCREENSHOT_DIR ?? join(repositoryRoot, "docs", "images"));
const example = await showcaseUpstream(repositoryRoot);
const started = Date.now();
const log = (message: string): void => { process.stderr.write(`[${String(Math.round((Date.now() - started) / 1_000))}s] ${message}\n`); };

await mkdir(outputDirectory, { recursive: true });
log("Packing the plugin and starting DSH Web");
const world = await createWorld(defaultLine(await loadHosts(repositoryRoot)).version, { replies: Object.values(CHATS) });
// The game runs on its own origin; keeping it in the page's process is what gives it the 2x scale too.
const browser = await chromium.launch({ channel: process.env.DSH_SMOKE_BROWSER_CHANNEL ?? "chrome", args: ["--disable-site-isolation-trials"] });
try {
  const roots = { story: join(world.temporaryRoot, "showcase", storyProjectName), showcase: join(world.temporaryRoot, "showcase", showcaseName) };
  log("Composing the showcase projects");
  await writeShowcaseProjects(world.browser, example, roots, join(world.temporaryRoot, "showcase-media"));
  const homes = await createSessions(world, roots, new Set(targets.map(([, shot]) => shot.workbench)));
  // DSH and the game follow the browser: Chinese copy, light theme.
  const context = await browser.newContext({ viewport: { ...VIEWPORT }, deviceScaleFactor: 2, locale: "zh-CN", colorScheme: "light" });
  await context.addInitScript((save) => {
    if (!location.pathname.includes("/oh-story/game-preview/")) return;
    localStorage.setItem("xiyou-fan.save", save);
    localStorage.setItem("xiyou-fan.settings", JSON.stringify({ mute: true, speed: 2 }));
  }, await battleSave(example));
  const welcome = await context.newPage();
  await acceptNotice(welcome, world.tokenUrl);
  await welcome.close();
  for (const [name, shot] of targets) {
    log(name);
    const page = await context.newPage();
    try {
      await page.goto(world.tokenUrl, { waitUntil: "networkidle" });
      await page.waitForFunction((overlay) => document.querySelector(overlay) === null && document.querySelector('[role="treeitem"]') !== null, ONBOARDING_OVERLAY, { timeout: 30_000 });
      await selectSession(page, (homes.get(shot.workbench) as Workspace).title, CHATS[shot.workbench].title);
      await collapseSidebar(page);
      await selectWorkbenchMode(page, MODE[shot.workbench]);
      await showChat(page, shot.chat);
      await shot.prepare(page);
      const bytes = await capture(context, page, join(outputDirectory, `${name}.webp`));
      process.stdout.write(`${join(outputDirectory, `${name}.webp`)} ${String(Math.round(bytes / 1_024))} KB\n`);
    } catch (error) {
      const evidence = join(outputDirectory, `${name}.failed.png`);
      await page.screenshot({ path: evidence }).catch(() => undefined);
      throw new Error(`Capturing ${name} failed; see ${basename(evidence)} in ${outputDirectory}.`, { cause: error });
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await world.dispose();
}
