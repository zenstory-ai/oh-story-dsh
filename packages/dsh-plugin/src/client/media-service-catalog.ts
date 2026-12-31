/** The media services creators can connect, by provider name. Variable names stay out of the text they read. */
import type { MediaSettingState } from "../media-credentials.js";
import type { I18n, PlainKey } from "./i18n.js";
import type { zh } from "./locales/media.js";

/** A text of `locales/media.ts`: the Host reads this catalog too, and looks the Chinese up there without the rest of the interface. */
export type MediaKey = Extract<keyof typeof zh, PlainKey>;

export type MediaSettingStates = Readonly<Record<string, MediaSettingState>>;

/** What both preflight routes report about media settings: whether each is set, never its value. */
export interface MediaPreflightSettings {
  readonly settings: MediaSettingStates;
  readonly writable: boolean;
  readonly readOnly?: readonly string[] | undefined;
}

export interface MediaServiceField {
  /** The variable written, then the older names the bundled scripts still read after it. */
  readonly names: readonly [string, ...string[]];
  readonly label: MediaKey;
  readonly note?: MediaKey;
  /** A value the service takes today, shown in the empty box. */
  readonly example?: string;
  /** Where to create what the field asks for: one page, or one per region. */
  readonly pages?: readonly { readonly label: MediaKey; readonly url: string }[];
  /** Without it the service asks the creator for more before it can run. */
  readonly needed?: true;
  /** Rarely needed, so folded away. */
  readonly advanced?: true;
}

export interface MediaService {
  readonly id: string;
  readonly name: MediaKey;
  readonly purpose: MediaKey;
  readonly fields: readonly MediaServiceField[];
}

const API_KEY = "media.field.apiKey";
const API_URL = "media.field.apiUrl";
const MODEL = "media.field.model";

const OPENAI_KEY_PAGES: MediaServiceField["pages"] = [{ label: "media.page.openai", url: "https://platform.openai.com/api-keys" }];
const MINIMAX_KEY: MediaServiceField = {
  names: ["MINIMAX_API_KEY"], label: API_KEY, needed: true, note: "media.note.minimaxKey", pages: [
    { label: "media.page.minimaxChina", url: "https://platform.minimaxi.com/user-center/basic-information/interface-key" },
    { label: "media.page.minimaxInternational", url: "https://platform.minimax.io/user-center/basic-information/interface-key" }
  ]
};

const MINIMAX_URL: MediaServiceField = { names: ["MINIMAX_BASE_URL"], label: API_URL, note: "media.note.minimaxUrlV1" };

/** One per bundled short-drama adapter, with the adapter's id. */
export const DRAMA_MEDIA_SERVICES: readonly MediaService[] = [
  {
    id: "openai-image", name: "media.openaiImage.name", purpose: "media.openaiImage.purpose", fields: [
      { names: ["OPENAI_API_KEY"], label: API_KEY, needed: true, note: "media.note.keySharedWithSpeech", pages: OPENAI_KEY_PAGES },
      { names: ["OPENAI_IMAGE_MODEL"], label: MODEL, needed: true, example: "gpt-image-2.6", note: "media.note.modelPerRun" },
      { names: ["OPENAI_BASE_URL"], label: API_URL, note: "media.note.openaiUrl" }
    ]
  },
  {
    id: "seedance", name: "media.seedance.name", purpose: "media.shotVideo.purpose", fields: [
      { names: ["ARK_API_KEY"], label: API_KEY, needed: true, pages: [{ label: "media.page.ark", url: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey" }] },
      { names: ["SEEDANCE_MODEL"], label: MODEL, needed: true, example: "doubao-seedance-2-6-261215", note: "media.note.arkModel" },
      { names: ["SEEDANCE_BASE_URL"], label: API_URL, note: "media.note.arkUrl" },
      { names: ["SEEDANCE_ALLOWED_RATIOS"], label: "media.field.ratios", note: "media.note.ratios", advanced: true },
      { names: ["SEEDANCE_MIN_DURATION"], label: "media.field.minDuration", note: "media.note.withMaxDuration", advanced: true },
      { names: ["SEEDANCE_MAX_DURATION"], label: "media.field.maxDuration", note: "media.note.withMinDuration", advanced: true },
      { names: ["SEEDANCE_POLL_INTERVAL"], label: "media.field.pollInterval", advanced: true },
      { names: ["SEEDANCE_TIMEOUT_SECONDS"], label: "media.field.timeout", advanced: true }
    ]
  },
  {
    id: "minimax-h3", name: "media.minimaxVideo.name", purpose: "media.shotVideo.purpose", fields: [
      MINIMAX_KEY,
      { names: ["MINIMAX_VIDEO_MODEL"], label: MODEL, needed: true, example: "MiniMax-H3", note: "media.note.enabledModel" },
      { names: ["MINIMAX_VIDEO_BASE_URL"], label: API_URL, note: "media.note.minimaxUrlV2" },
      { names: ["MINIMAX_VIDEO_ALLOWED_RATIOS", "MINIMAX_VIDEO_RATIOS"], label: "media.field.ratios", note: "media.note.ratios", advanced: true },
      { names: ["MINIMAX_VIDEO_ALLOWED_RESOLUTIONS", "MINIMAX_VIDEO_RESOLUTIONS"], label: "media.field.resolutions", note: "media.note.resolutions", advanced: true },
      { names: ["MINIMAX_VIDEO_MIN_DURATION"], label: "media.field.minDuration", note: "media.note.withMaxDuration", advanced: true },
      { names: ["MINIMAX_VIDEO_MAX_DURATION"], label: "media.field.maxDuration", note: "media.note.withMinDuration", advanced: true },
      { names: ["MINIMAX_VIDEO_POLL_INTERVAL"], label: "media.field.pollInterval", advanced: true },
      { names: ["MINIMAX_VIDEO_TIMEOUT_SECONDS"], label: "media.field.timeout", advanced: true }
    ]
  },
  {
    id: "minimax-music", name: "media.minimaxMusic.name", purpose: "media.minimaxMusic.purpose", fields: [
      MINIMAX_KEY,
      { names: ["MINIMAX_MUSIC_MODEL"], label: MODEL, needed: true, example: "music-2.6", note: "media.note.modelPerRun" },
      MINIMAX_URL
    ]
  },
  { id: "minimax-speech", name: "media.minimaxSpeech.name", purpose: "media.minimaxSpeech.purpose", fields: [MINIMAX_KEY, MINIMAX_URL] }
];

/** Voices first; `tts.py` picks the first configured one in this order, with IndexTTS before OpenAI. */
export const VIDEO_MEDIA_SERVICES: readonly MediaService[] = [
  {
    id: "fish", name: "media.fish.name", purpose: "media.fish.purpose", fields: [
      { names: ["FISH_API_KEY", "FISH_AUDIO_API_KEY"], label: API_KEY, needed: true, pages: [{ label: "media.page.fish", url: "https://fish.audio/app/api-keys/" }] },
      { names: ["FISH_VOICE_ID"], label: "media.field.voice", note: "media.note.fishVoice" },
      { names: ["FISH_MODEL", "FISH_TTS_MODEL"], label: MODEL, note: "media.note.defaultModel" },
      { names: ["FISH_TTS_URL"], label: API_URL, note: "media.note.fishUrl" }
    ]
  },
  {
    id: "openai-speech", name: "media.openaiSpeech.name", purpose: "media.openaiSpeech.purpose", fields: [
      { names: ["OPENAI_API_KEY"], label: API_KEY, needed: true, note: "media.note.keySharedWithImages", pages: OPENAI_KEY_PAGES },
      { names: ["TTS_API_URL"], label: API_URL, needed: true, note: "media.note.openaiSpeechUrl" },
      { names: ["TTS_MODEL"], label: MODEL, note: "media.note.defaultModel" }
    ]
  },
  {
    id: "index-tts", name: "media.indexTts.name", purpose: "media.indexTts.purpose", fields: [
      { names: ["INDEX_TTS_ENDPOINT"], label: API_URL, needed: true },
      { names: ["INDEX_TTS_VOICE"], label: "media.field.voice", needed: true, note: "media.note.voicePerRun" }
    ]
  },
  {
    id: "asr", name: "media.asr.name", purpose: "media.asr.purpose", fields: [
      { names: ["ASR_API_KEY"], label: API_KEY, needed: true },
      { names: ["ASR_API_URL"], label: API_URL, needed: true },
      { names: ["ASR_MODEL"], label: MODEL, note: "media.note.defaultModel" }
    ]
  }
];

export function isConfigured(field: MediaServiceField, settings: MediaSettingStates): boolean {
  return field.names.some((name) => settings[name]?.configured === true);
}

type MediaServiceTone = "ready" | "partial" | "idle";

export interface MediaServiceState {
  readonly text: string;
  readonly tone: MediaServiceTone;
}

/** What the settings of a service come to, before it is put into words. */
function connection(service: MediaService, settings: MediaSettingStates) {
  const needed = service.fields.filter((field) => field.needed === true);
  const missing = needed.filter((field) => !isConfigured(field, settings));
  // The first needed field is what connects the service: its key, or its address where it has no key.
  const [main] = needed;
  // The Host reports a source without `configured` for an address it refuses to send a key to.
  const refused = service.fields.find((field) => !isConfigured(field, settings) && field.names.some((name) => settings[name]?.source !== undefined));
  const tone: MediaServiceTone = refused !== undefined ? "partial"
    : main !== undefined && missing.includes(main) ? "idle"
      : missing.length === 0 ? "ready" : "partial";
  return { main, missing, refused, tone };
}

export function mediaServiceState(i18n: I18n, service: MediaService, settings: MediaSettingStates): MediaServiceState {
  const { main, missing, refused, tone } = connection(service, settings);
  const { t } = i18n;
  if (refused !== undefined) return { text: t("media.state.refused", { field: t(refused.label) }), tone };
  if (main === undefined) return { text: t("media.state.connected"), tone };
  const field = t(main.label);
  if (tone === "idle") return { text: t("media.state.none", { field }), tone };
  if (tone === "ready") return { text: t("media.state.ready", { field }), tone };
  // Chinese sets a space before the Latin letters of "API".
  const latin = missing[0]?.label === API_KEY || missing[0]?.label === API_URL;
  return { text: t(latin ? "media.state.missingApi" : "media.state.missing", { field, missing: i18n.list(missing.map((item) => t(item.label))) }), tone };
}

/** How many of the services need nothing more; every header that counts them uses this. */
export function readyServices(services: readonly MediaService[], settings: MediaSettingStates): number {
  return services.filter((service) => connection(service, settings).tone === "ready").length;
}
