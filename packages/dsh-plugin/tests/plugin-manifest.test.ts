import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as hostEntry from "../src/index.js";
import { checkDeprecatedTrustedHosts, Config, TRUSTED_HOSTS_DEPRECATION } from "../src/config.js";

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
  readonly meta?: { readonly title?: unknown; readonly description?: unknown };
}

describe("Host entry", () => {
  it("exports only the Cordis plugin surface", () => {
    expect(Object.keys(hostEntry).sort()).toEqual(["Config", "apply", "default", "inject", "name"]);
    expect(hostEntry.default).toEqual({ name: hostEntry.name, inject: hostEntry.inject, Config: hostEntry.Config, apply: hostEntry.apply });
  });
});

describe("Config schema", () => {
  it("describes every field in English and Chinese", () => {
    const fields = Object.entries(Config.dict ?? {});
    expect(fields.map(([key]) => key).sort()).toEqual(["editorMaxBytes", "trustedHosts", "welcomeGuide"]);
    for (const [key, field] of fields) {
      const description = field.meta.description as Record<string, string> | string | undefined;
      expect(typeof description, key).toBe("object");
      const localized = description as Record<string, string>;
      expect(localized.en?.length ?? 0, `${key} en`).toBeGreaterThan(20);
      expect(localized.zh?.length ?? 0, `${key} zh`).toBeGreaterThan(10);
      expect(localized[""], `${key} plain fallback`).toBe(localized.en);
    }
  });

  it("describes trustedHosts as deprecated and points to DSH's own option", () => {
    const description = Config.dict?.trustedHosts?.meta.description as Record<string, string>;
    expect(description.en).toMatch(/Deprecated since 0\.1\.33 and ignored/u);
    expect(description.en).toMatch(/client-connection trustedHosts/u);
    expect(description.zh).toMatch(/弃用且不再生效/u);
    expect(description.zh).toMatch(/client-connection/u);
  });

  it("still accepts a deprecated trustedHosts list, warns once, and rejects malformed entries", () => {
    const warnings: string[] = [];
    checkDeprecatedTrustedHosts([], (message) => { warnings.push(message); });
    expect(warnings).toEqual([]);
    checkDeprecatedTrustedHosts(["studio.example.com", "studio.internal:3080"], (message) => { warnings.push(message); });
    expect(warnings).toEqual([TRUSTED_HOSTS_DEPRECATION]);
    expect(Config({ trustedHosts: ["studio.example.com"] }).trustedHosts).toEqual(["studio.example.com"]);
    expect(() => { checkDeprecatedTrustedHosts(["https://studio.example.com"], () => undefined); }).toThrow(/bare host\[:port\] authority/u);
  });

  it("resolves defaults to the typed Host values", () => {
    const resolved = Config({});
    expect(resolved.editorMaxBytes).toBe(2_097_152);
    expect(resolved.trustedHosts).toEqual([]);
    expect(resolved.welcomeGuide.get()).toBe(true);
    expect(Config({ welcomeGuide: false }).welcomeGuide.get()).toBe(false);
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

  it("declares a self-contained SVG icon within DSH's size limit", async () => {
    const manifest = await readJson<Manifest>("package.json");
    expect(manifest.icon).toBe("./icon.svg");
    expect(manifest.files).toContain("icon.svg");
    const path = resolve(packageRoot, "icon.svg");
    expect((await stat(path)).size).toBeLessThan(256 * 1024);
    const svg = await readFile(path, "utf8");
    expect(svg.trimStart().startsWith("<svg")).toBe(true);
    expect(svg).not.toMatch(/<script|href=|url\(/iu);
  });
});
