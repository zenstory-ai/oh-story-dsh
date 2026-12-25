/**
 * The showcase films, built with ffmpeg from the composed stills: the drama's shot clips and rendered
 * cut, and the recap's source, edited and final versions. Captions are drawn in the browser because
 * Homebrew's ffmpeg ships without libass and drawtext.
 */
import { execFile } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Browser } from "@playwright/test";

const run = promisify(execFile);

const FRAME = { width: 1_280, height: 720, fps: 24 } as const;
const ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-pix_fmt", "yuv420p", "-movflags", "+faststart"] as const;

export type Camera = "in" | "out" | "left" | "right";

export interface FilmShot {
  readonly still: string;
  readonly seconds: number;
  readonly camera: Camera;
}

export interface Caption {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** A span of the source film kept by the edit, in seconds. */
export interface SourceSpan {
  readonly start: number;
  readonly end: number;
}

async function ffmpeg(args: readonly string[]): Promise<void> {
  try { await run("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 8 * 1_024 * 1_024 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("Rendering the showcase films needs ffmpeg on PATH.", { cause: error });
    throw error;
  }
}

/** One still under a slow camera move, as a silent clip. */
export async function renderShot(shot: FilmShot, output: string): Promise<void> {
  const frames = Math.round(shot.seconds * FRAME.fps);
  const progress = `on/${String(frames)}`;
  const centred = "x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2'";
  const move = {
    in: `z='1+0.08*${progress}':${centred}`,
    out: `z='1.08-0.08*${progress}':${centred}`,
    left: `z=1.08:x='(iw-iw/zoom)*(1-${progress})':y='(ih-ih/zoom)/2'`,
    right: `z=1.08:x='(iw-iw/zoom)*${progress}':y='(ih-ih/zoom)/2'`
  }[shot.camera];
  // Panning an upscaled frame keeps the per-frame crop from snapping to whole output pixels.
  await ffmpeg(["-i", shot.still, "-vf",
    `scale=${String(FRAME.width * 2)}:${String(FRAME.height * 2)},zoompan=${move}:d=${String(frames)}:s=${String(FRAME.width)}x${String(FRAME.height)}:fps=${String(FRAME.fps)}`,
    "-frames:v", String(frames), ...ENCODE, output]);
}

/** Join clips that share one encoding, with a silent track so players show a complete file. */
export async function joinClips(clips: readonly string[], output: string): Promise<void> {
  const list = `${output}.txt`;
  await writeFile(list, clips.map((clip) => `file '${clip.replaceAll("'", "'\\''")}'\n`).join(""));
  try {
    await ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
      "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "32k", "-shortest", "-movflags", "+faststart", output]);
  } finally { await rm(list, { force: true }); }
}

/** Keep `spans` of `source`, in order. */
export async function cutSource(source: string, spans: readonly SourceSpan[], output: string): Promise<void> {
  const trims = spans.map((span, index) => `[0:v]trim=${String(span.start)}:${String(span.end)},setpts=PTS-STARTPTS[v${String(index)}];[0:a]atrim=${String(span.start)}:${String(span.end)},asetpts=PTS-STARTPTS[a${String(index)}]`);
  const inputs = spans.map((_, index) => `[v${String(index)}][a${String(index)}]`).join("");
  await ffmpeg(["-i", source, "-filter_complex", `${trims.join(";")};${inputs}concat=n=${String(spans.length)}:v=1:a=1[v][a]`,
    "-map", "[v]", "-map", "[a]", ...ENCODE, "-c:a", "aac", "-b:a", "32k", output]);
}

/** Burn `captions` into `input`. */
export async function captionFilm(browser: Browser, input: string, captions: readonly Caption[], output: string): Promise<void> {
  const page = await browser.newPage({ viewport: { width: FRAME.width, height: FRAME.height } });
  const images: string[] = [];
  try {
    for (const [index, caption] of captions.entries()) {
      await page.setContent(`<!doctype html><body style="margin:0;height:100vh;display:flex;align-items:flex-end;justify-content:center"><p style="margin:0 0 104px;font:600 40px/1.3 'PingFang SC','Noto Sans CJK SC','Microsoft YaHei',sans-serif;letter-spacing:.04em;color:#fff;-webkit-text-stroke:7px rgba(28,16,10,.82);paint-order:stroke fill"></p>`);
      await page.locator("p").evaluate((element, text) => { element.textContent = text; }, caption.text);
      const image = `${output}.${String(index)}.png`;
      await page.screenshot({ path: image, omitBackground: true });
      images.push(image);
    }
    const steps = captions.map((caption, index) => `[${index === 0 ? "0:v" : `c${String(index - 1)}`}][${String(index + 1)}:v]overlay=enable='between(t,${String(caption.start)},${String(caption.end)})'[c${String(index)}]`);
    await ffmpeg(["-i", input, ...images.flatMap((image) => ["-i", image]), "-filter_complex", steps.join(";"),
      "-map", `[c${String(captions.length - 1)}]`, "-map", "0:a", ...ENCODE, "-c:a", "copy", output]);
  } finally {
    await page.close();
    await Promise.all(images.map((image) => rm(image, { force: true })));
  }
}

/** Cues of an SRT file. */
export function parseSrt(content: string): Caption[] {
  const seconds = (hours: string, minutes: string, rest: string): number => Number(hours) * 3_600 + Number(minutes) * 60 + Number(rest.replace(",", "."));
  return content.replaceAll("\r\n", "\n").split(/\n{2,}/u).flatMap((block) => {
    const match = /(\d+):(\d+):([\d,]+)\s*-->\s*(\d+):(\d+):([\d,]+)\n([\s\S]+)/u.exec(block);
    if (match === null) return [];
    const [, h1 = "", m1 = "", s1 = "", h2 = "", m2 = "", s2 = "", text = ""] = match;
    return [{ start: seconds(h1, m1, s1), end: seconds(h2, m2, s2), text: text.trim() }];
  });
}

/** Render `shots` side by side into `directory` and return the clip paths in order. */
export async function renderShots(shots: readonly FilmShot[], directory: string, name: string): Promise<string[]> {
  const outputs = shots.map((_, index) => join(directory, `${name}-${String(index + 1).padStart(2, "0")}.mp4`));
  const queue = [...shots.entries()];
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await renderShot(next[1], outputs[next[0]] as string);
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return outputs;
}
