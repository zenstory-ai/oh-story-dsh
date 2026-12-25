import { useCallback, useEffect, useState } from "react";
import type { VideoPreflightStatus } from "../workspace-route.js";
import { MediaSettingEditor, MediaSettingsHelp, useMediaSettingsRefresh } from "./media-setting-editor.js";
import { endpoint } from "./workbench-ui.js";

export type VideoPreflight = VideoPreflightStatus;

function VideoDiagnosticsRows({ preflight }: { readonly preflight: VideoPreflight }) {
  // DSH scrubs *KEY* variables from the Agent's shell, so a key set on the DSH process reaches the
  // scripts only through oh_story_media_run; never call it plainly "configured".
  const hidden = (...names: readonly string[]): string => names.some((name) => preflight.hostOnlyKeys.includes(name))
    ? " · Agent 的 shell 看不到，由 oh_story_media_run 传入"
    : "";
  const anyTts = preflight.tts.local.ok || preflight.tts.fish || preflight.tts.openai || preflight.tts.indexTts;
  const anyAsr = preflight.asr.localWhisper.ok || preflight.asr.remote;
  return <>
    <span data-ready={preflight.python.ok || undefined}>
      Python {preflight.python.version ?? "未找到"}{preflight.python.ok ? "" : ` · 需要 ${preflight.python.minimum}+`}
    </span>
    <span data-ready={(preflight.ffmpeg.ok && preflight.ffmpeg.subtitles) || undefined}>
      ffmpeg {!preflight.ffmpeg.ok ? "未找到" : preflight.ffmpeg.subtitles ? "可用 · 含字幕滤镜" : "缺字幕滤镜（subtitles / libass）"}
    </span>
    <span data-ready={preflight.ffprobe.ok || undefined}>
      ffprobe {preflight.ffprobe.ok ? "可用" : "未找到"}
    </span>
    <strong className="oh-video-env-group">语音合成（TTS）</strong>
    <span data-ready={preflight.tts.local.ok || undefined} data-optional={!preflight.tts.local.ok && anyTts ? "true" : undefined}>
      本地离线 TTS {preflight.tts.local.ok ? `可用（${preflight.tts.local.engine ?? "系统语音"}）` : "未找到（say / espeak-ng）"}
    </span>
    <span data-ready={preflight.tts.fish || undefined} data-optional={!preflight.tts.fish && anyTts ? "true" : undefined}>
      Fish Audio（FISH_API_KEY / FISH_AUDIO_API_KEY）{preflight.tts.fish ? `本机已配置${hidden("FISH_API_KEY", "FISH_AUDIO_API_KEY")}` : "未配置（可选）"}
    </span>
    <span data-ready={preflight.tts.openai || undefined} data-optional={!preflight.tts.openai && anyTts ? "true" : undefined}>
      OpenAI TTS（OPENAI_API_KEY + TTS_API_URL）{preflight.tts.openai
        ? `本机已配置（自动选择）${hidden("OPENAI_API_KEY")}`
        : preflight.tts.openaiApiKey === true
          ? `本机已配置 OPENAI_API_KEY（需配 TTS_API_URL 自动启用，或显式 --engine openai）${hidden("OPENAI_API_KEY")}`
          : "未配置（可选）"}
    </span>
    <span data-ready={preflight.tts.indexTts || undefined} data-optional={!preflight.tts.indexTts && anyTts ? "true" : undefined}>
      IndexTTS（INDEX_TTS_ENDPOINT）{preflight.tts.indexTts
        ? preflight.tts.indexTtsVoice === true
          ? "已配置（含默认音色 INDEX_TTS_VOICE）"
          : "已配置（INDEX_TTS_VOICE 可选，亦可通过 --voice 指定）"
        : "未配置（可选，INDEX_TTS_VOICE 为可选默认音色）"}
    </span>
    <strong className="oh-video-env-group">语音转写（ASR）</strong>
    <span data-ready={preflight.asr.localWhisper.ok || undefined} data-optional={!preflight.asr.localWhisper.ok && anyAsr ? "true" : undefined}>
      本地 Whisper {preflight.asr.localWhisper.ok ? `可用（${preflight.asr.localWhisper.cli ?? "CLI"}）` : "未找到（whisper / faster-whisper / mlx_whisper / whisper-cli）"}
    </span>
    <span data-ready={preflight.asr.remote || undefined} data-optional={!preflight.asr.remote && anyAsr ? "true" : undefined}>
      远程 ASR（ASR_API_URL / ASR_API_KEY）{preflight.asr.remote ? `本机已配置${hidden("ASR_API_KEY")}` : "未配置（可选）"}
    </span>
    <em>这里只检查运行 DSH 的本机。Agent 运行环境以 <code>scripts/probe.py</code> 与 <code>scripts/check.py</code> 的结果为准。</em>
  </>;
}

/** The host-process readiness rows; values never leave the process, only whether each is set. */
export function VideoEnvironmentReport({ preflight }: { readonly preflight: VideoPreflight }) {
  return <>
    <VideoDiagnosticsRows preflight={preflight} />
    <details className="oh-media-settings">
      <summary>配置语音合成与转写</summary>
      {Object.entries(preflight.settings).map(([name, state]) =>
        <MediaSettingEditor key={name} name={name} state={state} writable={preflight.writable && !preflight.readOnly?.includes(name)} />
      )}
    </details>
    <MediaSettingsHelp writable={preflight.writable} />
  </>;
}

export interface VideoEnvironmentProps {
  readonly sessionId: string;
  readonly layout?: "inline" | "details" | undefined;
  readonly calmDiagnostics?: boolean | undefined;
  readonly diagnosticsDefaultOpen?: boolean | undefined;
}

/**
 * Runs the check on mount: the Studio itself mounts only once the creator opens 视频, so the
 * probe never runs for a Session that never looks at video. The route caches it for 30 s.
 */
export function VideoEnvironment({
  sessionId,
  layout = "inline",
  calmDiagnostics = false,
  diagnosticsDefaultOpen = true
}: VideoEnvironmentProps) {
  const [preflight, setPreflight] = useState<VideoPreflight | "failed">();
  const [attempt, setAttempt] = useState(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refresh = useCallback(() => { setAttempt((value) => value + 1); }, []);
  useMediaSettingsRefresh(refresh, typeof preflight === "object" ? preflight.settings : undefined);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint("video-preflight", sessionId), { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
      const summary = await response.json() as VideoPreflight;
      if (!controller.signal.aborted) {
        setPreflight(summary);
        setRefreshFailed(false);
      }
    }).catch(() => {
      if (controller.signal.aborted) return;
      setPreflight((current) => current ?? "failed");
      setRefreshFailed(true);
    });
    return () => { controller.abort(); };
  }, [attempt, sessionId]);

  if (layout === "details") {
    const configuredCount = typeof preflight === "object"
      ? Object.values(preflight.settings).filter((item) => item.configured).length
      : 0;
    const settingsMeta = typeof preflight === "object"
      ? configuredCount > 0 ? `已配置 ${String(configuredCount)} 项` : "可选 · 默认本机"
      : preflight === "failed" ? "读取失败" : "读取中…";
    return <>
      <details className="oh-video-details-card oh-media-settings oh-video-details-settings">
        <summary>
          <span>语音与转写设置</span>
          <small className="oh-video-details-meta">{settingsMeta}</small>
        </summary>
        <div className="oh-video-details-card-body">
          {typeof preflight === "object" ? <>
            {refreshFailed && <button type="button" onClick={refresh}>媒体配置状态刷新失败 · 重试</button>}
            {Object.entries(preflight.settings).map(([name, state]) =>
              <MediaSettingEditor key={name} name={name} state={state} writable={preflight.writable && !preflight.readOnly?.includes(name)} />
            )}
            <MediaSettingsHelp writable={preflight.writable} />
          </>
            : preflight === "failed" ? <button type="button" onClick={() => { setPreflight(undefined); refresh(); }}>语音与转写设置读取失败 · 重试</button>
              : <p className="oh-video-details-muted oh-loading-state">正在读取语音与转写设置…</p>}
        </div>
      </details>
      <details className="oh-video-details-card oh-video-details-diagnostics" open={diagnosticsDefaultOpen}>
        <summary>
          <span>环境诊断（高级）</span>
          <small className="oh-video-details-meta">{calmDiagnostics ? "技术详情" : "Python / ffmpeg / 语音"}</small>
        </summary>
        <div className="oh-video-environment" role="group" aria-label="视频运行环境" data-calm={calmDiagnostics ? "true" : undefined}>
          {typeof preflight === "object" ? <>
            {refreshFailed && <button type="button" onClick={refresh}>媒体配置状态刷新失败 · 重试</button>}
            <VideoDiagnosticsRows preflight={preflight} />
          </>
            : preflight === "failed" ? <button type="button" onClick={() => { setPreflight(undefined); refresh(); }}>环境检查失败 · 重试</button>
              : <em>正在检查 Python、ffmpeg、TTS 与 ASR 运行环境…</em>}
        </div>
      </details>
    </>;
  }

  return <div className="oh-video-environment" role="group" aria-label="视频运行环境">
    <strong>运行环境</strong>
    {typeof preflight === "object" ? <>
      {refreshFailed && <button type="button" onClick={refresh}>媒体配置状态刷新失败 · 重试</button>}
      <VideoEnvironmentReport preflight={preflight} />
    </>
      : preflight === "failed" ? <button type="button" onClick={() => { setPreflight(undefined); refresh(); }}>环境检查失败 · 重试</button>
        : <em>正在检查 Python、ffmpeg、TTS 与 ASR 运行环境…</em>}
  </div>;
}
