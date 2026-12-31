import type { VideoPreflightStatus } from "../workspace-route.js";
import { useI18n } from "./i18n.js";
import { readyServices, VIDEO_MEDIA_SERVICES } from "./media-service-catalog.js";
import { MediaPreflightNotice, MediaServiceList, MediaServicesHelp, useMediaPreflight, VoiceChoice } from "./media-services.js";

export type VideoPreflight = VideoPreflightStatus;

/** The host-process readiness rows; values never leave the process, only whether each is set. */
export function VideoDiagnosticsRows({ preflight }: { readonly preflight: VideoPreflight }) {
  const { t, rich } = useI18n();
  // DSH scrubs *KEY* variables from the Agent's shell, so a key set on the DSH process reaches the
  // scripts only through oh_story_media_run; never call it plainly "configured".
  const hidden = (...names: readonly string[]): string => names.some((name) => preflight.hostOnlyKeys.includes(name))
    ? ` · ${t("video.env.hidden")}`
    : "";
  const anyTts = preflight.tts.local.ok || preflight.tts.fish || preflight.tts.openai || preflight.tts.indexTts;
  const anyAsr = preflight.asr.localWhisper.ok || preflight.asr.remote;
  return <>
    <span data-ready={preflight.python.ok || undefined}>
      Python {preflight.python.version ?? t("shared.notFound")}{preflight.python.ok ? "" : ` · ${t("video.env.needs", { minimum: preflight.python.minimum })}`}
    </span>
    <span data-ready={(preflight.ffmpeg.ok && preflight.ffmpeg.subtitles) || undefined}>
      ffmpeg {t(!preflight.ffmpeg.ok ? "shared.notFound" : preflight.ffmpeg.subtitles ? "video.env.ffmpeg.subtitles" : "video.env.ffmpeg.noSubtitles")}
    </span>
    {preflight.ffmpeg.ok && !preflight.ffmpeg.subtitles && <em>{t("video.env.ffmpeg.advice")}</em>}
    <span data-ready={preflight.ffprobe.ok || undefined}>
      ffprobe {t(preflight.ffprobe.ok ? "video.env.available" : "shared.notFound")}
    </span>
    <strong className="oh-video-env-group">{t("video.env.tts")}</strong>
    <span data-ready={preflight.tts.local.ok || undefined} data-optional={!preflight.tts.local.ok && anyTts ? "true" : undefined}>
      {preflight.tts.local.ok ? t("video.env.localTts", { engine: preflight.tts.local.engine ?? t("video.env.localTts.system") }) : t("video.env.localTts.none")}
    </span>
    <span data-ready={preflight.tts.fish || undefined} data-optional={!preflight.tts.fish && anyTts ? "true" : undefined}>
      {preflight.tts.fish ? `${t("video.env.fish")}${hidden("FISH_API_KEY", "FISH_AUDIO_API_KEY")}` : t("video.env.fish.none")}
    </span>
    <span data-ready={preflight.tts.openai || undefined} data-optional={!preflight.tts.openai && anyTts ? "true" : undefined}>
      {preflight.tts.openai
        ? `${t("video.env.openai")}${hidden("OPENAI_API_KEY")}`
        : preflight.tts.openaiApiKey === true
          ? `${t("video.env.openai.keyOnly")}${hidden("OPENAI_API_KEY")}`
          : t("video.env.openai.none")}
    </span>
    <span data-ready={preflight.tts.indexTts || undefined} data-optional={!preflight.tts.indexTts && anyTts ? "true" : undefined}>
      {t(!preflight.tts.indexTts ? "video.env.indexTts.none"
        : preflight.tts.indexTtsVoice === true ? "video.env.indexTts" : "video.env.indexTts.noVoice")}
    </span>
    <strong className="oh-video-env-group">{t("video.env.asr")}</strong>
    <span data-ready={preflight.asr.localWhisper.ok || undefined} data-optional={!preflight.asr.localWhisper.ok && anyAsr ? "true" : undefined}>
      {preflight.asr.localWhisper.ok ? t("video.env.whisper", { cli: preflight.asr.localWhisper.cli ?? "CLI" }) : t("video.env.whisper.none")}
    </span>
    <span data-ready={preflight.asr.remote || undefined} data-optional={!preflight.asr.remote && anyAsr ? "true" : undefined}>
      {preflight.asr.remote ? `${t("video.env.remoteAsr")}${hidden("ASR_API_KEY")}` : t("video.env.remoteAsr.none")}
    </span>
    <em>{rich("video.env.scope", { probe: <code>scripts/probe.py</code>, check: <code>scripts/check.py</code> })}</em>
  </>;
}

/** The voice and transcription services, and the folded check of the machine DSH runs on. The route caches the check for 30 s. */
export function VideoEnvironment({ calmDiagnostics = false }: { readonly calmDiagnostics?: boolean | undefined }) {
  const { t, plural } = useI18n();
  const request = useMediaPreflight<VideoPreflight>("video-preflight");
  const { preflight } = request;
  const connected = typeof preflight === "object"
    ? readyServices(VIDEO_MEDIA_SERVICES, preflight.settings)
    : 0;
  return <>
    <details className="oh-video-details-card oh-media-settings oh-video-details-settings">
      <summary>
        <span>{t("video.env.settings")}</span>
        <small className="oh-video-details-meta">{preflight === "failed" ? t("video.env.settings.failed")
          : preflight === undefined ? t("video.env.settings.loading")
            : connected > 0 ? plural("video.env.settings.connected", connected) : t("video.env.settings.optional")}</small>
      </summary>
      <div className="oh-video-details-card-body">
        <MediaPreflightNotice request={request} />
        {typeof preflight === "object" && <>
          <VoiceChoice preflight={preflight} />
          <MediaServiceList label={t("media.services.video")} services={VIDEO_MEDIA_SERVICES} preflight={preflight} />
          <MediaServicesHelp services={VIDEO_MEDIA_SERVICES} writable={preflight.writable} />
        </>}
      </div>
    </details>
    <details className="oh-video-details-card oh-video-details-diagnostics">
      <summary>
        <span>{t("video.env.diagnostics")}</span>
        <small className="oh-video-details-meta">{t(calmDiagnostics ? "video.check.technical" : "video.env.diagnostics.parts")}</small>
      </summary>
      <div className="oh-video-environment" role="group" aria-label={t("video.env.label")} data-calm={calmDiagnostics ? "true" : undefined}>
        <MediaPreflightNotice request={request} />
        {typeof preflight === "object" && <VideoDiagnosticsRows preflight={preflight} />}
      </div>
    </details>
  </>;
}
