import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import { access, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { FsError, type FileSystem, type FsDirEntry, type FsInfo, type FsPathInfo, type FsTarget, type FsVersion } from "@deepseek-ai/dsh-fs";
import FsLocal from "@deepseek-ai/dsh-fs-local";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPreviewTokenSecret,
  mintPreviewToken,
  probeVideoPreflight,
  registerWorkspaceRoute,
  WorkspaceHttpError,
  type WorkspacePayload,
  type WorkspaceRouteOptions
} from "../src/workspace-route.js";
import { editedContent } from "../src/client/game-workspace-types.js";
import { mediaCredentials } from "./support/media-credentials.js";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface MockResponse {
  readonly status: number;
  readonly headers: Record<string, string | number>;
  readonly body: Buffer;
}

function makeLocalFs(rootDir: string, options: { readonly remote?: boolean | "mirrored"; readonly readByteRangeSpy?: ReturnType<typeof vi.fn> } = {}): FileSystem {
  const resolveTarget = async (path: string, opts?: { readonly cwd?: string }): Promise<FsTarget> => {
    const joined = isAbsolute(path) ? resolve(path) : resolve(opts?.cwd ?? rootDir, path);
    const canonical = await realpath(joined).catch(() => joined);
    return { targetKey: canonical as FsTarget["targetKey"], displayPath: canonical };
  };
  const readByteRange = options.readByteRangeSpy ?? vi.fn(async (target: FsTarget, range: { offset: number; length: number }) => {
    const all = await readFile(target.displayPath);
    return all.subarray(range.offset, range.offset + range.length);
  });
  return {
    resolve: vi.fn(resolveTarget),
    processPath: (target: FsTarget) => options.remote === true ? `/nonexistent-remote-world${target.displayPath}` : target.displayPath,
    processPathFromHostPath: (path: string) => options.remote === undefined ? path : undefined,
    contains: (parent: FsTarget, child: FsTarget) => {
      const rel = relative(parent.displayPath, child.displayPath);
      return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
    },
    stat: vi.fn(async (target: FsTarget): Promise<FsInfo | undefined> => stat(target.displayPath).then((info) => ({
      version: `${String(info.size)}:${String(info.mtimeMs)}` as FsVersion,
      type: info.isFile() ? "file" : info.isDirectory() ? "directory" : "other",
      size: info.size
    }), () => undefined)),
    lstat: vi.fn(async (path: string, opts?: { readonly cwd?: string }): Promise<FsPathInfo | undefined> => {
      const joined = isAbsolute(path) ? resolve(path) : resolve(opts?.cwd ?? rootDir, path);
      return lstat(joined).then((info) => ({
        version: `${String(info.size)}:${String(info.mtimeMs)}` as FsVersion,
        type: info.isSymbolicLink() ? "symlink" : info.isFile() ? "file" : info.isDirectory() ? "directory" : "other",
        size: info.size
      }), () => undefined);
    }),
    listDir: vi.fn(async (target: FsTarget): Promise<FsDirEntry[]> => {
      const items = await readdir(target.displayPath, { withFileTypes: true });
      return Promise.all(items.map(async (entry): Promise<FsDirEntry> => {
        const childTarget = await resolveTarget(entry.name, { cwd: target.displayPath });
        const info = await stat(childTarget.displayPath).catch(() => undefined);
        return {
          name: entry.name,
          type: info?.isFile() ? "file" : info?.isDirectory() ? "directory" : "other",
          target: childTarget,
          ...(info === undefined ? {} : { size: info.size, version: `${String(info.size)}:${String(info.mtimeMs)}` as FsVersion })
        };
      }));
    }),
    readBytes: vi.fn(async (target: FsTarget) => readFile(target.displayPath)),
    readByteRange
  } as unknown as FileSystem;
}

interface RegisteredFetchRoute {
  readonly path: string;
  readonly methods: readonly string[];
  readonly requestBody: "buffered" | "streaming";
  readonly fetch: (request: Request) => Promise<Response>;
}

function createHarness(
  cwd: string,
  fs: FileSystem,
  options: {
    readonly previewSecret?: Uint8Array;
    readonly header?: Readonly<Record<string, unknown>>;
    readonly skillShadows?: WorkspaceRouteOptions["skillShadows"];
    /** Sessions with a live Agent in `ctx.agents` (default: sess-1). */
    readonly live?: readonly string[];
    /** Replace the `agent` lookup, e.g. to reject with a DSH RemoteError. */
    readonly lookup?: (id: string) => Promise<unknown>;
    /** The Host's `clientModules` service, when the test stands one in. */
    readonly clientModules?: unknown;
    readonly credentials?: unknown;
    /** The Agent's `workingDirectory` service. */
    readonly workingDirectory?: unknown;
    readonly limits?: { maxBytes: number; fileLimit: number };
  } = {}
) {
  let handler!: (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  const cleanups: Array<() => void | Promise<void>> = [];
  const dispose = async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  };
  const fetchRoutes = new Map<string, RegisteredFetchRoute>();
  const indexInjectListeners: Array<(table: unknown[]) => void> = [];
  const requestListeners: Array<(req: IncomingMessage, res: ServerResponse, next: () => Promise<void>) => Promise<void>> = [];
  const connection = {
    fetch: {
      register: vi.fn((route: RegisteredFetchRoute) => {
        fetchRoutes.set(route.path, route);
        return async () => { fetchRoutes.delete(route.path); };
      })
    }
  };
  const agent = {
    session: { header: { cwd, ...options.header } },
    ctx: {
      get: (key: string) => key === "fs" ? fs : key === "sandboxPolicy" ? { resolve: () => ({ mode: "workspace-write" }) } : key === "workingDirectory" ? options.workingDirectory : undefined
    }
  };
  const live = new Set(options.live ?? ["sess-1"]);
  const lookupResolve = vi.fn(options.lookup ?? (async (id: string) => id === "sess-1" ? agent : undefined));
  const events = new EventEmitter();
  const logError = vi.fn();
  const context = {
    get: (key: string) => key === "credentials" ? options.credentials : key === "agents" ? { get: (id: string) => live.has(id) ? agent : undefined } : key === "clientModules" ? options.clientModules : undefined,
    effect: (fn: () => (() => void | Promise<void>) | void) => {
      const cleanup = fn();
      if (cleanup !== undefined) cleanups.push(cleanup);
    },
    on: (event: string, listener: (...args: unknown[]) => unknown) => {
      events.on(event, listener);
      if (event === "webserver/index-inject") indexInjectListeners.push(listener as (table: unknown[]) => void);
      if (event === "webserver/request") requestListeners.push(listener as (req: IncomingMessage, res: ServerResponse, next: () => Promise<void>) => Promise<void>);
      return () => {};
    },
    // Cordis runs an optional `inject` callback once the service exists; this Host always has it.
    inject: (deps: readonly string[], callback: (child: unknown) => void) => {
      if (deps.length === 1 && deps[0] === "connection") callback({ connection, effect: context.effect });
      return Promise.resolve();
    },
    logger: () => ({ error: logError }),
    typert: {
      lookups: new Map([["agent", { resolve: lookupResolve }]])
    },
    webServer: {
      host: "127.0.0.1",
      protocol: "http:",
      register: (route: { readonly handler: typeof handler }) => {
        handler = route.handler;
        return vi.fn();
      }
    }
  } as unknown as Context;
  const previewSecret = options.previewSecret ?? createPreviewTokenSecret();
  const limits = options.limits ?? { maxBytes: 1_048_576, fileLimit: 1_000 };
  registerWorkspaceRoute(context, {
    maxBytes: () => limits.maxBytes,
    fileLimit: () => limits.fileLimit,
    previewTokenSecret: previewSecret,
    ...(options.skillShadows === undefined ? {} : { skillShadows: options.skillShadows })
  });

  async function invoke(method: string, url: string, headers: Record<string, string> = {}): Promise<MockResponse> {
    const request = Object.assign(new EventEmitter(), {
      method,
      url,
      headers: { host: "127.0.0.1:3080", ...headers }
    }) as unknown as IncomingMessage;
    let status = 200;
    let responseHeaders: Record<string, string | number> = {};
    const chunks: Buffer[] = [];
    let resolveDone!: () => void;
    const done = new Promise<void>((accept) => { resolveDone = accept; });
    const emitter = new EventEmitter();
    const response = Object.assign(emitter, {
      writableEnded: false,
      destroyed: false,
      headersSent: false,
      writeHead(code: number, hdrs: Record<string, string | number> = {}) {
        status = code;
        responseHeaders = hdrs;
        this.headersSent = true;
        return this;
      },
      write(chunk: Buffer | string) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        return true;
      },
      end(chunk?: Buffer | string) {
        if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        this.writableEnded = true;
        emitter.emit("finish");
        emitter.emit("close");
        resolveDone();
        return this;
      }
    }) as unknown as ServerResponse;
    await handler(request, response);
    await done;
    return { status, headers: responseHeaders, body: Buffer.concat(chunks) };
  }

  async function invokeApi(method: string, url: string, headers: Record<string, string> = {}): Promise<MockResponse> {
    const parsed = new URL(url, "http://127.0.0.1:3080");
    const route = fetchRoutes.get(parsed.pathname);
    if (route === undefined) {
      return { status: 404, headers: {}, body: Buffer.from(JSON.stringify({ code: "test/not-registered", message: "Not found" })) };
    }
    const reqHeaders = new Headers({ host: "127.0.0.1:3080", ...headers });
    const res = await route.fetch(new Request(parsed.toString(), { method, headers: reqHeaders }));
    const responseHeaders: Record<string, string> = {};
    res.headers.forEach((value, key) => { responseHeaders[key] = value; });
    const body = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: responseHeaders, body };
  }

  return { invoke, invokeApi, events, logError, previewSecret, connection, fetchRoutes, indexInjectListeners, requestListeners, dispose, lookupResolve, live };
}

describe("workspace route security, media, scanning, and preflight", () => {
  it("mounts non-game endpoints exclusively on DSH connection.fetch and rejects non-preview webServer paths", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-auth-"));
    tempDirs.push(root);
    await mkdir(join(root, "正文"));
    await writeFile(join(root, "正文", "第001章.md"), "# 第一章\n");

    const harness = createHarness(root, makeLocalFs(root));

    // Legacy /oh-story/* non-game paths are no longer served on webServer.register.
    const legacyWorkspace = await harness.invoke("GET", "/oh-story/workspace?sessionId=sess-1");
    expect(legacyWorkspace.status).toBe(404);
    const legacyConfig = await harness.invoke("GET", "/oh-story/config");
    expect(legacyConfig.status).toBe(404);

    // Canonical /api/oh-story/* routes run through connection.fetch.register.
    const apiWorkspace = await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1");
    expect(apiWorkspace.status).toBe(200);
    const payload = JSON.parse(apiWorkspace.body.toString("utf8")) as WorkspacePayload;
    expect(payload.truncated).toBe(false);
    expect(payload.files.map((file) => file.path)).toEqual(["正文/第001章.md"]);
  });

  it("reads every numbered pass of a video project and goes by the times on disk", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "oh-story-route-film-")));
    tempDirs.push(root);
    const project = "video-recaps/老收音机";
    const put = async (path: string, content: string, seconds: number): Promise<void> => {
      const target = join(root, path);
      await mkdir(join(target, ".."), { recursive: true });
      await writeFile(target, content);
      await utimes(target, seconds, seconds);
    };
    const check = (film: string, timeline: string, size: number) => JSON.stringify({
      schema_version: 1, media: `${project}/work/out/${film}`, timeline: `${project}/work/${timeline}`, ok: true,
      checks: { container_valid: { status: "pass", detail: "mov", evidence: { size_bytes: size } } }, review_hints: []
    });
    const timeline = (text: string) => JSON.stringify({ schema_version: 3, sources: {}, video: [], audio: { narration: [{ id: "n1", at: 0, duration: 2, text }] }, subtitles: [{ start: 0, end: 2, text }] });
    await put("老收音机.mp4", "source", 1);
    await put("备忘.txt", "x", 1);
    await put(`${project}/解说稿.md`, "# 解说稿", 5);
    // Alphabetically last and made first: only the time says it is the old one.
    await put(`${project}/work/timeline.json`, timeline("旧句"), 10);
    await put(`${project}/work/out/片子_预览.mp4`, "first film", 11);
    await put(`${project}/work/check.json`, check("片子_预览.mp4", "timeline.json", 10), 12);
    // Kept from an earlier render of the second film: only its time says so.
    await put(`${project}/work/out/片子_定稿.srt`, "1\n00:00:00,000 --> 00:00:02,000\n更早的一句\n", 15);
    await put(`${project}/work/timeline_v2.json`, timeline("新句"), 20);
    await put(`${project}/work/out/片子_定稿.mp4`, "second film!", 21);
    await put(`${project}/work/check_v2.json`, check("片子_定稿.mp4", "timeline_v2.json", 12), 22);
    await put(`${project}/work/out/prev_v2.mp4`, "set aside", 99);

    const harness = createHarness(root, makeLocalFs(root));
    const payload = JSON.parse((await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1")).body.toString("utf8")) as WorkspacePayload;
    expect(payload.footage).toEqual(["老收音机.mp4"]);
    expect(payload.files.map((file) => file.path)).toContain(`${project}/解说稿.md`);
    expect(payload.videos[0]).toMatchObject({
      timelinePath: `${project}/work/timeline_v2.json`,
      subtitle: { path: `${project}/work/timeline_v2.json`, from: "timeline" },
      qualityCheck: { path: `${project}/work/check_v2.json`, stale: false }
    });
    expect(payload.videos[0]?.previews.find((item) => item.role === "final")?.path).toBe(`${project}/work/out/片子_定稿.mp4`);
    expect(payload.videos[0]?.narrative?.segments.map((segment) => segment.text)).toEqual(["新句"]);

    // The first film rendered again under its own name is the last one made, and not checked yet.
    await put(`${project}/work/out/片子_预览.mp4`, "first film, again", 40);
    const later = JSON.parse((await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1")).body.toString("utf8")) as WorkspacePayload;
    expect(later.videos[0]).toMatchObject({ stageLabel: { zh: "成片待体检" }, qualityCheck: { stale: true } });
    expect(later.videos[0]?.previews.find((item) => item.role === "final")?.path).toBe(`${project}/work/out/片子_预览.mp4`);
  });

  it("exports the film's own subtitles while an edited line is not voiced again", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "oh-story-route-srt-")));
    tempDirs.push(root);
    const work = "video-recaps/老收音机/work";
    await mkdir(join(root, work, "out"), { recursive: true });
    const put = async (path: string, content: string, seconds: number): Promise<void> => {
      await writeFile(join(root, work, path), content);
      await utimes(join(root, work, path), seconds, seconds);
    };
    const timeline = (text: string) => JSON.stringify({ schema_version: 3, sources: {}, video: [], audio: { narration: [{ id: "n1", at: 0, duration: 2, text }] }, subtitles: [{ start: 0, end: 2, text: "屋子里响起一句话。" }] });
    // The line heard in the original sound is only in the file.
    const srt = "1\n00:00:00,000 --> 00:00:02,000\n屋子里响起一句话。\n\n2\n00:00:03,550 --> 00:00:05,123\n【收音机里的声音】丫头，别哭。\n";
    await put("out/final_v2.srt", srt, 10);
    await put("out/final_v2.mp4", "film", 11);
    await put("timeline_v2.json", timeline("屋子里，忽然有人说话。"), 50);
    const harness = createHarness(root, makeLocalFs(root));
    const project = async () => (JSON.parse((await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1")).body.toString("utf8")) as WorkspacePayload).videos[0];
    expect(await project()).toMatchObject({ unvoiced: [0], subtitle: { path: `${work}/out/final_v2.srt`, from: "file" } });
    // Left over from an earlier render: the timeline still knows what this film says.
    await put("out/final_v2.srt", srt.replace("响起一句话", "静了下来"), 10);
    expect((await project())?.subtitle).toMatchObject({ path: `${work}/timeline_v2.json`, from: "timeline" });
  });

  it("calls a game unfinished until every stylesheet and script its page loads is there", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-unfinished-"));
    tempDirs.push(root);
    const app = join(root, "game-adaptations", "demo", "build", "app");
    await mkdir(join(app, "js"), { recursive: true });
    await writeFile(join(app, "index.html"), `<!doctype html><head>
      <!-- <script src="old.js"></script> --><link rel="icon" href="icon.png"><link rel="stylesheet" href="./styles.css?v=2">
      <link href="https://fonts.example/a.css" rel="stylesheet"></head>
      <body><script>const tag = '<script src="not-a-tag.js">';</script><script type="module" src='js/%E4%B8%BB.js'></script></body>`);
    const harness = createHarness(root, makeLocalFs(root));
    const project = async () => (JSON.parse((await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1")).body.toString("utf8")) as WorkspacePayload).games[0];
    expect(await project()).toMatchObject({ previewReady: true, previewUnfinished: true });
    await writeFile(join(app, "styles.css"), "body{}");
    expect(await project()).toMatchObject({ previewUnfinished: true });
    await writeFile(join(app, "js", "主.js"), "1");
    expect(await project()).toMatchObject({ previewReady: true, previewUnfinished: false });
    // The preview serves the build from a folder of its own, so this address leads out of it.
    await writeFile(join(app, "index.html"), '<script src="/js/主.js"></script>');
    expect(await project()).toMatchObject({ previewUnfinished: true });
  });

  it("serves the shadowed-Skill report for a top-level session's Agent and workspace", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-shadows-"));
    tempDirs.push(root);
    const report = { complete: true, shadows: [{ name: "story", provider: "skill-filesystem", source: "project-agents", path: `${root}/.agents/skills/story/SKILL.md`, target: `${root}/.agents/skills/story` }] };
    const skillShadows = vi.fn(async () => report);
    const harness = createHarness(root, makeLocalFs(root), { skillShadows });
    const response = await harness.invokeApi("GET", "/api/oh-story/skill-shadows?sessionId=sess-1");
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body.toString("utf8"))).toEqual(report);
    expect(skillShadows).toHaveBeenCalledWith(expect.objectContaining({ session: expect.objectContaining({ header: expect.objectContaining({ cwd: root }) }) }), root, expect.any(AbortSignal));
    expect((await harness.invokeApi("GET", "/api/oh-story/skill-shadows?sessionId=missing")).status).toBe(404);
    expect((await harness.invokeApi("GET", "/api/oh-story/skill-shadows")).status).toBe(400);
    expect(skillShadows).toHaveBeenCalledOnce();

    const child = createHarness(root, makeLocalFs(root), { skillShadows, header: { origin: "subagent", parentSession: "parent" } });
    expect((await child.invokeApi("GET", "/api/oh-story/skill-shadows?sessionId=sess-1")).status).toBe(403);
    expect(skillShadows).toHaveBeenCalledOnce();
  });

  it("registers the API only through the injected connection service and withdraws it on dispose", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-dispose-"));
    tempDirs.push(root);
    const harness = createHarness(root, makeLocalFs(root));
    expect([...harness.fetchRoutes.keys()].sort()).toEqual([
      "/api/oh-story/archetypes",
      "/api/oh-story/book-words",
      "/api/oh-story/drama-preflight",
      "/api/oh-story/file",
      "/api/oh-story/media",
      "/api/oh-story/media-settings",
      "/api/oh-story/skill-shadows",
      "/api/oh-story/video-preflight",
      "/api/oh-story/workspace"
    ].sort());
    await harness.dispose();
    expect(harness.fetchRoutes.size).toBe(0);
  });

  // An ordinary Session can name the one it came from as parentSession, such as a rewind (origin
  // "rewind", left by the removed 0.3.0-alpha.1 rewind bundle); DSH lists and uses it like any other.
  // Subagent and side children stay closed, also when no parent is recorded.
  it.each([
    [{ origin: "rewind", parentSession: "sess-0" }, 200],
    [{ origin: "subagent", parentSession: "sess-0" }, 403],
    [{ origin: "side", parentSession: "sess-0" }, 403],
    [{ origin: "side" }, 403],
    [{ origin: "subagent" }, 403],
    [{ parentSession: "sess-0" }, 200]
  ])("opens the creative editor by Session origin %o", async (header, status) => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-origin-"));
    tempDirs.push(root);
    const harness = createHarness(root, makeLocalFs(root), { header });
    const response = await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1");
    expect(response.status).toBe(status);
  });

  it("serves signed-token game previews to opaque-origin iframes with HTML error bridge and Range 206 audio/video", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-preview-"));
    tempDirs.push(root);
    const appDir = join(root, "game-adaptations", "demo", "build", "app");
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, "index.html"), "<!doctype html><html><head><title>Demo</title></head><body>OK</body></html>");
    await writeFile(join(appDir, "main.js"), "console.log('hi');");
    await writeFile(join(appDir, "bgm.wav"), Buffer.from("0123456789abcdef"));

    const harness = createHarness(root, makeLocalFs(root));

    // Unsigned or tampered tokens are rejected even with valid Host.
    const unsigned = await harness.invoke("GET", "/oh-story/game-preview/example/jin-ping-mei/index.html");
    expect(unsigned.status).toBe(403);

    // Mint previewUrl via authenticated /api/oh-story/workspace
    const ws = await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1");
    const payload = JSON.parse(ws.body.toString("utf8")) as WorkspacePayload;
    const previewUrl = payload.games[0]?.previewUrl;
    expect(previewUrl).toBeDefined();

    // Opaque-origin sandboxed iframe loads index.html, module script, and ranged WAV without dsh-auth cookie.
    const htmlRes = await harness.invoke("GET", previewUrl!, {
      origin: "null",
      "sec-fetch-site": "cross-site"
    });
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.body.toString("utf8")).toContain("oh-story:game-preview-error");
    expect(String(htmlRes.headers["content-security-policy"])).toContain("https://127.0.0.1:* https://localhost:*");

    const basePrefix = previewUrl!.slice(0, -"/index.html".length);
    const scriptRes = await harness.invoke("GET", `${basePrefix}/main.js`, {
      origin: "null",
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "cors",
      "sec-fetch-dest": "script"
    });
    expect(scriptRes.status).toBe(200);
    expect(scriptRes.body.toString("utf8")).toBe("console.log('hi');");

    const wavRange = await harness.invoke("GET", `${basePrefix}/bgm.wav`, {
      origin: "null",
      "sec-fetch-site": "cross-site",
      range: "bytes=4-9"
    });
    expect(wavRange.status).toBe(206);
    expect(wavRange.headers["content-type"]).toBe("audio/wav");
    expect(wavRange.headers["content-range"]).toBe("bytes 4-9/16");
    expect(wavRange.headers["content-security-policy"]).toBeDefined();
    expect(wavRange.body.toString("utf8")).toBe("456789");

    const wavHead = await harness.invoke("HEAD", `${basePrefix}/bgm.wav`, { origin: "null", "sec-fetch-site": "cross-site" });
    expect(wavHead.status).toBe(200);
    expect(wavHead.body.byteLength).toBe(0);

    // Expired token rejected with 401.
    const expiredToken = mintPreviewToken(harness.previewSecret, {
      sessionId: "sess-1",
      root: "game-adaptations/demo",
      host: "127.0.0.1:3080",
      exp: Math.floor(Date.now() / 1_000) - 5
    });
    const expiredRes = await harness.invoke("GET", `/oh-story/game-preview/${expiredToken}/index.html`);
    expect(expiredRes.status).toBe(401);
  });

  it("never wakes an Agent for a preview, keeps the preview opaque except on a loopback alias, and refuses unbound tokens", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-preview-live-"));
    tempDirs.push(root);
    const appDir = join(root, "game-adaptations", "demo", "build", "app");
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, "index.html"), "<!doctype html><html><head></head><body>OK</body></html>");
    const harness = createHarness(root, makeLocalFs(root));
    const ws = await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1");
    const previewUrl = (JSON.parse(ws.body.toString("utf8")) as WorkspacePayload).games[0]?.previewUrl;
    expect(previewUrl).toBeDefined();
    harness.lookupResolve.mockClear();

    // M10: the DSH page's own authority gets an opaque document; the loopback alias keeps its origin.
    const sameOrigin = await harness.invoke("GET", previewUrl!, { host: "127.0.0.1:3080" });
    expect(sameOrigin.status).toBe(200);
    expect(String(sameOrigin.headers["content-security-policy"])).not.toContain("allow-same-origin");
    expect(sameOrigin.headers["access-control-allow-origin"]).toBeUndefined();
    const alias = await harness.invoke("GET", previewUrl!, { host: "localhost:3080", "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" });
    expect(alias.status).toBe(200);
    expect(String(alias.headers["content-security-policy"])).toContain("allow-same-origin");
    expect(alias.headers["access-control-allow-origin"]).toBeUndefined();
    // Only an opaque-origin requester gets a CORS grant, and only for its own opaque origin.
    const opaque = await harness.invoke("GET", previewUrl!, { host: "127.0.0.1:3080", origin: "null" });
    expect(opaque.headers["access-control-allow-origin"]).toBe("null");

    // M11: serving a preview never goes through the resuming `agent` lookup.
    expect(harness.lookupResolve).not.toHaveBeenCalled();
    harness.live.clear();
    const cold = await harness.invoke("GET", previewUrl!, { host: "localhost:3080" });
    expect(cold.status).toBe(409);
    expect(JSON.parse(cold.body.toString("utf8"))).toEqual({ code: "oh-story/session-not-live", message: { en: expect.stringContaining("not open"), zh: expect.stringContaining("未打开") } });
    expect(harness.lookupResolve).not.toHaveBeenCalled();

    // A token without a bound Host (as minted before 0.1.33) is refused.
    const payload = Buffer.from(JSON.stringify({ s: "sess-1", r: "game-adaptations/demo", exp: Math.floor(Date.now() / 1_000) + 3_600 })).toString("base64url");
    const signature = createHmac("sha256", harness.previewSecret).update(payload).digest().toString("base64url");
    const unbound = await harness.invoke("GET", `/oh-story/game-preview/${payload}.${signature}/index.html`, { host: "127.0.0.1:3080" });
    expect(unbound.status).toBe(403);
    expect(JSON.parse(unbound.body.toString("utf8")).code).toBe("oh-story/preview-token-invalid");
  });

  it("mints no preview link without a Host to bind it to", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-preview-nohost-"));
    tempDirs.push(root);
    await mkdir(join(root, "game-adaptations", "demo", "build", "app"), { recursive: true });
    await writeFile(join(root, "game-adaptations", "demo", "build", "app", "index.html"), "<!doctype html>");
    const harness = createHarness(root, makeLocalFs(root));
    const route = harness.fetchRoutes.get("/api/oh-story/workspace")!;
    const response = await route.fetch(new Request("http://127.0.0.1:3080/api/oh-story/workspace?sessionId=sess-1", { headers: { host: "bad host" } }));
    const game = (await response.json() as WorkspacePayload).games[0];
    expect(game?.previewReady).toBe(true);
    expect(game?.previewUrl).toBeUndefined();
  });

  it("answers a failure it did not foresee in both languages, and logs what it was", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-internal-"));
    tempDirs.push(root);
    const failure = new Error("disk gone");
    const harness = createHarness(root, { ...makeLocalFs(root), resolve: () => Promise.reject(failure) } as unknown as FileSystem);
    const response = await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1");
    expect(response.status).toBe(500);
    expect(JSON.parse(response.body.toString("utf8"))).toEqual({
      code: "oh-story/internal",
      message: { en: "The Oh Story workspace operation failed.", zh: "Oh Story 工作区操作失败。" }
    });
    expect(harness.logError).toHaveBeenCalledWith("workspace route failed", failure);
    const refusal = new WorkspaceHttpError(400, "bad-request", { en: "The file path is missing.", zh: "缺少文件路径。" });
    expect(refusal.message).toBe("缺少文件路径。");
    await harness.dispose();
  });

  it("answers every error as { code: 'oh-story/<reason>', message } and maps DSH lookup failures to their HTTP meaning", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-errors-"));
    tempDirs.push(root);
    const harness = createHarness(root, makeLocalFs(root));
    const missingPath = await harness.invokeApi("GET", "/api/oh-story/file?sessionId=sess-1");
    expect(missingPath.status).toBe(400);
    expect(JSON.parse(missingPath.body.toString("utf8"))).toEqual({ code: "oh-story/bad-request", message: { en: "The file path is missing.", zh: "缺少文件路径。" } });
    const unknown = await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=nobody");
    expect(JSON.parse(unknown.body.toString("utf8"))).toEqual({ code: "oh-story/session-not-found", message: { en: "The DSH session does not exist.", zh: "DSH 会话不存在。" } });
    const notPreview = await harness.invoke("GET", "/oh-story/elsewhere");
    expect(JSON.parse(notPreview.body.toString("utf8")).code).toBe("oh-story/route-not-found");

    const remoteError = (code: string) => Object.assign(new Error(code), { isDSHRemoteError: true, code });
    for (const [code, status, reason] of [
      ["session/not-found", 404, "session-not-found"],
      ["session/agent-busy", 409, "session-busy"],
      ["session/writer-held", 409, "session-writer-held"],
      ["gateway/internal", 503, "session-unavailable"]
    ] as const) {
      const failing = createHarness(root, makeLocalFs(root), { lookup: () => Promise.reject(remoteError(code)) });
      const response = await failing.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1");
      expect(response.status, code).toBe(status);
      expect(JSON.parse(response.body.toString("utf8")).code, code).toBe(`oh-story/${reason}`);
    }
    // A save that lost a race answers the code the editor's conflict view keys on.
    await mkdir(join(root, "正文"), { recursive: true });
    await writeFile(join(root, "正文", "第001章.md"), "# 一\n");
    const racing = makeLocalFs(root);
    Object.assign(racing, { writeText: vi.fn(() => Promise.reject(new FsError("changed", "FS_NOT_OBSERVED"))) });
    const raced = createHarness(root, racing);
    const save = raced.fetchRoutes.get("/api/oh-story/file")!;
    const conflict = await save.fetch(new Request(`http://127.0.0.1:3080/api/oh-story/file?sessionId=sess-1&path=${encodeURIComponent("正文/第001章.md")}`, {
      method: "PUT",
      headers: { host: "127.0.0.1:3080", "content-type": "application/json" },
      body: JSON.stringify({ content: "# 二\n", baseVersion: "1:1" })
    }));
    expect(conflict.status).toBe(412);
    expect((await conflict.json() as { code: string }).code).toBe("oh-story/stale-version");

    // An error that is not DSH's RemoteError is not mistaken for a missing Session.
    const plain = createHarness(root, makeLocalFs(root), { lookup: () => Promise.reject(Object.assign(new Error("x"), { code: "session/not-found" })) });
    expect((await plain.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1")).status).toBe(503);
  });

  it("tells a refusal of the Session's sandbox from one of the file system", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-denied-"));
    tempDirs.push(root);
    await mkdir(join(root, "正文"));
    await writeFile(join(root, "正文", "第001章.md"), "# 一");
    const answer = async (code: "FS_PERMISSION_DENIED" | "FS_SANDBOX_DENIED"): Promise<unknown> => {
      const fs = makeLocalFs(root);
      Object.assign(fs, { readBytes: () => Promise.reject(new FsError("no", code)) });
      const response = await createHarness(root, fs).invokeApi("GET", `/api/oh-story/file?sessionId=sess-1&path=${encodeURIComponent("正文/第001章.md")}`);
      expect(response.status).toBe(403);
      return JSON.parse(response.body.toString("utf8"));
    };
    // Reading an unreadable file is no matter of what DSH lets the Session change.
    expect(await answer("FS_PERMISSION_DENIED")).toEqual({ code: "oh-story/permission-denied", message: { en: expect.not.stringMatching(/DSH|permission mode/u), zh: expect.not.stringMatching(/DSH|权限模式/u) } });
    expect(await answer("FS_SANDBOX_DENIED")).toEqual({ code: "oh-story/sandbox-denied", message: { en: expect.stringContaining("permission mode"), zh: expect.stringContaining("权限模式") } });
  });

  it("writes a removed document back only while nothing is there, on DSH's own file system", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "oh-story-route-create-")));
    tempDirs.push(root);
    const context = new Context();
    await context.plugin(FsLocal, { cwd: root });
    const harness = createHarness(root, context.get("fs") as FileSystem);
    const path = `/api/oh-story/file?sessionId=sess-1&path=${encodeURIComponent("正文/第一卷/第001章.md")}`;
    const save = async (body: object) => harness.fetchRoutes.get("/api/oh-story/file")!.fetch(new Request(`http://127.0.0.1:3080${path}`, {
      method: "POST", headers: { host: "127.0.0.1:3080", "content-type": "application/json" }, body: JSON.stringify(body)
    }));
    const file = join(root, "正文", "第一卷", "第001章.md");
    const created = await save({ content: "我的稿子", create: true });
    expect(created.status).toBe(200);
    expect(await readFile(file, "utf8")).toBe("我的稿子");
    // The version it answers with is the one the next save needs.
    const { version } = await created.json() as { version: string };
    expect((await save({ content: "接着写", baseVersion: version })).status).toBe(200);
    const again = await save({ content: "另一份", create: true });
    expect(again.status).toBe(412);
    expect(await again.json()).toMatchObject({ code: "oh-story/stale-version" });
    expect(await readFile(file, "utf8")).toBe("接着写");

    // The folder that would prove the project is gone too, so the file would come back where nothing lists it.
    const lost = await harness.fetchRoutes.get("/api/oh-story/file")!.fetch(new Request(`http://127.0.0.1:3080/api/oh-story/file?sessionId=sess-1&path=${encodeURIComponent("替嫁夜/设定集/人物.md")}`, {
      method: "POST", headers: { host: "127.0.0.1:3080", "content-type": "application/json" }, body: JSON.stringify({ content: "沈栀", create: true })
    }));
    expect(lost.status).toBe(409);
    expect(await lost.json()).toEqual({ code: "oh-story/drama-project-gone", message: { en: expect.stringMatching(/"替嫁夜".*is gone.*"Copy draft"/u), zh: expect.stringMatching(/「替嫁夜」已经不在了.*「复制草稿」/u) } });
    await expect(access(join(root, "替嫁夜"))).rejects.toThrow();
  });

  it("keeps a file's byte-order mark and line endings across consecutive saves", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-bom-"));
    tempDirs.push(root);
    await mkdir(join(root, "正文"));
    const file = join(root, "正文", "第001章.md");
    await writeFile(file, "\uFEFF# 一\r\n");
    const fs = makeLocalFs(root);
    const writeText = vi.fn(async (target: FsTarget, content: string) => {
      await writeFile(target.displayPath, content);
      // DSH documents `after` as LF-normalized.
      return { after: content.replaceAll("\r\n", "\n"), version: "saved" };
    });
    Object.assign(fs, { writeText });
    const harness = createHarness(root, fs);
    const path = `/api/oh-story/file?sessionId=sess-1&path=${encodeURIComponent("正文/第001章.md")}`;
    const opened = JSON.parse((await harness.invokeApi("GET", path)).body.toString("utf8")) as { content: string; version: string };
    expect(opened.content).toBe("# 一\r\n");
    const save = async (content: string): Promise<Response> => await harness.fetchRoutes.get("/api/oh-story/file")!.fetch(new Request(`http://127.0.0.1:3080${path}`, {
      method: "PUT",
      headers: { host: "127.0.0.1:3080", "content-type": "application/json" },
      body: JSON.stringify({ content, baseVersion: opened.version })
    }));
    let saved = opened.content;
    for (const typed of ["# 二\n", "# 二\n三\n"]) {
      const result = await (await save(editedContent(saved, typed))).json() as { content: string; bytes: number };
      saved = result.content;
      expect(saved).toBe(typed.replaceAll("\n", "\r\n"));
      const onDisk = await readFile(file);
      expect(onDisk.toString("utf8")).toBe(`\uFEFF${saved}`);
      expect(result.bytes).toBe(onDisk.byteLength);
    }

    // The mark counts towards the size limit, so a saved file can always be opened again.
    writeText.mockClear();
    expect((await save("a".repeat(1_048_576))).status).toBe(413);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("rejects symlinks and dotfiles in creativeTarget and uses readByteRange for remote media ranges", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-fs-"));
    tempDirs.push(root);
    await mkdir(join(root, "正文"));
    await mkdir(join(root, "剧集", "EP001"), { recursive: true });
    await writeFile(join(root, "secrets.json"), "{\"token\":\"nope\"}");
    await symlink(join(root, "secrets.json"), join(root, "正文", "leak.json"));
    await writeFile(join(root, "正文", ".hidden.md"), "hidden");
    await writeFile(join(root, "剧集", "EP001", "clip.mp4"), Buffer.from("abcdefghijklmnop"));

    const readByteRangeSpy = vi.fn(async (target: FsTarget, range: { offset: number; length: number }) => {
      const data = await readFile(target.displayPath);
      return data.subarray(range.offset, range.offset + range.length);
    });
    const fs = makeLocalFs(root, { remote: true, readByteRangeSpy });
    const harness = createHarness(root, fs);

    const symlinkRead = await harness.invokeApi("GET", "/api/oh-story/file?sessionId=sess-1&path=正文%2Fleak.json");
    expect(symlinkRead.status).toBe(403);

    const hiddenRead = await harness.invokeApi("GET", "/api/oh-story/file?sessionId=sess-1&path=正文%2F.hidden.md");
    expect(hiddenRead.status).toBe(403);

    const rangeMedia = await harness.invokeApi(
      "GET",
      `/api/oh-story/media?sessionId=sess-1&path=${encodeURIComponent("剧集/EP001/clip.mp4")}`,
      { range: "bytes=2-6" }
    );
    expect(rangeMedia.status).toBe(206);
    expect(rangeMedia.body.toString("utf8")).toBe("cdefg");
    expect(readByteRangeSpy).toHaveBeenCalledTimes(1);
    expect(readByteRangeSpy).toHaveBeenCalledWith(expect.anything(), { offset: 2, length: 5 }, expect.any(AbortSignal));
    expect(fs.readBytes).not.toHaveBeenCalled();
  });

  it("skips node_modules, avoids symlink cycles, and discovers v0.11.0 story directories and multi-book workspaces", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-scan-"));
    tempDirs.push(root);
    await mkdir(join(root, "game-adaptations", "demo", "build", "app", "node_modules", "pkg"), { recursive: true });
    await writeFile(join(root, "game-adaptations", "demo", "build", "app", "index.html"), "<html></html>");
    await writeFile(join(root, "game-adaptations", "demo", "build", "app", "node_modules", "pkg", "index.js"), "x");
    await mkdir(join(root, "正文"));
    await writeFile(join(root, "正文", "第001章.md"), "# 1\n");
    await symlink(join(root, "正文"), join(root, "正文", "loop"));
    await mkdir(join(root, "拆文库", "样本书"), { recursive: true });
    await writeFile(join(root, "拆文库", "样本书", "报告.md"), "# 拆文\n");
    await mkdir(join(root, "扫榜", "20261122"), { recursive: true });
    await writeFile(join(root, "扫榜", "20261122", "选题决策.md"), "# 选题\n");
    await mkdir(join(root, "封面"), { recursive: true });
    await writeFile(join(root, "封面", "cover.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await writeFile(join(root, "发布资料-番茄.md"), "# 发布\n");
    await mkdir(join(root, "第二本书", "正文"), { recursive: true });
    await writeFile(join(root, "第二本书", "正文", "第001章.md"), "# 第二本书\n");

    const harness = createHarness(root, makeLocalFs(root));
    const res = await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1");
    expect(res.status).toBe(200);
    const payload = JSON.parse(res.body.toString("utf8")) as WorkspacePayload;
    const paths = payload.files.map((file) => file.path);
    expect(paths.some((path) => path.includes("node_modules"))).toBe(false);
    expect(paths).toEqual(expect.arrayContaining([
      "game-adaptations/demo/build/app/index.html",
      "正文/第001章.md",
      "拆文库/样本书/报告.md",
      "扫榜/20261122/选题决策.md",
      "封面/cover.png",
      "发布资料-番茄.md",
      "第二本书/正文/第001章.md"
    ]));
    expect(payload.truncated).toBe(false);
  });

  it("lists 第一章 first, counts loose chapters without making the workspace creative, and titles the short story", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-loose-"));
    tempDirs.push(root);
    const harness = createHarness(root, makeLocalFs(root));
    const list = async (): Promise<WorkspacePayload> => JSON.parse((await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1")).body.toString("utf8")) as WorkspacePayload;
    for (const name of ["README.md", "01-intro.md", "package.json"]) await writeFile(join(root, name), "x");
    expect(await list()).toMatchObject({ files: [], looseChapters: 0 });
    for (const name of ["第一章 雨.txt", "第二章 晴.txt", "第三章 雪.md"]) await writeFile(join(root, name), "雨");
    await mkdir(join(root, "第四章.txt"));
    expect(await list()).toMatchObject({ files: [], games: [], videos: [], looseChapters: 3 });
    for (const name of ["楔子.txt", "番外 旧事.txt"]) await writeFile(join(root, name), "雨");
    expect(await list()).toMatchObject({ files: [], looseChapters: 5 });

    await mkdir(join(root, "正文"));
    for (const numeral of ["一", "二", "三", "八", "十", "十二"]) await writeFile(join(root, "正文", `第${numeral}章.md`), "雨");
    await writeFile(join(root, "正文.md"), "# 《外婆死过三回》\n\n雨");
    const listed = await list();
    expect(listed.files.map(({ path }) => path).filter((path) => path.startsWith("正文/"))).toEqual(["一", "二", "三", "八", "十", "十二"].map((numeral) => `正文/第${numeral}章.md`));
    expect(listed.shortStoryTitle).toBe("外婆死过三回");
  });

  it("adds up one book's chapters, and reads again only those that changed", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-words-"));
    tempDirs.push(root);
    for (const directory of ["正文/第一卷", "大纲", "青云志/正文"]) await mkdir(join(root, directory), { recursive: true });
    await writeFile(join(root, "正文", "第一卷", "第一章.txt"), "第一章 雨夜\n\n雨，下了。");
    await writeFile(join(root, "正文", "第二章.md"), "# 第二章\n\n天亮！");
    await writeFile(join(root, "正文", "第三章.txt"), Buffer.from([0xd3, 0xea]));
    await writeFile(join(root, "大纲", "大纲.md"), "不算正文");
    await writeFile(join(root, "青云志", "正文", "第1章.md"), "另一本书");
    const fs = makeLocalFs(root);
    const harness = createHarness(root, fs);
    const count = async (book: string): Promise<unknown> => JSON.parse((await harness.invokeApi("GET", `/api/oh-story/book-words?sessionId=sess-1&book=${encodeURIComponent(book)}`)).body.toString("utf8"));
    expect(await count("")).toEqual({ chapters: 3, words: 8, unread: 1 });
    expect(await count("青云志")).toEqual({ chapters: 1, words: 4, unread: 0 });
    expect(await count("../other")).toEqual({ chapters: 0, words: 0, unread: 0 });

    await writeFile(join(root, "正文", "第二章.md"), "# 第二章\n\n天亮了！");
    const readBytes = vi.mocked(fs.readBytes);
    readBytes.mockClear();
    expect(await count("")).toEqual({ chapters: 3, words: 9, unread: 1 });
    expect(readBytes.mock.calls.map(([target]) => target.displayPath.split(/[/\\]/u).at(-1)).sort()).toEqual(["第三章.txt", "第二章.md"].sort());
  });

  it("lists short-drama projects in folders of the workspace beside one at its root, and guards their paths", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "oh-story-route-drama-")));
    const outside = await realpath(await mkdtemp(join(tmpdir(), "oh-story-route-outside-")));
    tempDirs.push(root, outside);
    const put = async (path: string, content = "x"): Promise<void> => {
      await mkdir(join(root, path, ".."), { recursive: true });
      await writeFile(join(root, path), content);
    };
    await put("short-drama.json", "{}");
    await put("剧集/EP001/剧本.md");
    await put("替嫁夜/short-drama.json", "{ broken");
    await put("替嫁夜/剧集/EP001/剧本.md", "第一集");
    await put("替嫁夜/剧集/EP001/制作成果/SHOT-1/a.png");
    await put("替嫁夜/交付/甲方版.pdf");
    await put("替嫁夜/交付/甲方版.docx");
    await put("替嫁夜/输入/原著.pdf");
    await put("替嫁夜/.short-drama/state.json", "{}");
    await put("替嫁夜/备忘.md");
    // Started without upstream's settings file: its episodes say what it is.
    await put("第二部/剧集/EP001/剧本.md");
    // A folder that only shares a common name is not a project.
    await put("普通资料/输入/a.md");
    await put("我的小说/正文/第001章.md");
    await put("我的小说/设定集/人物.md");
    await put("第二部/项目开发/大纲.md");
    await put("合集/更深/剧集/EP001/剧本.md");
    await symlink(join(outside), join(root, "替嫁夜", "设定集"));
    await writeFile(join(outside, "secret.md"), "secret");

    const fs = makeLocalFs(root);
    const harness = createHarness(root, fs);
    const payload = JSON.parse((await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1")).body.toString("utf8")) as WorkspacePayload;
    // An ordinary folder may hold thousands of files, and this request runs again on every refresh.
    expect(vi.mocked(fs.listDir).mock.calls.filter(([target]) => target.displayPath === join(root, "普通资料"))).toHaveLength(1);
    expect(payload.files.map((file) => file.path).sort()).toEqual([
      "short-drama.json", "剧集/EP001/剧本.md",
      "替嫁夜/short-drama.json", "替嫁夜/剧集/EP001/剧本.md", "替嫁夜/剧集/EP001/制作成果/SHOT-1/a.png", "替嫁夜/交付/甲方版.pdf", "替嫁夜/交付/甲方版.docx",
      "第二部/剧集/EP001/剧本.md", "第二部/项目开发/大纲.md", "我的小说/正文/第001章.md"
    ].sort());
    expect(payload.files.find((file) => file.path.endsWith(".pdf"))).toMatchObject({ kind: "media", mimeType: "application/pdf" });
    expect(payload.metadataErrors).toEqual([{ en: "替嫁夜/short-drama.json is not valid JSON.", zh: "替嫁夜/short-drama.json 不是有效的 JSON。" }]);

    const read = async (route: "file" | "media", path: string) => (await harness.invokeApi("GET", `/api/oh-story/${route}?sessionId=sess-1&path=${encodeURIComponent(path)}`)).status;
    expect(await read("file", "替嫁夜/剧集/EP001/剧本.md")).toBe(200);
    expect(await read("file", "替嫁夜/short-drama.json")).toBe(200);
    expect(await read("file", "第二部/项目开发/大纲.md")).toBe(200);
    expect(await read("media", "替嫁夜/剧集/EP001/制作成果/SHOT-1/a.png")).toBe(200);
    for (const path of [
      "替嫁夜/备忘.md", "替嫁夜/.short-drama/state.json", "替嫁夜/设定集/secret.md", "替嫁夜/剧集/../备忘.md", "node_modules/剧集/EP001/剧本.md",
      ".hidden/剧集/EP001/剧本.md", "合集/更深/剧集/EP001/剧本.md", "../剧集/EP001/剧本.md",
      // Not listed either: nothing says that these folders hold a short drama.
      "普通资料/输入/a.md", "我的小说/设定集/人物.md", "没有这个/设定集/人物.md"
    ]) expect(await read("file", path), path).toBe(403);
    // DSH's viewer reads a delivery itself.
    expect(await read("media", "替嫁夜/交付/甲方版.pdf")).toBe(415);
  });

  // Every refresh runs the real Host probes (python, ffmpeg, whisper…) again, nine rounds in all; a
  // busy macOS or Windows runner has needed more than Vitest's default 5 seconds for that.
  it("refreshes both preflights immediately after an authenticated change or a DSH credential event", async () => {
    const { service, stored } = mediaCredentials({ OPENAI_API_KEY: "inherited-key" });
    const harness = createHarness(".", makeLocalFs("."), { credentials: service });
    const route = harness.fetchRoutes.get("/api/oh-story/media-settings")!;
    expect(route.methods).toEqual(["POST"]);
    const update = (action: string, name: string, value?: string) => route.fetch(new Request("http://localhost" + route.path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, name, value })
    }));
    const check = async (source: string) => {
      for (const kind of ["drama", "video"]) {
        const response = await harness.invokeApi("GET", `/api/oh-story/${kind}-preflight`);
        expect(response.status).toBe(200);
        const body = response.body.toString();
        expect(body).not.toMatch(/inherited-key|private-key|private-preview|private-url/u);
        expect(JSON.parse(body)).toMatchObject({ writable: true, settings: { OPENAI_API_KEY: { configured: true, secret: true, source } } });
      }
    };
    await check("environment");
    const saved = await update("save", "OPENAI_API_KEY", "private-key");
    expect(saved.status).toBe(200);
    expect(saved.headers.get("cache-control")).toBe("no-store");
    expect(await saved.json()).toEqual({ writable: true, settings: { OPENAI_API_KEY: { configured: true, secret: true, source: "stored" } } });
    await check("stored");
    expect((await update("save", "INDEX_TTS_ENDPOINT", "https://private-url.example/tts")).ok).toBe(true);
    const video = await harness.invokeApi("GET", "/api/oh-story/video-preflight");
    expect(JSON.parse(video.body.toString())).toMatchObject({ tts: { indexTts: true } });
    expect((await update("remove", "OPENAI_API_KEY")).ok).toBe(true);
    await check("environment");
    stored.set("OPENAI_API_KEY", "private-key");
    harness.events.emit("credentials/reference-updated", "OPENAI_API_KEY");
    await check("stored");
    expect((await update("save", "DEEPSEEK_API_KEY", "private-key")).status).toBe(400);
    expect((await update("invalid", "OPENAI_API_KEY")).status).toBe(400);
    expect((await update("save", "OPENAI_API_KEY", " ")).status).toBe(400);
    await harness.dispose();
  }, 30_000);

  it("does not send credential lookup failures to the route logger or the browser", async () => {
    const { service } = mediaCredentials();
    service.describe = async () => { throw new Error("provider echoed private-key"); };
    const harness = createHarness(".", makeLocalFs("."), { credentials: service });
    const res = await harness.invokeApi("GET", "/api/oh-story/video-preflight");
    expect(res.status).toBe(500);
    expect(harness.logError).not.toHaveBeenCalled();
    expect(res.body.toString()).toContain("oh-story/media-setting-read-failed");
    expect(res.body.toString()).not.toContain("private-key");
    await harness.dispose();
  });

  it("refuses writes without a credential service and suppresses provider error details", async () => {
    const { service } = mediaCredentials();
    service.set = async () => { throw new Error("provider echoed private-key"); };
    for (const credentials of [undefined, service]) {
      const harness = createHarness(".", makeLocalFs("."), { credentials });
      const route = harness.fetchRoutes.get("/api/oh-story/media-settings")!;
      const response = await route.fetch(new Request("http://localhost" + route.path, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "save", name: "ARK_API_KEY", value: "private-key" })
      }));
      expect(response.status).toBe(credentials === undefined ? 409 : 500);
      expect(await response.text()).not.toContain("private-key");
      await harness.dispose();
    }
  });

  it("reports Video Recap 0.8.0 local-first TTS/ASR preflight without dead MiMo checks", async () => {
    const status = await probeVideoPreflight({
      platform: "darwin",
      env: {
        FISH_AUDIO_API_KEY: "fish-key",
        OPENAI_API_KEY: "sk-openai",
        TTS_API_URL: "https://api.openai.com/v1/audio/speech",
        INDEX_TTS_ENDPOINT: "http://127.0.0.1:9880/tts",
        ASR_API_URL: "https://asr.example/v1/audio/transcriptions",
        ASR_API_KEY: "asr-key"
      },
      probeCommand: async (command, args) => {
        if (command === "python3" && args[0] === "--version") return "Python 3.12.2";
        if (command === "ffmpeg" && args[0] === "-version") return "ffmpeg version 7.0";
        if (command === "ffmpeg" && args[1] === "-filters") return " ... subtitles ... ";
        if (command === "ffprobe") return "ffprobe version 7.0";
        return undefined;
      },
      hasCommand: async (name) => name === "say" || name === "faster-whisper"
    });
    expect(status).toEqual({
      writable: false,
      settings: expect.objectContaining({ OPENAI_API_KEY: { configured: true, source: "environment", secret: true } }),
      python: { ok: true, version: "3.12.2", minimum: "3.10" },
      ffmpeg: { ok: true, subtitles: true },
      ffprobe: { ok: true },
      tts: {
        local: { ok: true, engine: "say" },
        fish: true,
        openai: true,
        openaiApiKey: true,
        indexTts: true,
        indexTtsVoice: false
      },
      asr: {
        localWhisper: { ok: true, cli: "faster-whisper" },
        remote: true
      },
      // Every set key is one DSH scrubs from the Agent's shell; names only, never values.
      hostOnlyKeys: ["FISH_AUDIO_API_KEY", "OPENAI_API_KEY", "ASR_API_KEY"]
    });
    expect("credentials" in status).toBe(false);
    expect(JSON.stringify(status)).not.toContain("sk-openai");

    // OpenAI auto-select requires both OPENAI_API_KEY and TTS_API_URL; IndexTTS rejects userinfo `@` and non-http(s);
    // whisper-cli requires WHISPER_MODEL_PATH to be an existing regular file.
    const linuxStatus = await probeVideoPreflight({
      platform: "linux",
      env: {
        FISH_API_KEY: "fish-primary",
        OPENAI_API_KEY: "sk-only-key",
        INDEX_TTS_ENDPOINT: "http://user@127.0.0.1:9880/tts",
        WHISPER_MODEL_PATH: "/models/ggml-base.bin"
      },
      isFile: async (path) => path === "/models/ggml-base.bin",
      hasCommand: async (name) => name === "espeak-ng" || name === "whisper-cli"
    });
    expect(linuxStatus.tts).toEqual({
      local: { ok: true, engine: "espeak-ng" },
      fish: true,
      openai: false,
      openaiApiKey: true,
      indexTts: false,
      indexTtsVoice: false
    });
    expect(linuxStatus.asr).toEqual({
      localWhisper: { ok: true, cli: "whisper-cli" },
      remote: false
    });

    // Missing WHISPER_MODEL_PATH file on disk reports localWhisper unavailable; Windows probes `py -3`.
    const winStatus = await probeVideoPreflight({
      platform: "win32",
      env: { WHISPER_MODEL_PATH: "/nonexistent/ggml-base.bin" },
      isFile: async () => false,
      probeCommand: async (command, args) => {
        if (command === "py" && args[0] === "-3" && args[1] === "--version") return "Python 3.11.8";
        return undefined;
      },
      hasCommand: async (name) => name === "whisper-cli"
    });
    expect(winStatus.python).toEqual({ ok: true, version: "3.11.8", minimum: "3.10" });
    expect(winStatus.asr.localWhisper).toEqual({ ok: false, cli: undefined });
  });

  it("mounts non-game endpoints on DSH connection.fetch.register and avoids duplicate trustedHosts fence", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-conn-fetch-"));
    tempDirs.push(root);
    const appDir = join(root, "game-adaptations", "demo", "build", "app");
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, "index.html"), "<!doctype html><html><head><script type=\"module\" src=\"./m.js\"></script></head><body>ok</body></html>");
    await writeFile(join(appDir, "sprite.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
    await mkdir(join(root, "系列", "第一部", "追踪"), { recursive: true });
    await writeFile(join(root, ".active-book"), "系列/第一部\n");
    await writeFile(join(root, "系列", "第一部", "追踪", "_tracking-state.json"), "{broken json");
    await writeFile(join(root, "发布资料.md"), "# 平台发布资料\n");

    const fs = makeLocalFs(root);
    const harness = createHarness(root, fs);

    // All non-game endpoints register on connection.fetch under /api/oh-story/*
    expect([...harness.fetchRoutes.keys()].sort()).toEqual([
      "/api/oh-story/archetypes",
      "/api/oh-story/book-words",
      "/api/oh-story/drama-preflight",
      "/api/oh-story/file",
      "/api/oh-story/media",
      "/api/oh-story/media-settings",
      "/api/oh-story/skill-shadows",
      "/api/oh-story/video-preflight",
      "/api/oh-story/workspace"
    ].sort());
    // /api/oh-story/file strictly obeys DSH ConnectionFetchMethod ('GET' | 'HEAD' | 'POST').
    expect(harness.fetchRoutes.get("/api/oh-story/file")?.methods).toEqual(["GET", "POST"]);
    expect(harness.indexInjectListeners).toHaveLength(0);

    // Remote host admitted by connection.admit succeeds WITHOUT oh-story.trustedHosts duplication,
    // discovers depth-2 .active-book, bare 发布资料.md, and flags multi-book broken _tracking-state.json!
    const wsRoute = harness.fetchRoutes.get("/api/oh-story/workspace")!;
    const remoteWs = await wsRoute.fetch(new Request("http://dsh.internal/api/oh-story/workspace?sessionId=sess-1", {
      headers: { host: "studio.example.com" }
    }));
    expect(remoteWs.status).toBe(200);
    const wsPayload = await remoteWs.json() as WorkspacePayload;
    expect(wsPayload.files.map((f) => f.path)).toEqual(expect.arrayContaining([
      "发布资料.md",
      "系列/第一部/追踪/_tracking-state.json"
    ]));
    expect(wsPayload.metadataErrors).toContainEqual({ en: "系列/第一部/追踪/_tracking-state.json is not valid JSON.", zh: "系列/第一部/追踪/_tracking-state.json 不是有效的 JSON。" });

    // Game preview token minted for `studio.example.com` works on that host without oh-story.trustedHosts,
    // and rejects DNS rebinding to `evil.example` and third-party Origins!
    const previewUrl = wsPayload.games[0]?.previewUrl;
    expect(previewUrl).toBeDefined();
    const okPreview = await harness.invoke("GET", previewUrl!, { host: "studio.example.com", origin: "null" });
    expect(okPreview.status).toBe(200);
    const rebindPreview = await harness.invoke("GET", previewUrl!, { host: "evil.example", origin: "null" });
    expect(rebindPreview.status).toBe(403);
    const evilOriginPreview = await harness.invoke("GET", previewUrl!, { host: "studio.example.com", origin: "https://evil.example" });
    expect(evilOriginPreview.status).toBe(403);

    // Non-HTML HEAD in sendPreviewAsset answers from stat info.size without calling readBytes.
    (fs.readBytes as ReturnType<typeof vi.fn>).mockClear();
    const basePrefix = previewUrl!.slice(0, -"/index.html".length);
    const headPng = await harness.invoke("HEAD", `${basePrefix}/sprite.png`, { host: "studio.example.com", origin: "null" });
    expect(headPng.status).toBe(200);
    expect(headPng.headers["content-length"]).toBe(6);
    expect(headPng.body.byteLength).toBe(0);
    expect(fs.readBytes).not.toHaveBeenCalled();
  });

  it("derives Content-Length and Content-Range from actual readByteRange length on short reads and returns 416 on 0 bytes", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-short-range-"));
    tempDirs.push(root);
    await mkdir(join(root, "剧集", "EP001"), { recursive: true });
    await writeFile(join(root, "剧集", "EP001", "clip.mp4"), Buffer.from("0123456789abcdef"));

    // Simulate file shrinking after stat (16B reported by stat, only 3 bytes left at offset 10).
    const shortReadSpy = vi.fn(async () => Buffer.from("abc"));
    const fsShort = makeLocalFs(root, { remote: true, readByteRangeSpy: shortReadSpy });
    const harnessShort = createHarness(root, fsShort);
    const shortRes = await harnessShort.invokeApi(
      "GET",
      `/api/oh-story/media?sessionId=sess-1&path=${encodeURIComponent("剧集/EP001/clip.mp4")}`,
      { range: "bytes=10-15" }
    );
    expect(shortRes.status).toBe(206);
    expect(shortRes.body.toString("utf8")).toBe("abc");
    expect(String(shortRes.headers["content-length"])).toBe("3");
    expect(shortRes.headers["content-range"]).toBe("bytes 10-12/13");

    // Simulate 0-byte readByteRange return -> 416 Range Not Satisfiable.
    const emptyReadSpy = vi.fn(async () => new Uint8Array(0));
    const fsEmpty = makeLocalFs(root, { remote: true, readByteRangeSpy: emptyReadSpy });
    const harnessEmpty = createHarness(root, fsEmpty);
    const emptyRes = await harnessEmpty.invokeApi(
      "GET",
      `/api/oh-story/media?sessionId=sess-1&path=${encodeURIComponent("剧集/EP001/clip.mp4")}`,
      { range: "bytes=10-15" }
    );
    expect(emptyRes.status).toBe(416);
  });

  it("applies changed limits to the next request", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-limits-"));
    tempDirs.push(root);
    await mkdir(join(root, "正文"));
    for (const name of ["第001章.md", "第002章.md", "第003章.md"]) await writeFile(join(root, "正文", name), "# 一章正文\n");
    const limits = { maxBytes: 1_048_576, fileLimit: 2 };
    const harness = createHarness(root, makeLocalFs(root), { limits });
    const list = async () => JSON.parse((await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1")).body.toString("utf8")) as WorkspacePayload;
    const open = () => harness.invokeApi("GET", `/api/oh-story/file?sessionId=sess-1&path=${encodeURIComponent("正文/第001章.md")}`);
    expect(await list()).toMatchObject({ truncated: true, fileLimit: 2, files: [{}, {}] });
    expect((await open()).status).toBe(200);
    limits.fileLimit = 3;
    limits.maxBytes = 4;
    const raised = await list();
    expect(raised).toMatchObject({ truncated: false, fileLimit: 3 });
    expect(raised.files).toHaveLength(3);
    expect((await open()).status).toBe(413);
  });

  it("follows a Session that moved to another directory, for listing and saving", async () => {
    const started = await mkdtemp(join(tmpdir(), "oh-story-route-started-"));
    const moved = await realpath(await mkdtemp(join(tmpdir(), "oh-story-route-moved-")));
    tempDirs.push(started, moved);
    for (const [root, text] of [[started, "旧目录"], [moved, "新目录"]] as const) {
      await mkdir(join(root, "正文"));
      await writeFile(join(root, "正文", "第001章.md"), text);
    }
    const fs = makeLocalFs(moved);
    Object.assign(fs, { writeText: vi.fn(async (target: FsTarget, content: string) => {
      await writeFile(target.displayPath, content);
      return { after: content, version: "saved" };
    }) });
    const harness = createHarness(started, fs, { workingDirectory: { get: () => moved, host: () => undefined } });
    const listing = JSON.parse((await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1")).body.toString("utf8")) as WorkspacePayload;
    expect(listing.cwd).toBe(moved);
    const path = `/api/oh-story/file?sessionId=sess-1&path=${encodeURIComponent("正文/第001章.md")}`;
    const opened = JSON.parse((await harness.invokeApi("GET", path)).body.toString("utf8")) as { content: string; version: string };
    expect(opened.content).toBe("新目录");
    const save = await harness.fetchRoutes.get("/api/oh-story/file")!.fetch(new Request(`http://127.0.0.1:3080${path}`, {
      method: "POST",
      headers: { host: "127.0.0.1:3080", "content-type": "application/json" },
      body: JSON.stringify({ content: "改过", baseVersion: opened.version })
    }));
    expect(save.status).toBe(200);
    expect(await readFile(join(moved, "正文", "第001章.md"), "utf8")).toBe("改过");
    expect(await readFile(join(started, "正文", "第001章.md"), "utf8")).toBe("旧目录");
  });

  it("refuses a Session whose tools run on a remote host instead of showing local files", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-remote-"));
    tempDirs.push(root);
    const harness = createHarness(root, makeLocalFs(root), { workingDirectory: { get: () => root, host: () => ({ id: "box", cwd: "/srv/book" }) } });
    const response = await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1");
    expect(response.status).toBe(409);
    expect(JSON.parse(response.body.toString("utf8"))).toEqual({ code: "oh-story/session-remote-host", message: { en: expect.stringContaining("remote host"), zh: expect.stringContaining("远程主机") } });
  });

  it("reads media through DSH when a remote project is mirrored at the same local path", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "oh-story-route-mirror-")));
    tempDirs.push(root);
    await mkdir(join(root, "剧集", "EP001"), { recursive: true });
    await writeFile(join(root, "剧集", "EP001", "clip.mp4"), "local-copy");
    const remoteCopy = vi.fn(async (_target: FsTarget, range: { offset: number; length: number }) => Buffer.from("remotecopy").subarray(range.offset, range.offset + range.length));
    const clip = async (fs: FileSystem) => (await createHarness(root, fs).invokeApi(
      "GET", `/api/oh-story/media?sessionId=sess-1&path=${encodeURIComponent("剧集/EP001/clip.mp4")}`, { range: "bytes=0-5" }
    )).body.toString("utf8");
    expect(await clip(makeLocalFs(root, { remote: "mirrored", readByteRangeSpy: remoteCopy }))).toBe("remote");
    expect(await clip(makeLocalFs(root))).toBe("local-");
  });

  it("names the path a proxy serves DSH under in the preview's policy, and nothing else a request sends", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-prefix-"));
    tempDirs.push(root);
    const appDir = join(root, "game-adaptations", "demo", "build", "app");
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, "index.html"), "<!doctype html>");
    const harness = createHarness(root, makeLocalFs(root));
    const scripts = async (base: string | undefined) => {
      const query = base === undefined ? "" : `&base=${encodeURIComponent(base)}`;
      const listing = JSON.parse((await harness.invokeApi("GET", `/api/oh-story/workspace?sessionId=sess-1${query}`)).body.toString("utf8")) as WorkspacePayload;
      const preview = await harness.invoke("GET", listing.games[0]!.previewUrl!);
      expect(preview.status).toBe(200);
      return /connect-src ([^;]*)/u.exec(String(preview.headers["content-security-policy"]))?.[1];
    };
    const plain = "http://127.0.0.1:3080/oh-story/game-preview/ https://127.0.0.1:3080/oh-story/game-preview/";
    expect(await scripts("/ui/")).toBe("http://127.0.0.1:3080/ui/oh-story/game-preview/ https://127.0.0.1:3080/ui/oh-story/game-preview/");
    for (const base of [undefined, "/", "/ui", "ui/", "/a/; script-src *; x/", "/a b/", "//evil.example/", `/${"x".repeat(600)}/`]) expect(await scripts(base), base).toBe(plain);
  });

  it("sets truncated: true in WorkspacePayload when creative files exceed the limit", async () => {
    const root = "/synthetic-workspace";
    const rootTarget: FsTarget = { targetKey: root as FsTarget["targetKey"], displayPath: root };
    const proseDir: FsTarget = { targetKey: `${root}/正文` as FsTarget["targetKey"], displayPath: `${root}/正文` };
    const entries: FsDirEntry[] = Array.from({ length: 1_005 }, (_, idx) => {
      const name = `第${String(idx + 1).padStart(4, "0")}章.md`;
      const full = `${root}/正文/${name}`;
      return {
        name,
        type: "file",
        target: { targetKey: full as FsTarget["targetKey"], displayPath: full },
        size: 10,
        version: `v${String(idx)}` as FsVersion
      };
    });
    const syntheticFs = {
      resolve: vi.fn(async (path: string, opts?: { readonly cwd?: string }): Promise<FsTarget> => {
        const full = path === root ? root : `${opts?.cwd ?? root}/${path}`;
        return { targetKey: full as FsTarget["targetKey"], displayPath: full };
      }),
      processPath: (t: FsTarget) => t.displayPath,
      contains: (parent: FsTarget, child: FsTarget) => child.displayPath === parent.displayPath || child.displayPath.startsWith(`${parent.displayPath}/`),
      stat: vi.fn(async (t: FsTarget): Promise<FsInfo | undefined> => t.displayPath === proseDir.displayPath
        ? { type: "directory", version: "dir" as FsVersion }
        : undefined),
      lstat: vi.fn(async () => undefined),
      listDir: vi.fn(async (t: FsTarget): Promise<FsDirEntry[]> => t.displayPath === proseDir.displayPath ? entries : []),
      readBytes: vi.fn(async () => new Uint8Array()),
      readByteRange: vi.fn(async () => new Uint8Array())
    } as unknown as FileSystem;

    const harness = createHarness(root, syntheticFs);
    const res = await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1");
    expect(res.status).toBe(200);
    const payload = JSON.parse(res.body.toString("utf8")) as WorkspacePayload;
    expect(payload.files).toHaveLength(1_000);
    expect(payload.truncated).toBe(true);
    void rootTarget;
  });

  it("rejects CSP Host injection on game preview, always injects api/oh-story CSS, and refuses to cache empty CSS", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-route-hardening-"));
    tempDirs.push(root);
    const appDir = join(root, "game-adaptations", "demo", "build", "app");
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, "index.html"), "<!doctype html><html><head></head><body>OK</body></html>");

    const harness = createHarness(root, makeLocalFs(root));

    // 1. Game preview rejects CSP-injection Host headers (no unsanitized Host reaches CSP).
    const ws = await harness.invokeApi("GET", "/api/oh-story/workspace?sessionId=sess-1");
    const previewUrl = (JSON.parse(ws.body.toString("utf8")) as WorkspacePayload).games[0]?.previewUrl;
    expect(previewUrl).toBeDefined();
    const injectedHostRes = await harness.invoke("GET", previewUrl!, {
      host: "127.0.0.1:3080/;script-src *",
      origin: "null"
    });
    expect(injectedHostRes.status).toBe(403);

    // 1b. webserver/request serves isolated-origin loopback alias game previews (DSH 0.2.3+ cross-site iframe)
    //     while delegating unrelated paths to `next()`.
    expect(harness.requestListeners).toHaveLength(1);
    const nextSpy = vi.fn(async () => {});
    const reqOther = Object.assign(new EventEmitter(), { method: "GET", url: "/api/other", headers: { host: "127.0.0.1:3080" } }) as unknown as IncomingMessage;
    const resOther = Object.assign(new EventEmitter(), { writableEnded: false, destroyed: false }) as unknown as ServerResponse;
    await harness.requestListeners[0]!(reqOther, resOther, nextSpy);
    expect(nextSpy).toHaveBeenCalledOnce();

    const chunks: Buffer[] = [];
    let previewStatus = 0;
    const resEmitter = new EventEmitter();
    let resolvePreview!: () => void;
    const previewDone = new Promise<void>((accept) => { resolvePreview = accept; });
    const reqCrossSite = Object.assign(new EventEmitter(), {
      method: "GET",
      url: previewUrl!,
      headers: { host: "localhost:3080", "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" }
    }) as unknown as IncomingMessage;
    const resCrossSite = Object.assign(resEmitter, {
      writableEnded: false,
      destroyed: false,
      headersSent: false,
      writeHead(code: number) { previewStatus = code; this.headersSent = true; return this; },
      write(chunk: Buffer | string) { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); return true; },
      end(chunk?: Buffer | string) {
        if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        this.writableEnded = true;
        resEmitter.emit("finish");
        resEmitter.emit("close");
        resolvePreview();
        return this;
      }
    }) as unknown as ServerResponse;
    const previewNext = vi.fn(async () => {});
    await harness.requestListeners[0]!(reqCrossSite, resCrossSite, previewNext);
    await previewDone;
    expect(previewNext).not.toHaveBeenCalled();
    expect(previewStatus).toBe(200);
    expect(Buffer.concat(chunks).toString("utf8")).toContain("OK");
  });
});
