import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Upstream Oh Story text the plugin replaces or restates, pinned at the version it was last reviewed
 * against. A sync that changes any of it must fail until someone re-reviews the DSH replacement and
 * updates the pin, because `manifest.json` hashes are rewritten on every sync and catch nothing.
 *
 * - {@link REVIEWED_NATIVE_SKILLS}: the vendored SKILL.md files whose bodies `DSH_NATIVE_SKILLS` in
 *   `src/skill-provider.ts` replaces. `tests/skill-provider.test.ts` checks them.
 * - {@link REVIEWED_UPSTREAM_SECTIONS}: upstream text that is not vendored (it is platform glue) but
 *   that a DSH bridge restates. `pnpm assets:sync:story` checks it against the upstream checkout
 *   before copying anything.
 *
 * Last reviewed against Oh Story 0.14.0 (oh-story 07f0475470d1).
 */
export const REVIEWED_NATIVE_SKILLS: Readonly<Record<string, string>> = {
  "browser-cdp/SKILL.md": "2e4ecb1e0a731058ef094934a6f0a12191bc87f00cb76bca355f233c18d8460e",
  "story/SKILL.md": "a8d8c335d24944e44c7284dc6f9cda8a12297c0038d927c00d988f0cb0b60b21",
  "story-long-scan/SKILL.md": "da5ca702d70210ac16211ae7c937f2ef2c5daf3162887622dde3beff27b2eaf9",
  "story-setup/SKILL.md": "42498d4660eea3d640288e3ec515fdfa2ce4e223f70cca2f4683c95e708d3d67",
  "story-short-scan/SKILL.md": "8887f45b7c8b21190884a7dd6416928dfdc5c50d391e21bc13789e8ccee498d5"
};

/** Upstream NovelToGame descriptions `DSH_GAME_DESCRIPTIONS` shortens, by the SHA-256 of their text (NovelToGame 0.10.0). */
export const REVIEWED_GAME_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "game-build": "7ccaf32a9568824228f6db7a321bed751c2716cba8e4d4b5cf5144b608a55d18",
  "game-design": "2c6c524044219988b571ff8703a7d78cd4eae0f9dbd7282623882eee8c1422ef",
  "game-qa": "8f7d298d87bf423b57d96b67d5777791fa3f190f51b5ef1ca2ac61cbd5373de5",
  "novel-game-analyze": "508f21b77efc8b922e8276862228505f55d1e029bb9982b726838e25e4a276f6",
  "novel-to-game": "a4af6cd2b94ed4770da4bf0e7a1714c8c5e5f031547928cdca76e5eaccdc9757"
};

export interface ReviewedUpstreamSection {
  /** Path inside the upstream oh-story checkout. */
  readonly path: string;
  /** The Markdown heading line that opens the section; it ends at the next heading of the same level. */
  readonly heading: string;
  readonly sha256: string;
  /** What in this repository restates the section. */
  readonly restatedBy: string;
}

export const REVIEWED_UPSTREAM_SECTIONS: readonly ReviewedUpstreamSection[] = [
  {
    path: "skills/story-setup/references/templates/CLAUDE.md.tmpl",
    heading: "## 与作者协作",
    sha256: "7aa223b44936c4a80db6f57ec7f3c783d47d25cc7e3d481713be5a8e7e9d6412",
    restatedBy: "the 「Working with the author」, author-memory and bundled-file lines of DSH_SKILL_BRIDGE in packages/dsh-plugin/src/skill-provider.ts"
  }
];

export function sha256(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The section that starts at `heading` and runs up to the next heading of the same or a higher level. */
export function markdownSection(text: string, heading: string): string | undefined {
  const lines = text.split(/\r?\n/u);
  const start = lines.indexOf(heading);
  if (start < 0) return undefined;
  const level = /^#+/u.exec(heading)?.[0].length ?? 0;
  let end = start + 1;
  while (end < lines.length && !(new RegExp(`^#{1,${String(level)}} `, "u").test(lines[end]!))) end += 1;
  return lines.slice(start, end).join("\n").trimEnd();
}

/** Upstream sections that changed since they were last reviewed, or that disappeared. */
export async function reviewedUpstreamProblems(upstreamRoot: string): Promise<string[]> {
  const problems: string[] = [];
  for (const section of REVIEWED_UPSTREAM_SECTIONS) {
    const text = await readFile(join(upstreamRoot, section.path), "utf8").catch(() => undefined);
    const body = text === undefined ? undefined : markdownSection(text, section.heading);
    if (body === undefined) {
      problems.push(`${section.path} no longer has "${section.heading}"; review ${section.restatedBy}.`);
    } else if (sha256(body) !== section.sha256) {
      problems.push(`${section.path} "${section.heading}" changed upstream (sha256 ${sha256(body)}); review ${section.restatedBy}, then update its pin in packages/dsh-plugin/tests/support/reviewed-upstream.ts.`);
    }
  }
  return problems;
}
