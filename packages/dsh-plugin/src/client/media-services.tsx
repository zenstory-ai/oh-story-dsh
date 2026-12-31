import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { DramaPreflightSummary, VideoPreflightStatus } from "../workspace-route.js";
import { useI18n } from "./i18n.js";
import {
  DRAMA_MEDIA_SERVICES,
  mediaServiceState,
  VIDEO_MEDIA_SERVICES,
  type MediaPreflightSettings,
  type MediaService
} from "./media-service-catalog.js";
import { MediaServiceEditor, useMediaSettingsRefresh } from "./media-setting-editor.js";
import { ChevronDownIcon } from "./workbench-icons.js";
import { WorkbenchNotice } from "./workbench-notice.js";
import { ohStoryEndpointUrl } from "./workbench-ui.js";

function MediaServiceRow({ service, preflight }: { readonly service: MediaService; readonly preflight: MediaPreflightSettings }) {
  const i18n = useI18n();
  const { t } = i18n;
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const state = mediaServiceState(i18n, service, preflight.settings);
  const close = (): void => {
    setEditing(false);
    trigger.current?.focus();
  };
  return <li data-media-service={service.id} data-state={state.tone}>
    <div className="oh-media-service">
      <div className="oh-media-service-copy"><strong>{t(service.name)}</strong><span>{t(service.purpose)}</span></div>
      <output aria-live="polite"><i aria-hidden="true" />{state.text}</output>
      {preflight.writable && <button
        ref={trigger} type="button" className="oh-media-button"
        aria-label={`编辑 ${t(service.name)}`} aria-expanded={editing}
        onClick={() => { setEditing((current) => !current); }}
      >编辑</button>}
    </div>
    {editing && preflight.writable && <MediaServiceEditor service={service} preflight={preflight} onClose={close} />}
  </li>;
}

/** Services by provider name with what each is for, whether it is connected, and its fields on demand. */
export function MediaServiceList({ label, services, preflight }: {
  readonly label: string;
  readonly services: readonly MediaService[];
  readonly preflight: MediaPreflightSettings;
}) {
  return <ul className="oh-media-services" aria-label={label}>
    {services.map((service) => <MediaServiceRow key={service.id} service={service} preflight={preflight} />)}
  </ul>;
}

/** What holds for every service. The variable names are here for who starts DSH with them. */
export function MediaServicesHelp({ services, writable }: { readonly services: readonly MediaService[]; readonly writable: boolean }) {
  const { t } = useI18n();
  return <div className="oh-media-help">
    <p>对话模型不会生成图片、视频和语音，这些由上面的服务完成。{writable
      ? "密钥保存在运行 DSH 的电脑上，短剧、视频解说和用同一密钥的对话模型共用。API 地址只填你信得过的服务。"
      : "当前 DSH 不能在这里保存，请在启动 DSH 前设置环境变量。"}</p>
    <details className="oh-media-settings">
      <summary>高级：环境变量</summary>
      <p>这里保存的内容立即生效，并优先于启动 DSH 时的同名环境变量；移除后恢复使用环境变量。</p>
      <dl>{services.map((service) => <div key={service.id}>
        <dt>{t(service.name)}</dt>
        <dd>{service.fields.map((field) => <span key={field.names[0]}>{t(field.label)} <code>{field.names.join(" / ")}</code></span>)}</dd>
      </div>)}</dl>
    </details>
  </div>;
}

/** Whether a voice is left when no service is connected depends on the machine that runs DSH. */
export function VoiceChoice({ preflight }: { readonly preflight: VideoPreflightStatus }) {
  return <p className="oh-media-intro">任选一个配音服务即可。{preflight.tts.local.ok && "都不填时，用这台电脑自带的语音。"}</p>;
}

export interface MediaPreflightRequest<T> {
  readonly preflight: T | "failed" | undefined;
  /** The last check failed, so `preflight` may be out of date. */
  readonly stale: boolean;
  readonly refresh: () => void;
}

/** Checks on mount and after any media setting changes. The answer describes the machine DSH runs on, so it needs no Session. */
export function useMediaPreflight<T extends MediaPreflightSettings>(route: "drama-preflight" | "video-preflight"): MediaPreflightRequest<T> {
  const [preflight, setPreflight] = useState<T | "failed">();
  const [stale, setStale] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => { setAttempt((value) => value + 1); }, []);
  useMediaSettingsRefresh(refresh, typeof preflight === "object" ? preflight.settings : undefined);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(ohStoryEndpointUrl(route), { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
      const summary = await response.json() as T;
      if (controller.signal.aborted) return;
      setPreflight(summary);
      setStale(false);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setPreflight((current) => current ?? "failed");
      setStale(true);
    });
    return () => { controller.abort(); };
  }, [attempt, route]);
  return { preflight, stale, refresh };
}

export function MediaPreflightNotice({ request: { preflight, stale, refresh } }: { readonly request: MediaPreflightRequest<MediaPreflightSettings> }) {
  if (preflight === undefined) return <p className="oh-media-intro oh-loading-state" role="status">正在读取媒体服务…</p>;
  return stale ? <WorkbenchNotice message="暂时读不到媒体服务的状态。" action={{ label: "重试", onAction: refresh }} /> : null;
}

function AllMediaServices() {
  const { t } = useI18n();
  const drama = useMediaPreflight<DramaPreflightSummary>("drama-preflight");
  const video = useMediaPreflight<VideoPreflightStatus>("video-preflight");
  const loaded = [drama.preflight, video.preflight].filter((item) => typeof item === "object");
  return <div className="oh-media-all">
    <h4>短剧：图片、视频、音乐与配音</h4>
    <MediaPreflightNotice request={drama} />
    {typeof drama.preflight === "object" && <MediaServiceList label={t("media.services.drama")} services={DRAMA_MEDIA_SERVICES} preflight={drama.preflight} />}
    <h4>视频解说：配音与转文字</h4>
    <MediaPreflightNotice request={video} />
    {typeof video.preflight === "object" && <>
      <VoiceChoice preflight={video.preflight} />
      <MediaServiceList label="视频解说的媒体服务" services={VIDEO_MEDIA_SERVICES} preflight={video.preflight} />
    </>}
    {loaded.length > 0 && <MediaServicesHelp services={[...DRAMA_MEDIA_SERVICES, ...VIDEO_MEDIA_SERVICES]} writable={loaded.some((item) => item.writable)} />}
  </div>;
}

/** Every service, for the plugin's own page and 工作台设置. The check starts Python, so it waits until this is opened. */
export function MediaServicesEntry() {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return <div className="oh-media-entry">
    <button type="button" className="oh-media-entry-toggle" aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => { setOpen((current) => !current); }}>
      <span><strong>图片、视频与配音服务</strong><small>填写生成图片、视频、配乐、配音和转文字要用的密钥，所有作品共用。</small></span>
      <ChevronDownIcon size={14} />
    </button>
    {open && <div id={panel}><AllMediaServices /></div>}
  </div>;
}
