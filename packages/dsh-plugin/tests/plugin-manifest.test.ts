import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as hostEntry from "../src/index.js";
import { WELCOME_STARTERS } from "../src/client/welcome-guide.js";
import { Config } from "../src/config.js";
import { enI18n, zhI18n } from "./support/i18n.js";

const packageRoot = resolve(import.meta.dirname, "..");

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(resolve(packageRoot, path), "utf8")) as T;
}

interface Manifest {
  readonly icon?: string;
  readonly exports: Record<string, unknown>;
  readonly files: readonly string[];
}

interface LocaleMeta {
  readonly meta?: { readonly title?: unknown; readonly description?: unknown; readonly detail?: unknown };
}

describe("Host entry", () => {
  it("exports only the Cordis plugin surface", () => {
    expect(Object.keys(hostEntry).sort()).toEqual(["Config", "apply", "inject", "name"]);
  });
});

describe("Config schema", () => {
  it("describes every field in English and Chinese", () => {
    const fields = Object.entries(Config.dict ?? {});
    expect(fields.map(([key]) => key).sort()).toEqual(["dramaAdapterConfig", "editorMaxBytes", "welcomeGuide", "workspaceFileLimit"]);
    for (const [key, field] of fields) {
      const description = field.meta.description as Record<string, string> | string | undefined;
      expect(typeof description, key).toBe("object");
      const localized = description as Record<string, string>;
      expect(localized.en?.length ?? 0, `${key} en`).toBeGreaterThan(20);
      expect(localized.zh?.length ?? 0, `${key} zh`).toBeGreaterThan(10);
      expect(localized[""], `${key} plain fallback`).toBe(localized.en);
    }
  });

  it("resolves defaults to the typed Host values", () => {
    const resolved = Config({});
    expect(resolved.editorMaxBytes.get()).toBe(2_097_152);
    // A serial of 3,000 chapters with an outline and a Tracking file each still lists whole.
    expect(resolved.workspaceFileLimit.get()).toBe(10_000);
    expect(resolved.dramaAdapterConfig.get()).toBeUndefined();
    expect(resolved.welcomeGuide.get()).toBe(true);
    expect(Config({ welcomeGuide: false }).welcomeGuide.get()).toBe(false);
  });

  it("takes the adapter config only as an absolute path", () => {
    for (const path of ["/srv/adapters.json", String.raw`C:\adapters.json`, String.raw`\\server\share\adapters.json`]) {
      expect(Config({ dramaAdapterConfig: path }).dramaAdapterConfig.get()).toBe(path);
    }
    for (const path of ["adapters.json", "./adapters.json", ""]) expect(() => Config({ dramaAdapterConfig: path }), path).toThrow();
  });
});

describe("plugin display metadata", () => {
  it("publishes English and Chinese locale titles and descriptions", async () => {
    const manifest = await readJson<Manifest>("package.json");
    expect(manifest.exports["./locale/*.json"]).toBe("./locale/*.json");
    expect(manifest.exports["./package.json"]).toBe("./package.json");
    expect(manifest.files).toContain("locale/*.json");
    for (const language of ["en", "zh"]) {
      const locale = await readJson<LocaleMeta>(`locale/${language}.json`);
      expect(typeof locale.meta?.title === "string" && locale.meta.title.trim() !== "", `${language} title`).toBe(true);
      expect(typeof locale.meta?.description === "string" && locale.meta.description.trim() !== "", `${language} description`).toBe(true);
    }
    const english = await readJson<{ meta: { title: string; description: string } }>("locale/en.json");
    // DSH display text rule: English titles use sentence case and descriptions end with punctuation.
    expect(english.meta.title.split(" ").slice(2).every((word) => word === word.toLowerCase())).toBe(true);
    expect(english.meta.description).toMatch(/[.!?]$/u);
  });

  it("packages the Plugins-page document of each language, with its image and nothing remote", async () => {
    expect((await readJson<Manifest>("package.json")).files).toContain("docs");
    for (const [language, detail, { t }] of [["en", "docs/DETAIL.md", enI18n], ["zh", "docs/DETAIL.zh.md", zhI18n]] as const) {
      expect((await readJson<LocaleMeta>(`locale/${language}.json`)).meta?.detail).toBe(detail);
      const document = await readFile(resolve(packageRoot, detail), "utf8");
      const images = [...document.matchAll(/!\[[^\]]+\]\(([^)]+)\)/gu)].map((match) => match[1]!);
      expect(images).toHaveLength(1);
      expect((await stat(resolve(packageRoot, "docs", images[0]!))).size).toBeLessThan(256 * 1024);
      expect(document).not.toMatch(/https?:/u);
      // The welcome card comes before the commands, and the page's own service settings are named, as that language shows them.
      for (const starter of WELCOME_STARTERS) {
        const title = t(starter.title);
        expect(document, title).toContain(title);
        expect(document.indexOf(title), title).toBeLessThan(document.indexOf("/story"));
      }
      expect(document).toContain(t("media.services.all"));
    }
  });

  it("describes in the architecture the two views each studio has", async () => {
    const architecture = await readFile(resolve(packageRoot, "../../docs/ARCHITECTURE.md"), "utf8");
    expect(architecture).toContain("`预览 / 文稿`");
    expect(architecture).toContain("`试玩 / 文稿`");
    expect(architecture).not.toContain("创作画布");
  });

  it("declares a self-contained SVG icon within DSH's size limit", async () => {
    const manifest = await readJson<Manifest>("package.json");
    expect(manifest.icon).toBe("./icon.svg");
    expect(manifest.files).toContain("icon.svg");
    const path = resolve(packageRoot, "icon.svg");
    expect((await stat(path)).size).toBeLessThan(256 * 1024);
    const svg = await readFile(path, "utf8");
    expect(svg.trimStart().startsWith("<svg")).toBe(true);
    expect(svg).not.toMatch(/<script|href=|url\(/iu);
    // DSH's plugin page shows the same mark as the welcome card and the workbench button.
    const mark = await readFile(resolve(packageRoot, "src/client/zenstory-mark.tsx"), "utf8");
    const shapes = (source: string): string[] => [...source.matchAll(/\sd="([^"]+)"/gu)].map((match) => match[1]!);
    expect(shapes(svg)).toHaveLength(4);
    expect(shapes(svg)).toEqual(shapes(mark));
  });
});
