import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  anonymousInstallArguments,
  classifyHttpStatus,
  createCiProof,
  createReleaseManifest,
  npmInstallRetry,
  npmPropagationRetry,
  npmPublicationDecision,
  npmPublishArguments,
  requirePublishedNpmMetadata,
  selectCiProof,
  validateReleaseMetadata,
  verifyFinalCiSnapshot,
  verifyIndependentFileDigests,
  verifyPublisherSourceIdentity,
  verifyPromotionProof,
  verifyReleaseManifest,
} from "./release.mjs";

const requiredJobs = [
  "Quality gate",
  "Portability (macos-latest)",
  "Portability (windows-latest)",
  "Packaged DSH Web integration",
];

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

test("release metadata requires a stable tag, matching versions, and a dated changelog heading", () => {
  assert.deepEqual(
    validateReleaseMetadata({
      tag: "v1.2.3",
      rootVersion: "1.2.3",
      packageVersion: "1.2.3",
      changelog: "## [Unreleased]\n\n## [1.2.3] - 2026-10-03\n",
    }),
    { version: "1.2.3", tag: "v1.2.3" },
  );

  for (const tag of ["1.2.3", "v1.2", "v1.2.3-rc.1", "v01.2.3", "v1.2.3+build"]) {
    assert.throws(
      () =>
        validateReleaseMetadata({
          tag,
          rootVersion: "1.2.3",
          packageVersion: "1.2.3",
          changelog: "## [1.2.3] - 2026-10-03\n",
        }),
      /stable release tag/,
    );
  }

  assert.throws(
    () =>
      validateReleaseMetadata({
        tag: "v1.2.3",
        rootVersion: "1.2.3",
        packageVersion: "1.2.4",
        changelog: "## [1.2.3] - 2026-10-03\n",
      }),
    /version mismatch/,
  );
  assert.throws(
    () =>
      validateReleaseMetadata({
        tag: "v1.2.3",
        rootVersion: "1.2.3",
        packageVersion: "1.2.3",
        changelog: "## [Unreleased]\n",
      }),
    /dated changelog heading/,
  );
});

test("changelog headings use literal versions, not a generated regex", () => {
  for (const heading of ["## [1x2x3] - 2026-10-03", "## [11.2.3] - 2026-10-03", "### [1.2.3] - 2026-10-03"]) {
    assert.throws(
      () => validateReleaseMetadata({ tag: "v1.2.3", rootVersion: "1.2.3", packageVersion: "1.2.3", changelog: heading }),
      /dated changelog/,
    );
  }
  assert.throws(
    () =>
      validateReleaseMetadata({
        tag: "v1.2.3\n",
        rootVersion: "1.2.3\n",
        packageVersion: "1.2.3\n",
        changelog: "## [1.2.3\n] - 2026-10-03",
      }),
    /stable release tag/,
  );
});

test("CI proof selects the newest exact-SHA main push attempt and rejects stale success", () => {
  const input = {
    sourceSha: "a".repeat(40),
    workflowId: 123,
    workflowPath: ".github/workflows/ci.yml",
    runs: [
      {
        id: 90,
        run_attempt: 1,
        head_sha: "a".repeat(40),
        head_branch: "main",
        event: "push",
        status: "completed",
        conclusion: "success",
        workflow_id: 123,
        path: ".github/workflows/ci.yml",
        check_suite_id: 44,
      },
      {
        id: 91,
        run_attempt: 2,
        head_sha: "a".repeat(40),
        head_branch: "main",
        event: "push",
        status: "completed",
        conclusion: "failure",
        workflow_id: 123,
        path: ".github/workflows/ci.yml",
        check_suite_id: 45,
      },
    ],
    jobs: requiredJobs.map((name) => ({ name, status: "completed", conclusion: "success" })),
    checkSuite: { id: 44, head_sha: "a".repeat(40), status: "completed", conclusion: "success", app: { id: 15368 } },
    requiredJobs,
  };
  assert.throws(() => selectCiProof(input), /newest exact-SHA CI run did not succeed/);
  const proof = selectCiProof({ ...input, runs: input.runs.slice(0, 1) });
  assert.equal(proof.runId, 90);
});

test("CI proof requires every configured job and the GitHub Actions app", () => {
  const base = {
    sourceSha: "b".repeat(40),
    workflowId: 123,
    workflowPath: ".github/workflows/ci.yml",
    runs: [
      {
        id: 100,
        run_attempt: 3,
        head_sha: "b".repeat(40),
        head_branch: "main",
        event: "push",
        status: "completed",
        conclusion: "success",
        workflow_id: 123,
        path: ".github/workflows/ci.yml",
        check_suite_id: 55,
      },
    ],
    jobs: requiredJobs.map((name) => ({ name, status: "completed", conclusion: "success" })),
    checkSuite: { id: 55, head_sha: "b".repeat(40), status: "completed", conclusion: "success", app: { id: 15368 } },
    requiredJobs,
  };
  assert.equal(selectCiProof(base).runAttempt, 3);
  assert.throws(
    () => selectCiProof({ ...base, jobs: base.jobs.slice(1) }),
    /missing required CI job/,
  );
  assert.throws(
    () => selectCiProof({ ...base, checkSuite: { ...base.checkSuite, app: { id: 1 } } }),
    /unexpected check-suite app/,
  );
});

test("CI proof binds the suite and rejects an attempt N+1 race", () => {
  const sourceSha = "9".repeat(40);
  const run = {
    id: 120,
    run_attempt: 1,
    head_sha: sourceSha,
    head_branch: "main",
    event: "push",
    status: "completed",
    conclusion: "success",
    workflow_id: 123,
    path: ".github/workflows/ci.yml",
    check_suite_id: 77,
  };
  const suite = { id: 77, head_sha: sourceSha, status: "completed", conclusion: "success", app: { id: 15368 } };
  assert.throws(
    () =>
      selectCiProof({
        sourceSha,
        workflowId: 123,
        workflowPath: ".github/workflows/ci.yml",
        runs: [run],
        jobs: requiredJobs.map((name) => ({ name, status: "completed", conclusion: "success" })),
        checkSuite: { ...suite, head_sha: "8".repeat(40) },
        requiredJobs,
      }),
    /check-suite source SHA/,
  );
  assert.throws(
    () =>
      verifyFinalCiSnapshot({
        selectedRun: run,
        refetchedRun: { ...run, run_attempt: 2, status: "in_progress", conclusion: null },
        sourceSha,
        workflowId: 123,
        workflowPath: ".github/workflows/ci.yml",
      }),
    /run attempt changed/,
  );
});

test("CI proof fetches attempt jobs and suite before the final run race guard", async () => {
  const sourceSha = "5".repeat(40);
  const run = {
    id: 130,
    run_attempt: 1,
    head_sha: sourceSha,
    head_branch: "main",
    event: "push",
    status: "completed",
    conclusion: "success",
    workflow_id: 123,
    path: ".github/workflows/ci.yml",
    check_suite_id: 88,
  };
  const order = [];
  const dependencies = {
    token: "fixture-token",
    git: async (args) => (args[0] === "rev-parse" ? sourceSha : ""),
    execFile: async () => undefined,
    resolveRemoteTag: async () => sourceSha,
    collectPages: async (url) => {
      if (url.includes("/jobs")) {
        order.push("jobs");
        return requiredJobs.map((name) => ({ name, status: "completed", conclusion: "success" }));
      }
      order.push("runs");
      return [run];
    },
    githubJson: async (url) => {
      if (url.endsWith("/zenstory-ai/oh-story-dsh")) {
        return { full_name: "zenstory-ai/oh-story-dsh", private: false, default_branch: "main" };
      }
      if (url.endsWith("/branches/main")) return { name: "main", protected: true };
      if (url.endsWith("/actions/workflows/ci.yml")) return { id: 123, path: ".github/workflows/ci.yml" };
      if (url.endsWith("/check-suites/88")) {
        order.push("suite");
        return { id: 88, head_sha: sourceSha, status: "completed", conclusion: "success", app: { id: 15368 } };
      }
      if (url.endsWith("/actions/runs/130")) {
        order.push("final-run");
        return { ...run, run_attempt: 2, status: "in_progress", conclusion: null };
      }
      throw new Error(`unexpected fixture URL: ${url}`);
    },
  };
  await assert.rejects(
    createCiProof(
      { repository: "zenstory-ai/oh-story-dsh", sha: sourceSha, tag: "v1.2.3" },
      dependencies,
    ),
    /run attempt changed/,
  );
  assert.deepEqual(order, ["runs", "jobs", "suite", "final-run"]);
});

test("npm writer source gate rejects a moved tag and noncanonical repository", () => {
  const sourceSha = "7".repeat(40);
  const valid = {
    repository: "zenstory-ai/oh-story-dsh",
    repositoryMetadata: { full_name: "zenstory-ai/oh-story-dsh", private: false, default_branch: "main" },
    mainBranch: { name: "main", protected: true },
    sourceSha,
    remoteTagSha: sourceSha,
  };
  assert.doesNotThrow(() => verifyPublisherSourceIdentity(valid));
  assert.throws(
    () => verifyPublisherSourceIdentity({ ...valid, remoteTagSha: "6".repeat(40) }),
    /remote tag moved/,
  );
  assert.throws(
    () => verifyPublisherSourceIdentity({ ...valid, repositoryMetadata: { ...valid.repositoryMetadata, private: true } }),
    /public repository/,
  );
});

test("consumer rejects coordinated manifest and proof substitution using producer digests", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "dsh-release-digests-"));
  const files = {
    manifest: path.join(directory, "RELEASE-MANIFEST.json"),
    promotionProof: path.join(directory, "PROMOTION-PROOF.json"),
    ciProof: path.join(directory, "ci-proof.json"),
  };
  await writeFile(files.manifest, '{"source":"original"}\n');
  await writeFile(files.promotionProof, '{"manifest":"original"}\n');
  await writeFile(files.ciProof, '{"run":1}\n');
  const expected = {
    manifest: sha256('{"source":"original"}\n'),
    promotionProof: sha256('{"manifest":"original"}\n'),
    ciProof: sha256('{"run":1}\n'),
  };
  await verifyIndependentFileDigests({ files, expected });
  await writeFile(files.manifest, '{"source":"substituted"}\n');
  await writeFile(files.promotionProof, '{"manifest":"substituted"}\n');
  await assert.rejects(verifyIndependentFileDigests({ files, expected }), /producer digest mismatch/);
});

test("manifest binds bytes, source, run attempt, and expected package entries", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "dsh-release-test-"));
  const tarball = path.join(directory, "oh-story-dsh-1.2.3.tgz");
  await writeFile(tarball, "immutable tarball bytes");
  const manifest = await createReleaseManifest({
    tarball,
    sourceSha: "c".repeat(40),
    version: "1.2.3",
  });
  assert.match(manifest.files[0].sha256, /^[a-f0-9]{64}$/);
  assert.match(manifest.files[0].integrity, /^sha512-/);
  await verifyReleaseManifest({ manifest, directory, expectedSourceSha: "c".repeat(40) });
  await writeFile(tarball, "different bytes");
  await assert.rejects(
    verifyReleaseManifest({ manifest, directory, expectedSourceSha: "c".repeat(40) }),
    /SHA-256 mismatch/,
  );
  await assert.rejects(
    verifyReleaseManifest({ manifest, directory, expectedSourceSha: "d".repeat(40) }),
    /source SHA mismatch/,
  );
});

test("promotion proof carries run identity outside deterministic public bytes", () => {
  const proof = {
    schemaVersion: 1,
    sourceSha: "e".repeat(40),
    manifestSha256: "f".repeat(64),
    runId: 42,
    runAttempt: 2,
    artifactName: "oh-story-dsh-v1.2.3-42-2",
  };
  assert.doesNotThrow(() =>
    verifyPromotionProof({
      proof,
      manifestSha256: "f".repeat(64),
      sourceSha: "e".repeat(40),
      runId: "42",
      runAttempt: "2",
      artifactName: "oh-story-dsh-v1.2.3-42-2",
    }),
  );
  assert.throws(
    () =>
      verifyPromotionProof({
        proof,
        manifestSha256: "0".repeat(64),
        sourceSha: "e".repeat(40),
        runId: "42",
        runAttempt: "2",
        artifactName: "oh-story-dsh-v1.2.3-42-2",
      }),
    /manifest digest mismatch/,
  );
});

test("HTTP lookup distinguishes absence from authorization, throttling, server, and network errors", () => {
  assert.equal(classifyHttpStatus(404), "missing");
  assert.equal(classifyHttpStatus(200), "ok");
  for (const status of [401, 403, 429, 500, 503]) {
    assert.equal(classifyHttpStatus(status), "error");
  }
});

test("npm idempotency only accepts the exact local integrity", () => {
  assert.equal(npmPublicationDecision({ status: 404, remoteIntegrity: null, localIntegrity: "sha512-a" }), "publish");
  assert.equal(
    npmPublicationDecision({ status: 200, remoteIntegrity: "sha512-a", localIntegrity: "sha512-a" }),
    "skip-exact",
  );
  assert.throws(
    () => npmPublicationDecision({ status: 200, remoteIntegrity: "sha512-b", localIntegrity: "sha512-a" }),
    /different bytes/,
  );
  assert.throws(
    () => npmPublicationDecision({ status: 401, remoteIntegrity: null, localIntegrity: "sha512-a" }),
    /registry lookup failed/,
  );
});

test("npm publish receives a local absolute tarball, never a GitHub shorthand", () => {
  for (const directory of ["release", "./release", path.resolve("release with spaces")]) {
    const args = npmPublishArguments(directory, "oh-story-dsh-0.1.13.tgz");
    assert.equal(args[0], "publish");
    assert.equal(args[1], path.resolve(directory, "oh-story-dsh-0.1.13.tgz"));
    assert.ok(path.isAbsolute(args[1]));
    assert.deepEqual(args.slice(2), ["--access", "public", "--provenance", "--ignore-scripts"]);
  }
});

test("public npm verification retries missing metadata instead of accepting a null result", () => {
  assert.throws(
    () => requirePublishedNpmMetadata({ status: 404, metadata: null, integrity: "sha512-a" }),
    /not yet publicly available/,
  );
  const metadata = { dist: { integrity: "sha512-a" } };
  assert.equal(requirePublishedNpmMetadata({ status: 200, metadata, integrity: "sha512-a" }), metadata);
  assert.throws(
    () => requirePublishedNpmMetadata({ status: 401, metadata: null, integrity: "sha512-a" }),
    /registry lookup failed/,
  );
  assert.throws(
    () => requirePublishedNpmMetadata({ status: 200, metadata, integrity: "sha512-b" }),
    /different bytes/,
  );
});

test("all local actions are immutable and the release workflow has isolated publishers", async () => {
  const workflows = (await readdir(path.join(".github", "workflows")))
    .filter((name) => name.endsWith(".yml"))
    .sort();
  assert.ok(workflows.length >= 4, "expected all repository workflows to be discovered");
  for (const workflow of workflows) {
    const source = await readFile(path.join(".github", "workflows", workflow), "utf8");
    for (const match of source.matchAll(/^\s*- uses:\s*([^\s#]+)/gm)) {
      assert.match(match[1], /@[a-f0-9]{40}$/i, `${workflow}: ${match[1]} is not full-SHA pinned`);
    }
  }
  const release = await readFile(path.join(".github", "workflows", "release.yml"), "utf8");
  assert.doesNotMatch(release, /--clobber/);
  assert.match(release, /github-release:[\s\S]*contents: write/);
  assert.match(release, /npm:[\s\S]*id-token: write/);
  assert.match(release, /artifact-ids: \$\{\{ needs\.verify\.outputs\.artifact-id \}\}/);
  assert.match(release, /manifest-sha256: \$\{\{ steps\.digests\.outputs\.manifest-sha256 \}\}/);
  assert.match(release, /npm-publish[^\n]+--repository "\$GITHUB_REPOSITORY" --tag "\$GITHUB_REF_NAME"/);
  assert.match(release, /persist-credentials: false/);
  assert.match(release, /EVENT_NAME.*workflow_dispatch[\s\S]*refs\/heads\/main/);
});

test("re-running failed release jobs keeps the building attempt and outlasts npm propagation", async () => {
  const release = await readFile(path.join(".github", "workflows", "release.yml"), "utf8");
  const [producer, consumers] = release.split(/^ {2}github-release:$/m);
  assert.match(producer, /run-attempt: \$\{\{ github\.run_attempt \}\}/);
  assert.match(producer, /artifact-name: \$\{\{ env\.ARTIFACT_NAME \}\}/);
  // GITHUB_RUN_ATTEMPT is already 2 in a re-run job, while the proof still names attempt 1.
  assert.doesNotMatch(consumers, /GITHUB_RUN_ATTEMPT|\$ARTIFACT_NAME/);
  const bound = consumers.match(/--run-attempt "\$\{\{ needs\.verify\.outputs\.run-attempt \}\}" --artifact-name "\$\{\{ needs\.verify\.outputs\.artifact-name \}\}"/g);
  assert.equal(bound?.length, 3);

  const waitMinutes = npmPropagationRetry.attempts * npmPropagationRetry.delayMs / 60_000;
  const jobMinutes = Number(/^ {2}verify-public:[\s\S]*?timeout-minutes: (\d+)/m.exec(release)?.[1]);
  assert.ok(waitMinutes >= 15, `npm wait is only ${waitMinutes} minutes`);
  // The install reads a separately cached index, so it needs its own wait past npm's 5-minute cache.
  const installMinutes = npmInstallRetry.attempts * npmInstallRetry.delayMs / 60_000;
  assert.ok(installMinutes > 5, `npm install wait is only ${installMinutes} minutes`);
  assert.ok(anonymousInstallArguments("@oh-story/dsh", "0.2.1").includes("--prefer-online"));
  assert.ok(jobMinutes >= waitMinutes + installMinutes + 5, `job timeout ${jobMinutes} leaves no room after ${waitMinutes + installMinutes} minutes of waiting`);
});
