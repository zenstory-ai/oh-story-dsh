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
 * Last reviewed against Oh Story 0.13.3 (oh-story-claudecode 0a4ad741645d).
 */
export const REVIEWED_NATIVE_SKILLS: Readonly<Record<string, string>> = {
  "browser-cdp/SKILL.md": "3a012fe45aa26aa4c7ddadb38e744bf686699a0d98b26ef2ae4896ac69f9351c",
  "story/SKILL.md": "369639dfab4064d1727389b3bf3f6661b4df831ab6c382cd3614faa8c802db04",
  "story-long-scan/SKILL.md": "fe34bdf34f0caf1757799ffff4c5d784c5c31c0dda10df8111737748ae4ff52e",
  "story-setup/SKILL.md": "85a674d0ccd34e1df7850151cf0eb196957e30468c565335c3915a6ee5ee42eb",
  "story-short-scan/SKILL.md": "3121d59ddfdc564b687f56b066d9de908681cabf27d4d59d902869453f7f1cb9"
};

export interface ReviewedUpstreamSection {
  /** Path inside the upstream oh-story-claudecode checkout. */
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
