/** The plugin's HTTP routes: workspace payloads, media ranges, preview isolation, versioned writes and the request fence. */
import { readFile, realpath } from "node:fs/promises";

import { dshAuthCookieHeader, dshFetch } from "../../native-dsh-helpers.js";
import { rawGet, rawStatus } from "../api.js";
import {
  altGameId,
  altGameTitle,
  chapterPath,
  dramaCreatorFiles,
  ensureProductionMedia,
  generatedGameId,
  keyframeMediaFixture,
  productionMediaPath,
  productionMediaV2Path,
  productionVideoPath,
  videoMediaFixture
} from "../fixtures.js";
import { apiScenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";

export const routesScenario = apiScenario<SmokeWorld>("routes", async (world) => {
  const { origin } = world;
  const s = await world.sessions();
  const storyWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(s.storySession)}`);
  const storyWorkspacePayload = await storyWorkspaceResponse.json() as {
    readonly cwd?: string;
    readonly files?: readonly { readonly path: string }[];
    readonly games?: readonly { readonly id: string; readonly root: string; readonly title: string; readonly previewUrl?: string; readonly previewVersion: string }[];
    readonly videos?: readonly {
      readonly id: string;
      readonly title: string;
      readonly state: string;
      readonly previews: readonly { readonly role: string; readonly path: string }[];
      readonly narrationPath?: string;
      readonly narrationVersion?: string;
      readonly narrative?: {
        readonly authoredClock: string;
        readonly segments: readonly { readonly text?: string; readonly output: { readonly start: number; readonly end: number }; readonly sourceRanges: readonly { readonly start: number; readonly end: number }[] }[];
      };
    }[];
  };
  const generatedGame = storyWorkspacePayload.games?.find((game) => game.id === generatedGameId);
  const generatedVideo = storyWorkspacePayload.videos?.find((video) => video.id === "smoke-recap");
  if (!storyWorkspaceResponse.ok || storyWorkspacePayload.cwd !== await realpath(world.storyRoot)
    || !storyWorkspacePayload.files?.some((file) => file.path.startsWith("正文/"))
    || storyWorkspacePayload.games?.some((game) => game.id.startsWith("workspace:")) !== false
    || storyWorkspacePayload.games.find((game) => game.id === altGameId)?.title !== altGameTitle
    || generatedGame?.previewUrl === undefined
    || generatedGame.root !== `game-adaptations/${generatedGameId}` || generatedGame.previewVersion === ""
    || !storyWorkspacePayload.files?.some((file) => file.path.endsWith("/production_reference.json"))
    || generatedVideo?.title !== "DSH Video Recap Smoke" || generatedVideo.state !== "ready"
    || JSON.stringify(generatedVideo.previews.map((preview) => preview.role)) !== JSON.stringify(["source", "edited", "final"])
    || generatedVideo.narrationPath !== "video-recaps/smoke-recap/work/narration.json"
    || generatedVideo.narrationVersion === undefined || generatedVideo.narrative?.authoredClock !== "output"
    || generatedVideo.narrative.segments[0]?.text !== "视频工作台烟测"
    || JSON.stringify(generatedVideo.narrative.segments[0]?.output) !== JSON.stringify({ start: 0, end: 2 })
    || JSON.stringify(generatedVideo.narrative.segments[0]?.sourceRanges) !== JSON.stringify([{ start: 2, end: 4 }])) {
    throw new Error(`Story Session workspace route failed: ${JSON.stringify(storyWorkspacePayload)}`);
  }
  const recapSourceUrl = `${origin}/api/oh-story/media?sessionId=${encodeURIComponent(s.storySession)}&path=${encodeURIComponent("video-recaps/smoke-recap/sources/source.mp4")}`;
  const recapRange = await dshFetch(recapSourceUrl, { headers: { range: "bytes=-12" } });
  if (recapRange.status !== 206 || (await recapRange.arrayBuffer()).byteLength !== 12 || !recapRange.headers.get("content-range")?.startsWith("bytes ")) {
    throw new Error(`Video Studio suffix range failed: ${String(recapRange.status)} ${recapRange.headers.get("content-range") ?? ""}`);
  }
  const retiredExamplePreview = await dshFetch(`${origin}/oh-story/game-preview/example/jin-ping-mei/index.html`);
  if (retiredExamplePreview.ok) throw new Error("The retired bundled-example preview route still serves content.");
  const generatedPreview = await dshFetch(`${origin}${generatedGame.previewUrl}`);
  const generatedCsp = generatedPreview.headers.get("content-security-policy") ?? "";
  if (!generatedPreview.ok || !(await generatedPreview.text()).includes("试玩成功")
    || !generatedCsp.includes("/oh-story/game-preview/") || generatedCsp.includes("connect-src 'self'")) {
    throw new Error(`Workspace game preview route failed: ${String(generatedPreview.status)}.`);
  }
  // On the DSH page's own authority a preview runs in an opaque origin; only the loopback alias
  // the workbench frames it on keeps its own origin. No response grants CORS to every origin.
  const aliasAuthority = `localhost:${new URL(origin).port}`;
  const aliasPreview = await rawGet(`${origin}${generatedGame.previewUrl}`, { host: aliasAuthority, "sec-fetch-site": "cross-site", "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" });
  const aliasCsp = String(aliasPreview.headers["content-security-policy"] ?? "");
  if (generatedCsp.includes("allow-same-origin") || generatedPreview.headers.get("access-control-allow-origin") !== null
    || aliasPreview.status !== 200 || !aliasCsp.includes("allow-same-origin") || aliasPreview.headers["access-control-allow-origin"] !== undefined) {
    throw new Error(`Game preview origin isolation is wrong: own-origin CSP ${generatedCsp}; alias ${String(aliasPreview.status)} CSP ${aliasCsp}.`);
  }
  const plainWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(s.plainSession)}`);
  const plainWorkspacePayload = await plainWorkspaceResponse.json() as {
    readonly files?: readonly unknown[];
    readonly videos?: readonly unknown[];
    readonly games?: readonly unknown[];
    readonly looseChapters?: number;
  };
  if (!plainWorkspaceResponse.ok
    || plainWorkspacePayload.files?.length !== 0 || plainWorkspacePayload.videos?.length !== 0
    || plainWorkspacePayload.games?.length !== 0 || plainWorkspacePayload.looseChapters !== 0) {
    throw new Error(`Plain workspace was not reported free of creative projects: ${JSON.stringify(plainWorkspacePayload)}`);
  }
  const dramaWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(s.dramaSession)}`);
  const dramaWorkspacePayload = await dramaWorkspaceResponse.json() as { readonly cwd?: string; readonly files?: readonly { readonly path: string; readonly kind?: string; readonly mimeType?: string }[] };
  const dramaPaths = dramaWorkspacePayload.files?.map((file) => file.path).sort() ?? [];
  const expectedDramaPaths = ["EP001", "EP002"].flatMap((episode) => dramaCreatorFiles.map((name) => `剧集/${episode}/${name}`)).sort();
  if (!dramaWorkspaceResponse.ok || dramaWorkspacePayload.cwd !== await realpath(world.dramaRoot)
    || JSON.stringify(dramaPaths) !== JSON.stringify(expectedDramaPaths)
    || dramaPaths.some((path) => /\.jsonl?$/u.test(path))) {
    throw new Error(`Drama Session workspace route failed: ${JSON.stringify(dramaWorkspacePayload)}`);
  }
  await ensureProductionMedia(world.dramaRoot);
  const mediaWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(s.dramaSession)}`);
  const mediaWorkspace = await mediaWorkspaceResponse.json() as { readonly files?: readonly { readonly path: string; readonly kind?: string; readonly mimeType?: string }[] };
  const listedMedia = mediaWorkspace.files?.find((file) => file.path === productionMediaPath);
  const listedMediaV2 = mediaWorkspace.files?.find((file) => file.path === productionMediaV2Path);
  const listedVideo = mediaWorkspace.files?.find((file) => file.path === productionVideoPath);
  if (!mediaWorkspaceResponse.ok || listedMedia?.kind !== "media" || listedMedia.mimeType !== "image/png"
    || listedMediaV2?.kind !== "media" || listedMediaV2.mimeType !== "image/png"
    || listedVideo?.kind !== "media" || listedVideo.mimeType !== "video/mp4") {
    throw new Error(`DSH workspace did not classify production media: ${JSON.stringify({ listedMedia, listedMediaV2, listedVideo })}`);
  }
  const productionMediaUrl = `${origin}/api/oh-story/media?sessionId=${encodeURIComponent(s.dramaSession)}&path=${encodeURIComponent(productionMediaPath)}`;
  const rangeResponse = await dshFetch(productionMediaUrl, { headers: { range: "bytes=0-7" } });
  const rangeBytes = new Uint8Array(await rangeResponse.arrayBuffer());
  const keyframeBytes = await readFile(keyframeMediaFixture);
  if (rangeResponse.status !== 206 || rangeResponse.headers.get("content-range") !== `bytes 0-7/${String(keyframeBytes.byteLength)}`
    || Buffer.from(rangeBytes).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error(`DSH media range route failed: ${JSON.stringify({ status: rangeResponse.status, range: rangeResponse.headers.get("content-range"), bytes: Buffer.from(rangeBytes).toString("hex") })}`);
  }
  const productionVideoUrl = `${origin}/api/oh-story/media?sessionId=${encodeURIComponent(s.dramaSession)}&path=${encodeURIComponent(productionVideoPath)}`;
  const videoRangeResponse = await dshFetch(productionVideoUrl, { headers: { range: "bytes=0-11" } });
  const videoRangeBytes = Buffer.from(await videoRangeResponse.arrayBuffer());
  const videoBytes = await readFile(videoMediaFixture);
  if (videoRangeResponse.status !== 206 || videoRangeResponse.headers.get("content-range") !== `bytes 0-11/${String(videoBytes.byteLength)}`
    || videoRangeBytes.subarray(4, 8).toString("ascii") !== "ftyp") {
    throw new Error(`DSH video range route failed: ${JSON.stringify({ status: videoRangeResponse.status, range: videoRangeResponse.headers.get("content-range"), bytes: videoRangeBytes.toString("hex") })}`);
  }
  const escapedMedia = await dshFetch(`${origin}/api/oh-story/media?sessionId=${encodeURIComponent(s.dramaSession)}&path=${encodeURIComponent("../secret.png")}`);
  if (escapedMedia.status !== 403) throw new Error(`Media route allowed path traversal: ${String(escapedMedia.status)}.`);
  const escaped = await dshFetch(`${origin}/api/oh-story/file?sessionId=${encodeURIComponent(s.storySession)}&path=${encodeURIComponent("../package.json")}`);
  if (escaped.ok) throw new Error("Workspace route allowed path traversal.");
  const chapterUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(s.storySession)}&path=${encodeURIComponent(chapterPath)}`;
  const chapterResponse = await dshFetch(chapterUrl);
  const chapter = await chapterResponse.json() as { readonly content?: string; readonly version?: string };
  if (!chapterResponse.ok || chapter.content === undefined || chapter.version === undefined) {
    throw new Error(`Workspace file version was unavailable: ${JSON.stringify(chapter)}`);
  }
  const staleWrite = await dshFetch(chapterUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: chapter.content, baseVersion: "stale-version" })
  });
  if (staleWrite.status !== 412) throw new Error(`Workspace route accepted a stale write: ${String(staleWrite.status)}.`);
  const unchangedWrite = await dshFetch(chapterUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: chapter.content, baseVersion: chapter.version })
  });
  const unchanged = await unchangedWrite.json() as { readonly version?: string };
  if (!unchangedWrite.ok || unchanged.version === undefined) {
    throw new Error(`Workspace optimistic save failed: ${JSON.stringify(unchanged)}`);
  }
  const candidates = Array.from({ length: 20 }, (_, index) => `${chapter.content}\n<!-- atomic-${String(index)} -->\n`);
  const concurrent = await Promise.all(candidates.map((content) => dshFetch(chapterUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content, baseVersion: unchanged.version })
  })));
  const winnerCount = concurrent.filter((response) => response.ok).length;
  const staleCount = concurrent.filter((response) => response.status === 412).length;
  if (winnerCount !== 1 || staleCount !== candidates.length - 1) {
    throw new Error(`Workspace CAS was not atomic: ${JSON.stringify(concurrent.map((response) => response.status))}`);
  }
  const afterRaceResponse = await dshFetch(chapterUrl);
  const afterRace = await afterRaceResponse.json() as { readonly content?: string; readonly version?: string };
  if (!afterRaceResponse.ok || afterRace.content === undefined || afterRace.version === undefined || !candidates.includes(afterRace.content)) {
    throw new Error(`Workspace CAS winner was not authoritative: ${JSON.stringify(afterRace)}`);
  }
  const restoreChapter = await dshFetch(chapterUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: chapter.content, baseVersion: afterRace.version })
  });
  if (!restoreChapter.ok) throw new Error(`Workspace CAS fixture restore failed: ${String(restoreChapter.status)}.`);

  const trackingPath = "追踪/_tracking-state.json";
  const trackingUrl = `${origin}/api/oh-story/file?sessionId=${encodeURIComponent(s.storySession)}&path=${encodeURIComponent(trackingPath)}`;
  const trackingResponse = await dshFetch(trackingUrl);
  const tracking = await trackingResponse.json() as { readonly content?: string; readonly version?: string };
  if (!trackingResponse.ok || tracking.content === undefined || tracking.version === undefined) throw new Error("Tracking fixture was unavailable.");
  const invalidTrackingResponse = await dshFetch(trackingUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "{ invalid", baseVersion: tracking.version })
  });
  const invalidTracking = await invalidTrackingResponse.json() as { readonly version?: string };
  if (!invalidTrackingResponse.ok || invalidTracking.version === undefined) throw new Error("Could not stage invalid tracking JSON.");
  const degradedWorkspaceResponse = await dshFetch(`${origin}/api/oh-story/workspace?sessionId=${encodeURIComponent(s.storySession)}`);
  const degradedWorkspace = await degradedWorkspaceResponse.json() as { readonly files?: readonly unknown[]; readonly metadataErrors?: readonly { readonly zh: string }[] };
  if (!degradedWorkspaceResponse.ok || degradedWorkspace.files === undefined
    || !degradedWorkspace.metadataErrors?.some((message) => message.zh.includes(trackingPath))) {
    throw new Error(`Invalid metadata still broke the workspace: ${JSON.stringify(degradedWorkspace)}`);
  }
  const restoreTracking = await dshFetch(trackingUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: tracking.content, baseVersion: invalidTracking.version })
  });
  if (!restoreTracking.ok) throw new Error(`Tracking fixture restore failed: ${String(restoreTracking.status)}.`);
  // Unauthenticated requests are rejected by DSH's connection admission gate (401),
  // while authenticated requests still enforce the Host/Origin/Fetch-Metadata fence (403).
  // These go over node:http because fetch refuses to forge a Host header.
  const unauthenticated = await rawStatus(chapterUrl, { "sec-fetch-site": "same-origin" });
  if (unauthenticated !== 401) throw new Error(`Workspace route admitted an unauthenticated request: ${String(unauthenticated)}.`);
  const authCookie = dshAuthCookieHeader();
  const trusted = await rawStatus(chapterUrl, { cookie: authCookie, "sec-fetch-site": "same-origin" });
  if (trusted !== 200) throw new Error(`Workspace route rejected an authenticated same-origin request: ${String(trusted)}.`);
  for (const [label, headers] of [
    ["rebound Host", { host: "attacker.example" }],
    ["cross-site marker", { "sec-fetch-site": "cross-site" }],
    ["foreign Origin", { origin: "http://attacker.example" }],
    ["opaque Origin", { origin: "null" }]
  ] as const) {
    const status = await rawStatus(chapterUrl, { cookie: authCookie, ...headers });
    if (status !== 403) {
      throw new Error(`Workspace route served an untrusted request (${label}): ${String(status)}.`);
    }
  }
  // The game preview's loopback alias origin must not reach the workbench API. A browser sends
  // the host-only, SameSite=Strict auth cookie neither to the alias nor from a frame embedded
  // under the DSH page; even if it did, DSH refuses the cross-site request.
  const aliasOrigin = `http://localhost:${new URL(origin).port}`;
  const aliasApi = chapterUrl.replace(origin, aliasOrigin);
  const aliasAnonymous = await rawStatus(aliasApi, { origin: aliasOrigin, "sec-fetch-site": "same-origin" });
  const aliasWithCookie = await rawStatus(aliasApi, { cookie: authCookie, origin: aliasOrigin, "sec-fetch-site": "cross-site" });
  if (![401, 403].includes(aliasAnonymous) || ![401, 403].includes(aliasWithCookie)) {
    throw new Error(`The game preview alias origin reached the workbench API: ${String(aliasAnonymous)} / ${String(aliasWithCookie)}.`);
  }

  // DSH preloads browser modules through combined `plugins/??a,b` URLs, so the plugin's own
  // registration is sliced back out of a shared response. 0.1.7 splits the preload into several
  // relative URLs by phase; take the one that carries the plugin.
  const index = await (await dshFetch(origin)).text();
  const preloadPath = [...index.matchAll(/\/?plugins\/\?\?[^"'\s]+/gu)]
    .map((match) => match[0].replaceAll("&amp;", "&"))
    .find((path) => path.includes("@oh-story/dsh/client.js"));
  if (preloadPath === undefined) throw new Error("DSH did not publish the Oh Story Browser module.");
  const bundle = await (await dshFetch(new URL(preloadPath, `${origin}/`))).text();
  // Registrations appear both minified and pretty-printed in the combined bundle, so the
  // module boundaries have to tolerate the whitespace. Anchoring on the minified form only
  // silently ran the slice past the plugin and into whichever DSH module followed it.
  // DSH 0.2.2-rc.2 writes its own module ids as template literals (`id:\`...\``).
  const registration = /window\.__ModuleLoader__\.load\(\{\s*id:\s*(?<quote>["`])(?<id>[^"`]+)\k<quote>/gu;
  const registrations = [...bundle.matchAll(registration)];
  const startIndex = registrations.findIndex((match) => match.groups?.id === "@oh-story/dsh");
  if (startIndex < 0) throw new Error("DSH did not serve the Oh Story Browser module.");
  const start = registrations[startIndex]!.index;
  const client = bundle.slice(start, registrations[startIndex + 1]?.index);
  for (const slot of ["shell.overlay", "tool.call.toolview"]) {
    if (!client.includes(slot)) throw new Error(`Browser module is missing official slot ${slot}.`);
  }
  for (const forbidden of ["conversation.session.header.actions", "EventSource", "FakeRuntimeAdapter"]) {
    if (client.includes(forbidden)) throw new Error(`Browser module still contains legacy surface ${forbidden}.`);
  }
});
