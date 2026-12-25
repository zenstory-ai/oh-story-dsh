/**
 * Showcase stills for 《三借芭蕉扇》. Nothing drawn here is committed: every picture is composed at run
 * time in the browser from the MIT-licensed art of novel-to-game's `examples/journey-to-the-west`.
 */
import { readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import type { Browser, Page } from "@playwright/test";

/** 16:9 at the background art's native width. */
export const STILL = { width: 1_536, height: 864 } as const;

interface Layer {
  readonly src: string;
  /** Horizontal centre and bottom edge, in percent of the frame. */
  readonly x: number;
  readonly bottom: number;
  /** Height in percent of the frame. */
  readonly height: number;
  readonly flip?: boolean;
  readonly rotate?: number;
  readonly blur?: number;
  readonly opacity?: number;
  /** Width of the contact shadow in percent of the frame; omitted for anything not standing on the ground. */
  readonly shadow?: number;
  /** One cell of a 4×3 effect sheet, counted from the top left. */
  readonly cell?: number;
}

interface Still {
  readonly background: string;
  /** Background zoom and focus point in percent. */
  readonly zoom?: number;
  readonly focus?: readonly [number, number];
  readonly backgroundBlur?: number;
  readonly layers?: readonly Layer[];
  /** CSS background drawn over everything, to bind the figures to the light of the place. */
  readonly light?: string;
}

const VIGNETTE = "radial-gradient(120% 110% at 50% 45%, transparent 55%, rgba(20,12,10,.34) 100%)";
const EMBERS = `linear-gradient(0deg, rgba(190,60,20,.20), transparent 45%), ${VIGNETTE}`;

/** Storyboard keyframes, one per shot of the drama fixture, in shot order. */
const SHOTS: readonly Still[] = [
  { background: "bg/huoyan.jpg", focus: [30, 52], light: EMBERS, layers: [{ src: "title/party.webp", x: 72, bottom: 5, height: 40, shadow: 30 }] },
  { background: "story/offering.webp", zoom: 1.06, focus: [18, 38], light: VIGNETTE },
  { background: "title/far.webp", zoom: 1.35, focus: [78, 40], backgroundBlur: 3, light: VIGNETTE, layers: [
    { src: "stage/sheds.webp", x: 26, bottom: 4, height: 52, blur: 1.6 },
    { src: "units/gaoshao.webp", x: 64, bottom: -34, height: 126 }
  ] },
  { background: "bg/cuiyun.jpg", focus: [50, 62], light: VIGNETTE, layers: [{ src: "units/wukong_away.webp", x: 47, bottom: 9, height: 50, shadow: 12 }] },
  { background: "bg/cuiyun.jpg", zoom: 1.75, focus: [82, 38], backgroundBlur: 2, light: VIGNETTE, layers: [{ src: "units/luosha.webp", x: 46, bottom: -58, height: 158 }] },
  { background: "bg/cuiyun.jpg", zoom: 1.2, focus: [30, 76], light: VIGNETTE, layers: [
    { src: "units/luosha_strike.webp", x: 33, bottom: 12, height: 54, shadow: 28 },
    { src: "units/wukong_windup.webp", x: 74, bottom: 8, height: 68, shadow: 22 }
  ] },
  { background: "bg/cuiyun.jpg", focus: [50, 55], light: `linear-gradient(75deg, transparent 22%, rgba(255,255,255,.3) 42%, transparent 62%), ${VIGNETTE}`, layers: [
    { src: "fx/wind.webp", cell: 6, x: 45, bottom: 22, height: 62, opacity: .9, flip: true },
    { src: "fx/wind.webp", cell: 5, x: 30, bottom: 32, height: 46, opacity: .75, flip: true },
    { src: "units/luosha_cast.webp", x: 73, bottom: 5, height: 88, flip: true, shadow: 24 },
    { src: "units/wukong_hit.webp", x: 17, bottom: 42, height: 46, rotate: -24 }
  ] },
  { background: "bg/xumi.jpg", focus: [50, 70], light: VIGNETTE, layers: [
    { src: "units/lingji.webp", x: 60, bottom: 7, height: 78, shadow: 14 },
    { src: "units/wukong_reach.webp", x: 35, bottom: 6, height: 52, flip: true, shadow: 20 }
  ] },
  { background: "treasure/dingfengdan-v2.jpg", zoom: 1.05, focus: [50, 40], light: VIGNETTE },
  { background: "bg/cuiyun.jpg", zoom: 1.5, focus: [92, 80], backgroundBlur: 1, light: VIGNETTE, layers: [
    { src: "units/luosha_down.webp", x: 46, bottom: 9, height: 66, shadow: 52 }
  ] },
  { background: "story/grip-hold.webp", zoom: 1.02, focus: [50, 40], light: VIGNETTE },
  { background: "bg/huoyan.jpg", zoom: 1.15, focus: [20, 60], light: EMBERS, layers: [
    { src: "stage/blaze.webp", x: 30, bottom: 16, height: 46 },
    { src: "ending/wukong_fan_sweep.webp", x: 64, bottom: 3, height: 78, shadow: 38 }
  ] }
];

const PAPER = "linear-gradient(180deg, #f6efe0, #e6d7bb)";
const sheet = (poses: readonly (readonly [string, number])[]): Still => ({
  background: PAPER,
  layers: poses.map(([src, height], index) => ({ src: `units/${src}.webp`, x: poses.length === 1 ? 50 : 18 + index * (64 / (poses.length - 1)), bottom: 8, height, shadow: 14 }))
});

/** Character, location and prop boards named by 图片提示词.md. */
const ASSETS: Readonly<Record<string, Still>> = {
  "IMG-WUKONG-SHEET": sheet([["wukong_low", 80], ["wukong_cast", 84], ["wukong", 78]]),
  "IMG-LUOSHA-SHEET": sheet([["luosha_home", 82], ["luosha_give", 82], ["luosha", 82]]),
  "IMG-LINGJI-SHEET": sheet([["lingji", 84]]),
  "IMG-GAOSHAO-SHEET": sheet([["gaoshao", 84]]),
  "IMG-HUOYAN-PLATE": { background: "bg/huoyan.jpg", focus: [50, 40] },
  "IMG-CUIYUN-PLATE": { background: "bg/cuiyun.jpg", focus: [50, 40] },
  "IMG-XUMI-PLATE": { background: "bg/xumi.jpg", focus: [50, 40] },
  "IMG-FAN-PROPS": { background: PAPER, layers: [
    { src: "fx/fan_leaf.webp", x: 32, bottom: 9, height: 82 },
    { src: "fx/fan_leaf_bent.webp", x: 68, bottom: 9, height: 82 }
  ] }
};

/** Scenes only the recap's source film has: the second and third borrowing. */
const RECAP: Readonly<Record<string, Still>> = {
  moyun: { background: "bg/moyundong.jpg", focus: [50, 76], light: VIGNETTE, layers: [
    { src: "units/yumian.webp", x: 17, bottom: 14, height: 62, shadow: 14 },
    { src: "units/niumowang.webp", x: 37, bottom: 7, height: 88, shadow: 24 },
    { src: "units/wukong.webp", x: 76, bottom: 7, height: 62, shadow: 20 }
  ] },
  trick: { background: "bg/cuiyun.jpg", zoom: 1.12, focus: [80, 70], light: VIGNETTE, layers: [
    { src: "units/luosha_give.webp", x: 66, bottom: 6, height: 76, flip: true, shadow: 18 },
    { src: "units/niumowang_cast.webp", x: 33, bottom: 5, height: 90, shadow: 26 }
  ] },
  duel: { background: "bg/leiji.jpg", focus: [50, 74], light: `linear-gradient(0deg, rgba(60,40,90,.22), transparent 50%), ${VIGNETTE}`, layers: [
    { src: "units/whitebull_windup.webp", x: 30, bottom: 8, height: 78, shadow: 46 },
    { src: "units/wukong_windup.webp", x: 78, bottom: 7, height: 64, shadow: 22 }
  ] },
  rain: { background: "bg/huoyan-rain.jpg", focus: [30, 40], light: `repeating-linear-gradient(104deg, transparent 0 21px, rgba(225,240,250,.17) 21px 23px), ${VIGNETTE}`, layers: [
    { src: "ending/wukong_fan_raise.webp", x: 66, bottom: 2, height: 95, shadow: 28 }
  ] },
  giveback: { background: "bg/ending-v2.jpg", focus: [70, 40], light: VIGNETTE },
  west: { background: "bg/ending-west.jpg", focus: [50, 40], light: VIGNETTE }
};

export interface Artwork {
  /** Keyframe path per shot, in shot order. */
  readonly shots: readonly string[];
  readonly assets: Readonly<Record<string, string>>;
  /** Extra stills for the recap's source film. */
  readonly recap: Readonly<Record<string, string>>;
}

/** The sibling checkout, resolved the way `assets:sync:game` resolves it. */
export async function showcaseUpstream(repositoryRoot: string): Promise<string> {
  const checkout = process.env.NOVEL_TO_GAME_UPSTREAM_DIR ?? join(repositoryRoot, "..", "novel-to-game");
  const example = join(checkout, "examples", "journey-to-the-west");
  const found = await stat(join(example, "build", "app", "assets")).then((entry) => entry.isDirectory(), () => false);
  if (!found) {
    throw new Error(`NovelToGame example not found: ${example}. The showcase artwork comes from https://github.com/zenstory-ai/novel-to-game; clone it beside this repository or set NOVEL_TO_GAME_UPSTREAM_DIR.`);
  }
  return example;
}

const ART_ORIGIN = "http://showcase-art.invalid/";
const isArt = (background: string): boolean => /\.(?:jpg|webp)$/u.test(background);

function layerHtml(layer: Layer): string {
  const transform = `translateX(-50%) rotate(${String(layer.rotate ?? 0)}deg) scaleX(${layer.flip === true ? "-1" : "1"})`;
  const box = `position:absolute;left:${String(layer.x)}%;bottom:${String(layer.bottom)}%;height:${String(layer.height)}%;opacity:${String(layer.opacity ?? 1)};transform:${transform};filter:blur(${String(layer.blur ?? 0)}px)`;
  const shadow = layer.shadow === undefined ? "" : `<i style="position:absolute;left:${String(layer.x)}%;bottom:${String(layer.bottom - 0.6)}%;width:${String(layer.shadow)}%;height:5%;transform:translateX(-50%);background:radial-gradient(closest-side,rgba(24,14,20,.55),transparent);filter:blur(5px)"></i>`;
  if (layer.cell === undefined) return `${shadow}<img src="${ART_ORIGIN}${layer.src}" style="${box}">`;
  const column = layer.cell % 4;
  const row = Math.floor(layer.cell / 4);
  return `${shadow}<i style="${box};aspect-ratio:1;background:url(${ART_ORIGIN}${layer.src}) ${String(column * 100 / 3)}% ${String(row * 50)}%/400% 300%"></i>`;
}

function stillHtml(still: Still): string {
  const [x, y] = still.focus ?? [50, 50];
  const background = isArt(still.background)
    ? `<img src="${ART_ORIGIN}${still.background}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:${String(x)}% ${String(y)}%;transform:scale(${String(still.zoom ?? 1)});transform-origin:${String(x)}% ${String(y)}%;filter:blur(${String(still.backgroundBlur ?? 0)}px)">`
    : `<i style="position:absolute;inset:0;background:${still.background}"></i>`;
  const light = still.light === undefined ? "" : `<i style="position:absolute;inset:0;background:${still.light}"></i>`;
  return `<!doctype html><body style="margin:0;background:#000;overflow:hidden;position:relative;width:${String(STILL.width)}px;height:${String(STILL.height)}px">${background}${(still.layers ?? []).map(layerHtml).join("")}${light}`;
}

/** A page that serves the example's art under {@link ART_ORIGIN} and reports a missing file by name. */
async function artPage(browser: Browser, example: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { ...STILL } });
  await page.route(`${ART_ORIGIN}**`, async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    const contentType = extname(path) === ".webp" ? "image/webp" : "image/jpeg";
    await route.fulfill({ body: await readFile(join(example, "build", "app", "assets", path)), contentType });
  });
  return page;
}

async function renderStill(page: Page, still: Still, output: string): Promise<void> {
  await page.setContent(stillHtml(still), { waitUntil: "load" });
  const broken = await page.evaluate(() => [...document.images].filter((image) => image.naturalWidth === 0).map((image) => image.src));
  if (broken.length > 0) throw new Error(`Showcase artwork is missing upstream: ${broken.join(", ")}`);
  await page.screenshot({ path: output, type: "jpeg", quality: 88 });
}

/** Compose every still the showcase projects need into `directory`. */
export async function renderArtwork(browser: Browser, example: string, directory: string): Promise<Artwork> {
  const page = await artPage(browser, example);
  try {
    const shots: string[] = [];
    for (const [index, still] of SHOTS.entries()) {
      const output = join(directory, `shot-${String(index + 1).padStart(2, "0")}.jpg`);
      await renderStill(page, still, output);
      shots.push(output);
    }
    const renderAll = async (stills: Readonly<Record<string, Still>>): Promise<Record<string, string>> => {
      const paths: Record<string, string> = {};
      for (const [name, still] of Object.entries(stills)) {
        const output = join(directory, `${name}.jpg`);
        await renderStill(page, still, output);
        paths[name] = output;
      }
      return paths;
    };
    return { shots, assets: await renderAll(ASSETS), recap: await renderAll(RECAP) };
  } finally {
    await page.close();
  }
}
