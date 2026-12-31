import type { VideoPreflightStatus } from "../workspace-route.js";
import { readyServices, VIDEO_MEDIA_SERVICES } from "./media-service-catalog.js";
import { MediaPreflightNotice, MediaServiceList, MediaServicesHelp, useMediaPreflight, VoiceChoice } from "./media-services.js";

export type VideoPreflight = VideoPreflightStatus;

/** The host-process readiness rows; values never leave the process, only whether each is set. */
export function VideoDiagnosticsRows({ preflight }: { readonly preflight: VideoPreflight }) {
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
      ffmpeg {!preflight.ffmpeg.ok ? "未找到" : preflight.ffmpeg.subtitles ? "可用 · 含字幕滤镜" : "可用 · 字幕可能无法直接烧进画面"}
    </span>
    {preflight.ffmpeg.ok && !preflight.ffmpeg.subtitles && <em>可以先让 AI 出无字幕的成片并另存字幕文件，或请它说明怎样换成带 libass 的 ffmpeg，装之前会先问你。</em>}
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

/** The voice and transcription services, and the folded check of the machine DSH runs on. The route caches the check for 30 s. */
export function VideoEnvironment({ calmDiagnostics = false }: { readonly calmDiagnostics?: boolean | undefined }) {
  const request = useMediaPreflight<VideoPreflight>("video-preflight");
  const { preflight } = request;
  const connected = typeof preflight === "object"
    ? readyServices(VIDEO_MEDIA_SERVICES, preflight.settings)
    : 0;
  return <>
    <details className="oh-video-details-card oh-media-settings oh-video-details-settings">
      <summary>
        <span>语音与转写设置</span>
        <small className="oh-video-details-meta">{preflight === "failed" ? "读取失败"
          : preflight === undefined ? "读取中…"
            : connected > 0 ? `已配置 ${String(connected)} 个服务` : "可选"}</small>
      </summary>
      <div className="oh-video-details-card-body">
        <MediaPreflightNotice request={request} />
        {typeof preflight === "object" && <>
          <VoiceChoice preflight={preflight} />
          <MediaServiceList label="视频解说的媒体服务" services={VIDEO_MEDIA_SERVICES} preflight={preflight} />
          <MediaServicesHelp services={VIDEO_MEDIA_SERVICES} writable={preflight.writable} />
        </>}
      </div>
    </details>
    <details className="oh-video-details-card oh-video-details-diagnostics">
      <summary>
        <span>环境诊断（高级）</span>
        <small className="oh-video-details-meta">{calmDiagnostics ? "技术详情" : "Python / ffmpeg / 语音"}</small>
      </summary>
      <div className="oh-video-environment" role="group" aria-label="视频运行环境" data-calm={calmDiagnostics ? "true" : undefined}>
        <MediaPreflightNotice request={request} />
        {typeof preflight === "object" && <VideoDiagnosticsRows preflight={preflight} />}
      </div>
    </details>
  </>;
}
