import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { git, upstreamRepository } from "./asset-sync-utils.js";

test("a manifest records the GitHub repository, never the path a checkout was cloned from", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "oh-story-upstream-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await git(root, "init", "--quiet");
  await git(root, "remote", "add", "origin", "https://github.com/zenstory-ai/oh-story.git");
  for (const origin of ["https://github.com/zenstory-ai/oh-story.git", "https://github.com/zenstory-ai/oh-story", "git@github.com:zenstory-ai/oh-story.git", "ssh://git@github.com/zenstory-ai/oh-story.git"]) {
    await git(root, "remote", "set-url", "origin", origin);
    assert.equal(await upstreamRepository(root), "https://github.com/zenstory-ai/oh-story.git");
  }
  for (const origin of ["/tmp/oh-story", "https://gitlab.com/zenstory-ai/oh-story.git"]) {
    await git(root, "remote", "set-url", "origin", origin);
    await assert.rejects(upstreamRepository(root), /must have a GitHub origin/u);
  }
});
