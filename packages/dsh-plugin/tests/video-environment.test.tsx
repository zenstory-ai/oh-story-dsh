// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { VideoEnvironment } from "../src/client/video-environment.js";
import { VideoEnvironmentReport, VideoStudio, type VideoPreflight } from "../src/client/video-studio.js";

const missing: VideoPreflight = {
  writable: false,
  settings: {
    FISH_API_KEY: { configured: false, secret: true },
    TTS_MODEL: { configured: false, secret: false },
    ASR_MODEL: { configured: false, secret: false },
    TTS_API_URL: { configured: false, secret: false }
  },
  python: { ok: false, version: "3.9.6", minimum: "3.10" },
  ffmpeg: { ok: false, subtitles: false },
  ffprobe: { ok: false },
  tts: {
    local: { ok: false },
    fish: false,
    openai: false,
    indexTts: false
  },
  asr: {
    localWhisper: { ok: false },
    remote: false
  },
  hostOnlyKeys: []
};

describe("video runtime check (v0.8.0)", () => {
  // Audit 2026-10-19 #13: the requirements were only visible after a video project existed.
  it("keeps production details reachable before a project exists without showing setup as the creative home", () => {
    const html = renderToStaticMarkup(<VideoStudio
      sessionId="s" projects={[]} running={false} projectId={undefined} tab="preview" hidden={false}
      paneId="pane"
      files={[]} chatOpen={false} onChatOpen={() => undefined} onContinueInChat={() => undefined} canvasByProject={{}} onCanvasChange={() => undefined}
      editor={{ selected: undefined, buffers: {}, mode: "preview", textareaRef: { current: null }, errors: {}, onSelect: () => undefined, onEdit: () => undefined, onSave: async () => undefined, onMode: () => undefined, onConflict: () => undefined, onUndoConflict: () => undefined, onDiscuss: () => undefined, onDiscard: () => undefined, onRememberPosition: () => undefined, onRetry: () => undefined }}
      onProject={() => undefined} onTab={() => undefined} onWorkbench={() => undefined} onCollapse={() => undefined}
    />);
    expect(html).toContain("把这段故事，讲给更多人听");
    expect(html).toContain("制作详情");
    expect(html).not.toContain("Python");
    expect(html).not.toContain("MiMo");
    expect(html).not.toContain("video-recaps/&lt;");
  });

  it("names missing v0.8.0 requirements, TTS/ASR options, and contains zero legacy MiMo copy", () => {
    const html = renderToStaticMarkup(<VideoEnvironmentReport preflight={missing} />);
    expect(html).toContain("Python 3.9.6 · 需要 3.10+");
    expect(html).toContain("ffmpeg 未找到");
    expect(html).toContain("ffprobe 未找到");
    expect(html).toContain("本地离线 TTS 未找到（say / espeak-ng）");
    expect(html).toContain("Fish Audio（FISH_API_KEY / FISH_AUDIO_API_KEY）未配置（可选）");
    expect(html).toContain("OpenAI TTS（OPENAI_API_KEY + TTS_API_URL）未配置（可选）");
    expect(html).toContain("IndexTTS（INDEX_TTS_ENDPOINT）未配置（可选，INDEX_TTS_VOICE 为可选默认音色）");
    expect(html).toContain("本地 Whisper 未找到");
    expect(html).toContain("远程 ASR（ASR_API_URL / ASR_API_KEY）未配置（可选）");
    expect(html).not.toContain("MiMo");
    expect(html).not.toContain("TTS_PROVIDER");
    expect(html).not.toContain("data-ready");
    expect(html).toContain("请在启动 DSH 前设置环境变量");
    expect(html).not.toContain('aria-label="设置 FISH_API_KEY"');
  });

  it("distinguishes OPENAI_API_KEY-only vs auto-ready OpenAI TTS and marks IndexTTS ready on endpoint alone", () => {
    const html = renderToStaticMarkup(<VideoEnvironmentReport preflight={{
      ...missing,
      tts: {
        local: { ok: false },
        fish: false,
        openai: false,
        openaiApiKey: true,
        indexTts: true,
        indexTtsVoice: false
      }
    }} />);
    expect(html).toContain("本机已配置 OPENAI_API_KEY（需配 TTS_API_URL 自动启用，或显式 --engine openai）");
    expect(html).toContain("IndexTTS（INDEX_TTS_ENDPOINT）已配置（INDEX_TTS_VOICE 可选，亦可通过 --voice 指定）");
    expect(html.match(/data-ready="true"/gu)).toHaveLength(1);

    const autoHtml = renderToStaticMarkup(<VideoEnvironmentReport preflight={{
      ...missing,
      tts: {
        local: { ok: false },
        fish: false,
        openai: true,
        openaiApiKey: true,
        indexTts: true,
        indexTtsVoice: true
      }
    }} />);
    expect(autoHtml).toContain("OpenAI TTS（OPENAI_API_KEY + TTS_API_URL）本机已配置（自动选择）");
    expect(autoHtml).toContain("IndexTTS（INDEX_TTS_ENDPOINT）已配置（含默认音色 INDEX_TTS_VOICE）");
    expect(autoHtml.match(/data-ready="true"/gu)).toHaveLength(2);
  });

  it("marks local-first ready host and flags unconfigured cloud backends as optional once a local engine is available", () => {
    const html = renderToStaticMarkup(<VideoEnvironmentReport preflight={{
      ...missing,
      python: { ok: true, version: "3.12.1", minimum: "3.10" },
      ffmpeg: { ok: true, subtitles: true },
      ffprobe: { ok: true },
      tts: {
        local: { ok: true, engine: "say" },
        fish: true,
        openai: false,
        indexTts: false
      },
      asr: {
        localWhisper: { ok: true, cli: "mlx_whisper" },
        remote: false
      },
      hostOnlyKeys: ["FISH_API_KEY"]
    }} />);
    expect(html).toContain("Python 3.12.1");
    expect(html).toContain("ffmpeg 可用 · 含字幕滤镜");
    expect(html).toContain("ffprobe 可用");
    expect(html).toContain("本地离线 TTS 可用（say）");
    // DSH scrubs the key from the Agent's shell: report where it lives and how it reaches tts.py.
    expect(html).toContain("Fish Audio（FISH_API_KEY / FISH_AUDIO_API_KEY）本机已配置 · Agent 的 shell 看不到，由 oh_story_media_run 传入");

    expect(html).toContain("这里只检查运行 DSH 的本机");
    expect(html).toContain("本地 Whisper 可用（mlx_whisper）");
    expect(html).toContain('data-optional="true"');
    expect(html.match(/data-ready="true"/gu)).toHaveLength(6);
    expect(html).not.toContain("MiMo");
  });

  it("edits keys in place, refreshes sources without echoing saved values, and uses text inputs for endpoints", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const key = "fake-workbench-key";
    let savedKey = false;
    let probeFails = false;
    const mutations: unknown[] = [];
    const fetch = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith("/media-settings")) {
        expect(options?.method).toBe("POST");
        expect(options?.headers).toEqual({ "content-type": "application/json" });
        const request = JSON.parse(String(options?.body)) as { action: string; name: string; value?: string };
        mutations.push(request);
        savedKey = request.action === "save";
        return Promise.resolve(Response.json({ settings: { [request.name]: { configured: true, source: savedKey ? "stored" : "environment", secret: true } } }));
      }
      expect(url).toContain("/video-preflight");
      if (probeFails) return Promise.resolve(new Response(null, { status: 503 }));
      return Promise.resolve(Response.json({
        ...missing,
        writable: true,
        readOnly: ["ASR_MODEL"],
        settings: {
          ...missing.settings,
          FISH_API_KEY: { configured: true, source: savedKey ? "stored" : "environment", secret: true }
        }
      }));
    });
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    try {
      // Two mounted environments should converge even though only one submits the change.
      await act(async () => { root.render(<><VideoEnvironment sessionId="a" /><VideoEnvironment sessionId="b" /></>); });
      const rows = host.querySelectorAll('[data-media-setting="FISH_API_KEY"]');
      const row = rows[0]!;
      const other = rows[1]!;
      expect(other.querySelector("output")?.textContent).toBe("环境变量");
      act(() => { row.querySelector<HTMLButtonElement>('button[aria-label="编辑 FISH_API_KEY"]')!.click(); });
      const password = row.querySelector<HTMLInputElement>('input[type="password"]')!;
      expect(password.value).toBe("");
      password.value = key;
      probeFails = true;
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      expect(host.textContent).toContain("媒体配置状态刷新失败");
      expect(row.querySelector<HTMLInputElement>("input")?.value).toBe(key);
      probeFails = false;
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      expect(host.textContent).not.toContain("媒体配置状态刷新失败");
      expect(row.querySelector<HTMLInputElement>("input")?.value).toBe(key);
      await act(async () => { row.querySelector("form")!.requestSubmit(); });
      expect(mutations[0]).toEqual({ action: "save", name: "FISH_API_KEY", value: key });
      expect(row.querySelector("output")?.textContent).toBe("已保存到 DSH");
      expect(other.querySelector("output")?.textContent).toBe("已保存到 DSH");
      expect(row.querySelector("input")).toBeNull();
      expect(host.innerHTML).not.toContain(key);

      act(() => { row.querySelector<HTMLButtonElement>('button[aria-label="编辑 FISH_API_KEY"]')!.click(); });
      expect(row.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("");
      await act(async () => { row.querySelector<HTMLButtonElement>('button[aria-label="移除 FISH_API_KEY"]')!.click(); });
      expect(mutations[1]).toEqual({ action: "remove", name: "FISH_API_KEY" });
      expect(other.querySelector("output")?.textContent).toBe("环境变量");

      expect(host.querySelector('[data-media-setting="ASR_MODEL"] button')).toBeNull();
      const model = host.querySelector('[data-media-setting="TTS_MODEL"]')!;
      act(() => { model.querySelector<HTMLButtonElement>("button")!.click(); });
      expect(model.querySelector('input[type="text"]')).not.toBeNull();
      const endpoint = host.querySelector('[data-media-setting="TTS_API_URL"]')!;
      act(() => { endpoint.querySelector<HTMLButtonElement>('button[aria-label="设置 TTS_API_URL"]')!.click(); });
      expect(endpoint.querySelector('input[type="text"]')).not.toBeNull();
    } finally {
      act(() => { root.unmount(); });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it("warns when ffmpeg is present without the subtitles filter", () => {
    const html = renderToStaticMarkup(<VideoEnvironmentReport preflight={{
      ...missing,
      ffmpeg: { ok: true, subtitles: false }
    }} />);
    expect(html).toContain("ffmpeg 缺字幕滤镜（subtitles / libass）");
    expect(html).not.toContain("data-ready");
  });

  it("splits 语音与转写设置 and 环境诊断（高级） in details layout with calmDiagnostics flag", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const fetch = vi.fn(() => Promise.resolve(Response.json({
      ...missing,
      writable: true,
      python: { ok: true, version: "3.12.14", minimum: "3.10" },
      settings: {
        ...missing.settings,
        FISH_API_KEY: { configured: true, source: "stored", secret: true }
      }
    })));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    try {
      await act(async () => {
        root.render(<VideoEnvironment sessionId="details-calm" layout="details" calmDiagnostics diagnosticsDefaultOpen={false} />);
      });
      const settingsDetails = host.querySelector<HTMLDetailsElement>(".oh-video-details-settings");
      const diagDetails = host.querySelector<HTMLDetailsElement>(".oh-video-details-diagnostics");
      expect(settingsDetails?.open).toBe(false);
      expect(diagDetails?.open).toBe(false);
      expect(settingsDetails?.textContent).toContain("语音与转写设置");
      expect(settingsDetails?.textContent).toContain("已配置 1 项");
      expect(diagDetails?.textContent).toContain("环境诊断（高级）");
      expect(diagDetails?.querySelector('[aria-label="视频运行环境"]')?.getAttribute("data-calm")).toBe("true");
    } finally {
      act(() => { root.unmount(); });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});
