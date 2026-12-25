/** The two workspaces the README screenshots open: the novel fixture, and 《三借芭蕉扇》 as drama, game and recap. */
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser } from "@playwright/test";

import { parseCutList } from "../../packages/dsh-plugin/src/client/drama-production.js";
import { repositoryRoot, storyFixture } from "../native-dsh-smoke/fixtures.js";
import { renderArtwork, type Artwork } from "./artwork.js";
import { captionFilm, cutSource, joinClips, parseSrt, renderShots, type Camera, type FilmShot, type SourceSpan } from "./films.js";

export const showcaseName = "三借芭蕉扇";
export const recapId = "san-jie-ba-jiao-shan";
export const gameId = "journey-to-the-west";
const FIXTURES = join(repositoryRoot, "scripts", "demo-fixtures", "showcase");
const EPISODE = join("剧集", "EP001");

export interface ShowcaseRoots {
  readonly story: string;
  readonly showcase: string;
}

const CAMERAS: readonly Camera[] = ["in", "right", "out", "left"];
const cameraAt = (index: number): Camera => CAMERAS[index % CAMERAS.length] as Camera;

/** Shots that also have a generated clip; the cut list sources exactly these from video. */
const SHOT_CLIPS: ReadonlySet<number> = new Set([6, 7, 12]);

async function writeDrama(browser: Browser, artwork: Artwork, root: string, scratch: string): Promise<void> {
  await cp(join(FIXTURES, "drama", showcaseName), root, { recursive: true });
  const results = join(root, EPISODE, "制作成果");
  const cutPath = join(root, EPISODE, "剪辑单.md");
  const cutList = parseCutList(cutPath, await readFile(cutPath, "utf8"));
  if (cutList === undefined || cutList.cuts.length !== artwork.shots.length) throw new Error("The showcase cut list does not match the storyboard artwork.");
  const clips = await renderShots(cutList.cuts.map((cut, index) => ({ still: artwork.shots[index] as string, seconds: cut.durationSeconds, camera: cameraAt(index) })), scratch, "drama");
  await Promise.all([
    ...artwork.shots.map(async (still, index) => {
      const id = `SHOT-EP001-${String(index + 1).padStart(3, "0")}`;
      await mkdir(join(results, id), { recursive: true });
      await cp(still, join(results, id, `${id}.jpg`));
      if (SHOT_CLIPS.has(index + 1)) await cp(clips[index] as string, join(results, id, `${id}.mp4`));
    }),
    ...Object.entries(artwork.assets).map(async ([id, still]) => {
      await mkdir(join(results, id), { recursive: true });
      await cp(still, join(results, id, `${id}.jpg`));
    })
  ]);
  const assembled = join(scratch, "drama.mp4");
  await joinClips(clips, assembled);
  await mkdir(join(results, "成片"), { recursive: true });
  await captionFilm(browser, assembled, cutList.cuts.flatMap((cut) => cut.subtitles.map((line) => ({ start: line.startSeconds, end: line.endSeconds, text: line.text }))), join(results, "成片", "成片.mp4"));
}

/** The recap's source film, in order: which still, for how long. `clip_plan.json` cuts against this clock. */
function recapSource(artwork: Artwork): FilmShot[] {
  const shot = (number: number): string => artwork.shots[number - 1] as string;
  const scene = (name: string): string => {
    const still = artwork.recap[name];
    if (still === undefined) throw new Error(`Unknown recap scene ${name}.`);
    return still;
  };
  const film: readonly (readonly [string, number])[] = [
    [shot(1), 8], [shot(2), 4], [shot(4), 3], [shot(6), 3], [shot(7), 7], [shot(8), 5.5], [shot(12), 7.5],
    [scene("moyun"), 7], [scene("trick"), 8], [scene("duel"), 9], [scene("rain"), 4.5], [scene("giveback"), 4.5], [scene("west"), 5]
  ];
  return film.map(([still, seconds], index) => ({ still, seconds, camera: cameraAt(index) }));
}

async function writeRecap(browser: Browser, artwork: Artwork, root: string, scratch: string): Promise<void> {
  const project = join(root, "video-recaps", recapId);
  await cp(join(FIXTURES, "video", showcaseName), project, { recursive: true });
  const json = async (path: string): Promise<unknown> => JSON.parse(await readFile(join(project, path), "utf8")) as unknown;
  // The manifests name the files the way the pipeline would; building to those names keeps them honest.
  const { source_video: sourceVideo } = await json("work/recap_run_manifest.json") as { readonly source_video: string };
  const { final_output: finalOutput } = await json("work/assembly_manifest.json") as { readonly final_output: string };
  const { clips } = await json("work/clip_plan_validated.json") as { readonly clips: readonly { readonly source_start: number; readonly source_end: number }[] };
  await Promise.all(["sources", "outputs"].map((directory) => mkdir(join(project, directory), { recursive: true })));
  const source = join(project, "sources", basename(sourceVideo));
  const edited = join(project, "work", "edited_source.mp4");
  await joinClips(await renderShots(recapSource(artwork), scratch, "recap"), source);
  await cutSource(source, clips.map((clip): SourceSpan => ({ start: clip.source_start, end: clip.source_end })), edited);
  await captionFilm(browser, edited, parseSrt(await readFile(join(project, "work", "subtitles.srt"), "utf8")), join(project, "outputs", basename(finalOutput)));
}

/** The example's playable build and design documents, without its tests, evidence and source art. */
async function writeGame(example: string, root: string): Promise<void> {
  const target = join(root, "game-adaptations", gameId);
  await mkdir(join(target, "build"), { recursive: true });
  const skipped = new Set([".omc", "test", ".vercelignore", "vercel.json"]);
  await Promise.all([
    ...["analysis", "concepts", "design"].map((directory) => cp(join(example, directory), join(target, directory), { recursive: true })),
    cp(join(example, "build", "app"), join(target, "build", "app"), { recursive: true, filter: (path) => !skipped.has(basename(path)) }),
    cp(join(example, "build", "BUILD_BRIEF.md"), join(target, "build", "BUILD_BRIEF.md")),
    readFile(join(example, "PRODUCT_BRIEF.md"), "utf8").then((brief) => writeFile(join(target, "PRODUCT_BRIEF.md"), brief.replace(/^#[^\n]*/u, `# PRODUCT_BRIEF · ${showcaseName}`)))
  ]);
}

/** Write both workspaces. Media is rendered into `scratch` first. */
export async function writeShowcaseProjects(browser: Browser, example: string, roots: ShowcaseRoots, scratch: string): Promise<void> {
  await Promise.all([roots.showcase, scratch].map((directory) => mkdir(directory, { recursive: true })));
  const artwork = await renderArtwork(browser, example, scratch);
  await Promise.all([
    cp(storyFixture, roots.story, { recursive: true }),
    writeDrama(browser, artwork, roots.showcase, scratch),
    writeRecap(browser, artwork, roots.showcase, scratch),
    writeGame(example, roots.showcase)
  ]);
}

/**
 * A save just before the last fight with 牛魔王, built with the game's own campaign rules so it stays
 * valid when they change. Returned as the JSON the game reads from `localStorage`.
 */
export async function battleSave(example: string): Promise<string> {
  interface Campaign { stage: string; flags: Record<string, unknown>; attempts: Record<string, number>; world: object }
  const rules = await import(pathToFileURL(join(example, "build", "app", "js", "rules", "campaign.js")).href) as {
    newCampaign(seed: number): Campaign;
    storyLevelUp(campaign: Campaign): unknown;
    readonly story: { gotTrueFan(campaign: Campaign): void; trickDone(campaign: Campaign): void; setFooled(campaign: Campaign, fooled: boolean): void };
  };
  const campaign = rules.newCampaign(59);
  for (let level = 0; level < 5; level += 1) rules.storyLevelUp(campaign);
  rules.story.gotTrueFan(campaign);
  rules.story.trickDone(campaign);
  rules.story.setFooled(campaign, true);
  // An earlier attempt skips the scene's opening dialogue; standing by the meeting point skips the walk.
  campaign.attempts.niumowang = 1;
  campaign.world = { scene: "cuiyun", x: 1_480, y: 900 };
  return JSON.stringify(campaign);
}

