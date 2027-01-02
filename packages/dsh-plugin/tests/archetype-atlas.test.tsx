// @vitest-environment jsdom
import { EventEmitter } from "node:events";
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import type { FileSystem, FsDirEntry, FsInfo, FsPathInfo, FsTarget, FsVersion } from "@deepseek-ai/dsh-fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_ARCHETYPE_TRACKS,
  buildArchetypeCatalog,
  detectWorkspaceStoryGenre,
  queryArchetypeAtlas,
  type ArchetypeQueryPayload
} from "../src/archetype-atlas.js";
import {
  StoryArchetypePanel,
  formatArchetypeCardDiscussionPrompt,
  formatArchetypeChainDiscussionPrompt
} from "../src/client/story-archetype-panel.js";
import { registerWorkspaceRoute } from "../src/workspace-route.js";
import { enI18n, renderInLanguage, zhI18n } from "./support/i18n.js";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const SAMPLE_LONG_MD = `# 传统玄幻仙侠 · 长篇前 100 章桥段与套路

- 网页交互版（支持搜桥段与拼大纲）：https://zenstory.ai/zh/research/long/chuantong-xuanhuan
- 桥段总数：3 个 | 故事背景：仙侠玄幻（3） | 更新日期：2027-01-01

## 故事背景：仙侠玄幻（3 个桥段）

**剧情推进节奏**：1. 绝境奇遇起手 → 2. 宗门试炼破局 → 3. 首卷决算升阶

### 热书常用的连环套路

1. [开篇] 杂役被打发到废丹房，借异宝提纯废丹修炼 → [铺开] 试炼擂台遭长老偏袒暗算，当众亮底牌反废挑衅者

### 绝境奇遇起手

#### 杂役被打发到废丹房，借异宝提纯废丹修炼

- 桥段分类：从苦差里捡机缘（常放黄金三章）
- 桥段写法：主角在宗门地位低微，被打发到废丹房清扫残药，意外借随身奇物提纯废丹补养根基。
- 不同写法：杂役挨打后借奇物把废丹修成伤药。；毒窟杂役用灵液还原废丹。
- 常搭着写：试炼擂台遭长老偏袒暗算，当众亮底牌反废挑衅者

### 宗门试炼破局

#### 试炼擂台遭长老偏袒暗算，当众亮底牌反废挑衅者

- 桥段分类：外门大比反杀（常在 4–15 章）
- 桥段写法：主角报名外门试炼被偏心执事暗改签位，交手时顺势破去暗器并反废挑衅者。

### 首卷决算升阶

#### 秘境残阵困住各派修士，拆解阵眼独取核心传承

- 桥段分类：秘境夺宝升阶（常在 51–100 章）
- 桥段写法：主角进入古修士遗留秘境遇残阵封门，识破阵纹真眼先行取走核心传承。
`;

const SAMPLE_INDEX = {
  v: 3,
  t: [["long", "chuantong-xuanhuan", "传统玄幻仙侠"]],
  w: ["仙侠玄幻"],
  st: ["绝境奇遇起手", "宗门试炼破局", "首卷决算升阶"],
  k: ["退婚", "炼丹"],
  r: [
    [0, 7523, 0, 0, "杂役被打发到废丹房，借异宝提纯废丹修炼", "主角在宗门地位低微。", 12, [1]],
    [0, 7588, 0, 1, "试炼擂台遭长老偏袒暗算，当众亮底牌反废挑衅者", "主角报名外门试炼。", 8, [0]],
    [0, 7612, 0, 2, "秘境残阵困住各派修士，拆解阵眼独取核心传承", "主角进入古修士秘境。", 5]
  ]
};

function makeLocalFs(rootDir: string): FileSystem {
  const resolveTarget = async (path: string, opts?: { readonly cwd?: string }): Promise<FsTarget> => {
    const joined = isAbsolute(path) ? resolve(path) : resolve(opts?.cwd ?? rootDir, path);
    const canonical = await realpath(joined).catch(() => joined);
    return { targetKey: canonical as FsTarget["targetKey"], displayPath: canonical };
  };
  return {
    resolve: vi.fn(resolveTarget),
    processPath: (target: FsTarget) => target.displayPath,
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
    readText: vi.fn(async (target: FsTarget) => {
      const content = await readFile(target.displayPath, "utf8");
      const info = await stat(target.displayPath);
      return { content, version: `${String(info.size)}:${String(info.mtimeMs)}` as FsVersion };
    })
  } as unknown as FileSystem;
}

describe("Story Archetype Atlas host service & workspace route", () => {
  it("exposes all 58 built-in bilingual genre tracks (36 long + 22 short)", () => {
    const longTracks = BUILTIN_ARCHETYPE_TRACKS.filter((t) => t.mode === "long");
    const shortTracks = BUILTIN_ARCHETYPE_TRACKS.filter((t) => t.mode === "short");
    expect(longTracks).toHaveLength(36);
    expect(shortTracks).toHaveLength(22);
    expect(buildArchetypeCatalog()).toHaveLength(58);
  });

  it("prioritizes the active book prefix from selectedPath when multiple books share a workspace", async () => {
    const files: Record<string, string> = {
      "玄幻卷/设定/题材定位.md": "- **题材参考包**：传统玄幻仙侠\n",
      "古言卷/设定/题材定位.md": "- **题材参考包**：古言宅斗重生\n",
      "设定.md": "- 题材：追妻火葬场\n"
    };
    const paths = Object.keys(files);
    const read = async (p: string) => files[p];

    await expect(detectWorkspaceStoryGenre(paths, "古言卷/正文/第001章.md", read)).resolves.toEqual({
      mode: "long",
      genre: "古言宅斗重生"
    });
    await expect(detectWorkspaceStoryGenre(paths, "设定.md", read)).resolves.toEqual({
      mode: "short",
      genre: "追妻火葬场"
    });
  });

  it("serves /api/oh-story/archetypes with project genre detection, filtering, local disk caching, and offline fallback", async () => {
    const root = await mkdtemp(join(tmpdir(), "dsh-archetype-ws-"));
    const cacheDir = await mkdtemp(join(tmpdir(), "dsh-archetype-cache-"));
    tempDirs.push(root, cacheDir);

    await mkdir(join(root, "设定"), { recursive: true });
    await writeFile(join(root, "设定", "题材定位.md"), "# 题材定位\n\n- 题材参考包：传统玄幻仙侠\n", "utf8");

    let fetchCalls = 0;
    let offline = false;
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      fetchCalls += 1;
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (offline) throw new Error("network unreachable");
      if (url.endsWith("/org/archetypes/search-index.json")) {
        return new Response(JSON.stringify(SAMPLE_INDEX), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.endsWith("/zh/research/long/chuantong-xuanhuan.md")) {
        return new Response(SAMPLE_LONG_MD, { status: 200, headers: { "Content-Type": "text/markdown" } });
      }
      return new Response("not found", { status: 404 });
    });

    const fetchRoutes = new Map<string, (req: Request) => Promise<Response>>();
    const agent = {
      session: { header: { cwd: root } },
      ctx: {
        get: (key: string) => key === "fs" ? makeLocalFs(root) : key === "sandboxPolicy" ? { resolve: () => ({ mode: "workspace-write" }) } : undefined
      }
    };
    const connection = {
      fetch: {
        register: (route: { readonly path: string; readonly fetch: (req: Request) => Promise<Response> }) => {
          fetchRoutes.set(route.path, route.fetch);
          return async () => { fetchRoutes.delete(route.path); };
        }
      }
    };
    const events = new EventEmitter();
    const context = {
      get: (key: string) => key === "agents" ? { get: (id: string) => id === "sess-1" ? agent : undefined } : undefined,
      effect: (fn: () => unknown) => { fn(); },
      on: (event: string, listener: (...args: unknown[]) => unknown) => { events.on(event, listener); return () => {}; },
      inject: (_deps: readonly string[], cb: (ctx: unknown) => void) => { cb({ connection, effect: (fn: () => unknown) => { fn(); } }); },
      logger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }),
      typert: {
        lookups: new Map([["agent", { resolve: vi.fn(async (id: string) => id === "sess-1" ? agent : undefined) }]])
      },
      webServer: { host: "127.0.0.1", protocol: "http:", register: () => () => {} }
    } as unknown as Context;

    registerWorkspaceRoute(context, {
      maxBytes: () => 1_048_576,
      fileLimit: () => 10_000,
      archetypesBaseUrl: "https://mock.zenstory.test",
      archetypesCacheDir: cacheDir,
      archetypesFetch: mockFetch
    });

    const route = fetchRoutes.get("/api/oh-story/archetypes");
    expect(route).toBeTypeOf("function");

    // 1. Auto-detects project genre (传统玄幻仙侠) and filters by chapter band 51-100
    const res1 = await route!(new Request("http://127.0.0.1/api/oh-story/archetypes?sessionId=sess-1&band=51-100"));
    expect(res1.status).toBe(200);
    const body1 = await res1.json() as ArchetypeQueryPayload;
    expect(body1.ok).toBe(true);
    expect(body1.detectedGenre).toBe("传统玄幻仙侠");
    expect(body1.track?.trackId).toBe("long/chuantong-xuanhuan");
    expect(body1.cards).toHaveLength(1);
    expect(body1.cards[0]?.id).toBe("P07612");
    expect(fetchCalls).toBe(2);

    // 2. Subsequent query hits local disk cache without issuing network calls
    const res2 = await route!(new Request("http://127.0.0.1/api/oh-story/archetypes?sessionId=sess-1&query=%E9%80%80%E5%A9%9A"));
    const body2 = await res2.json() as ArchetypeQueryPayload;
    expect(body2.source).toBe("cache");
    expect(fetchCalls).toBe(2);
    expect(body2.cards).toHaveLength(1);
    expect(body2.cards[0]?.id).toBe("P07588");

    // 3. Forced refresh while offline falls back cleanly to stale disk cache
    offline = true;
    const res3 = await route!(new Request("http://127.0.0.1/api/oh-story/archetypes?sessionId=sess-1&refresh=1"));
    const body3 = await res3.json() as ArchetypeQueryPayload;
    expect(body3.ok).toBe(true);
    expect(body3.offline).toBe(true);
    expect(body3.degraded).toBe(false);
    expect(body3.source).toBe("cache-offline");
    expect(body3.cards).toHaveLength(3);

    // 4. Cold cache while offline degrades gracefully with bilingual HostText
    const coldCache = await mkdtemp(join(tmpdir(), "dsh-archetype-cold-"));
    tempDirs.push(coldCache);
    const coldPayload = await queryArchetypeAtlas(
      { genre: "追妻火葬场", mode: "short" },
      { baseUrl: "https://mock.zenstory.test", cacheDir: coldCache, fetchImpl: mockFetch }
    );
    expect(coldPayload.ok).toBe(true);
    expect(coldPayload.offline).toBe(true);
    expect(coldPayload.degraded).toBe(true);
    expect(coldPayload.cards).toHaveLength(0);
    expect(coldPayload.message?.zh).toContain("离线");
    expect(coldPayload.message?.en).toContain("Offline");
  });
});

describe("StoryArchetypePanel creator UI, bilingual i18n, and Escape dismissal contracts", () => {
  const samplePayload: ArchetypeQueryPayload = {
    ok: true,
    offline: false,
    degraded: false,
    source: "cache",
    catalog: buildArchetypeCatalog(),
    detectedGenre: "传统玄幻仙侠",
    detectedMode: "long",
    track: {
      trackId: "long/chuantong-xuanhuan",
      mode: "long",
      slug: "chuantong-xuanhuan",
      name: "传统玄幻仙侠",
      title: { zh: "传统玄幻仙侠", en: "Traditional Xianxia & Fantasy" }
    },
    updatedAt: "2027-01-01",
    worlds: ["仙侠玄幻"],
    stagesByWorld: { 仙侠玄幻: ["绝境奇遇起手", "宗门试炼破局", "首卷决算升阶"] },
    combosByWorld: { 仙侠玄幻: ["[开篇] 杂役被打发到废丹房，借异宝提纯废丹修炼 → [铺开] 试炼擂台遭长老偏袒暗算，当众亮底牌反废挑衅者"] },
    totalMatched: 1,
    cards: [
      {
        id: "P07523",
        title: "杂役被打发到废丹房，借异宝提纯废丹修炼",
        world: "仙侠玄幻",
        stage: "绝境奇遇起手",
        stageIndex: 1,
        leaf: "从苦差里捡机缘",
        chapterBandLabel: "常放黄金三章",
        chapterBands: ["1-3"],
        story: "主角在宗门地位低微，被打发到废丹房清扫残药，意外借随身奇物提纯废丹补养根基。",
        variants: ["杂役挨打后借奇物把废丹修成伤药。"],
        coOccursWith: ["试炼擂台遭长老偏袒暗算，当众亮底牌反废挑衅者"],
        bookCount: 12
      }
    ]
  };

  it("renders Chinese UI without English Chat leakage or raw Unicode chrome icons, and renders English UI cleanly", () => {
    const zhHtml = renderInLanguage(
      "zh",
      <StoryArchetypePanel
        sessionId="sess-1"
        selectedPath="设定/题材定位.md"
        onClose={vi.fn()}
        onDiscussInChat={vi.fn()}
        initialPayload={samplePayload}
      />
    );
    expect(zhHtml).toContain("故事原型图谱");
    expect(zhHtml).toContain("已匹配本项目题材");
    expect(zhHtml).toContain("杂役被打发到废丹房，借异宝提纯废丹修炼");
    expect(zhHtml).toContain("常放黄金三章");
    expect(zhHtml).toContain("带入对话讨论");
    expect(zhHtml).toContain("黄金三章");
    expect(zhHtml).toContain("51–100 章");
    expect(zhHtml).not.toContain("Chat");
    for (const forbiddenGlyph of ["×", "↻", "⚙", "›"]) {
      expect(zhHtml).not.toContain(forbiddenGlyph);
    }

    const enHtml = renderInLanguage(
      "en",
      <StoryArchetypePanel
        sessionId="sess-1"
        selectedPath="设定/题材定位.md"
        onClose={vi.fn()}
        onDiscussInChat={vi.fn()}
        initialPayload={samplePayload}
      />
    );
    expect(enHtml).toContain("Story Archetype Atlas");
    expect(enHtml).toContain("Matched to project genre");
    expect(enHtml).toContain("Traditional Xianxia &amp; Fantasy");
    expect(enHtml).toContain("Ch 51-100");
    expect(enHtml).toContain("Discuss in Chat");
  });

  it("formats discussion prompts in both Chinese and English", () => {
    const zhCardPrompt = formatArchetypeCardDiscussionPrompt(zhI18n, "传统玄幻仙侠", samplePayload.cards[0]!);
    expect(zhCardPrompt).toContain("传统玄幻仙侠");
    expect(zhCardPrompt).toContain("可选变体：");

    const enChainPrompt = formatArchetypeChainDiscussionPrompt(enI18n, "Traditional Xianxia & Fantasy", samplePayload.combosByWorld["仙侠玄幻"]![0]!);
    expect(enChainPrompt).toContain("Plot chain:");
  });

  it("closes on Escape and prevents DSH's window stop-turn Escape handler from firing", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let reachedWindowStop = 0;
    const onWindowKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !event.defaultPrevented) reachedWindowStop += 1;
    };
    window.addEventListener("keydown", onWindowKey);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const onClose = vi.fn();

    try {
      act(() => {
        root.render(
          <StoryArchetypePanel
            sessionId="sess-1"
            selectedPath="设定/题材定位.md"
            onClose={onClose}
            onDiscussInChat={vi.fn()}
            initialPayload={samplePayload}
          />
        );
      });
      act(() => {
        host.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(reachedWindowStop).toBe(0);
    } finally {
      act(() => { root.unmount(); });
      window.removeEventListener("keydown", onWindowKey);
      host.remove();
    }
  });
});
