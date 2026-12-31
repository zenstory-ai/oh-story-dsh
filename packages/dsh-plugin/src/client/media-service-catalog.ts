/** The media services creators can connect, by provider name. Variable names stay out of the text they read. */
import type { MediaSettingState } from "../media-credentials.js";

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
  readonly label: string;
  readonly note?: string;
  /** A value the service takes today, shown in the empty box. */
  readonly example?: string;
  /** Where to create what the field asks for: one page, or one per region. */
  readonly pages?: readonly { readonly text: string; readonly url: string }[];
  /** Without it the service asks the creator for more before it can run. */
  readonly needed?: true;
  /** Rarely needed, so folded away. */
  readonly advanced?: true;
}

export interface MediaService {
  readonly id: string;
  readonly name: string;
  readonly purpose: string;
  readonly fields: readonly MediaServiceField[];
}

const API_KEY = "API 密钥";
const API_URL = "API 地址";
const MODEL = "模型";

const OPENAI_KEY_PAGES = [{ text: "去 OpenAI 创建密钥", url: "https://platform.openai.com/api-keys" }];
const MINIMAX_KEY: MediaServiceField = {
  names: ["MINIMAX_API_KEY"], label: API_KEY, needed: true, note: "MiniMax 的视频、音乐和配音共用这个密钥。", pages: [
    { text: "去国内站创建密钥", url: "https://platform.minimaxi.com/user-center/basic-information/interface-key" },
    { text: "去海外站创建密钥", url: "https://platform.minimax.io/user-center/basic-information/interface-key" }
  ]
};

function minimaxUrl(name: string, version: string): MediaServiceField {
  return { names: [name], label: API_URL, note: `不填就用海外站。国内站账号请填 https://api.minimaxi.com/${version}` };
}

/** One per bundled short-drama adapter, with the adapter's id. */
export const DRAMA_MEDIA_SERVICES: readonly MediaService[] = [
  {
    id: "openai-image", name: "OpenAI 图片", purpose: "生成角色、场景和分镜图", fields: [
      { names: ["OPENAI_API_KEY"], label: API_KEY, needed: true, note: "和 OpenAI 语音共用这个密钥。", pages: OPENAI_KEY_PAGES },
      { names: ["OPENAI_IMAGE_MODEL"], label: MODEL, needed: true, example: "gpt-image-2.6", note: "不填的话，每次生成前要告诉 AI 用哪个模型。" },
      { names: ["OPENAI_BASE_URL"], label: API_URL, note: "不填就用 OpenAI 官方地址。" }
    ]
  },
  {
    id: "seedance", name: "Seedance 视频", purpose: "把分镜生成视频片段", fields: [
      { names: ["ARK_API_KEY"], label: API_KEY, needed: true, pages: [{ text: "去火山方舟创建密钥", url: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey" }] },
      { names: ["SEEDANCE_MODEL"], label: MODEL, needed: true, example: "doubao-seedance-2-6-261215", note: "填火山方舟里已经开通的模型 ID。" },
      { names: ["SEEDANCE_BASE_URL"], label: API_URL, note: "不填就用火山方舟官方地址。" },
      { names: ["SEEDANCE_ALLOWED_RATIOS"], label: "可用画面比例", note: "用英文逗号隔开，例如 9:16,16:9。", advanced: true },
      { names: ["SEEDANCE_MIN_DURATION"], label: "最短时长（秒）", note: "和最长时长一起填。", advanced: true },
      { names: ["SEEDANCE_MAX_DURATION"], label: "最长时长（秒）", note: "和最短时长一起填。", advanced: true },
      { names: ["SEEDANCE_POLL_INTERVAL"], label: "查询间隔（秒）", advanced: true },
      { names: ["SEEDANCE_TIMEOUT_SECONDS"], label: "最多等待（秒）", advanced: true }
    ]
  },
  {
    id: "minimax-h3", name: "MiniMax H3 视频", purpose: "把分镜生成视频片段", fields: [
      MINIMAX_KEY,
      { names: ["MINIMAX_VIDEO_MODEL"], label: MODEL, needed: true, example: "MiniMax-H3", note: "填账号里已经开通的模型。" },
      minimaxUrl("MINIMAX_VIDEO_BASE_URL", "v2"),
      { names: ["MINIMAX_VIDEO_ALLOWED_RATIOS", "MINIMAX_VIDEO_RATIOS"], label: "可用画面比例", note: "用英文逗号隔开，例如 9:16,16:9。", advanced: true },
      { names: ["MINIMAX_VIDEO_ALLOWED_RESOLUTIONS", "MINIMAX_VIDEO_RESOLUTIONS"], label: "可用清晰度", note: "用英文逗号隔开。", advanced: true },
      { names: ["MINIMAX_VIDEO_MIN_DURATION"], label: "最短时长（秒）", note: "和最长时长一起填。", advanced: true },
      { names: ["MINIMAX_VIDEO_MAX_DURATION"], label: "最长时长（秒）", note: "和最短时长一起填。", advanced: true },
      { names: ["MINIMAX_VIDEO_POLL_INTERVAL"], label: "查询间隔（秒）", advanced: true },
      { names: ["MINIMAX_VIDEO_TIMEOUT_SECONDS"], label: "最多等待（秒）", advanced: true }
    ]
  },
  {
    id: "minimax-music", name: "MiniMax 音乐", purpose: "生成配乐", fields: [
      MINIMAX_KEY,
      { names: ["MINIMAX_MUSIC_MODEL"], label: MODEL, needed: true, example: "music-2.6", note: "不填的话，每次生成前要告诉 AI 用哪个模型。" },
      minimaxUrl("MINIMAX_BASE_URL", "v1")
    ]
  },
  { id: "minimax-speech", name: "MiniMax 配音", purpose: "生成角色对白", fields: [MINIMAX_KEY, minimaxUrl("MINIMAX_BASE_URL", "v1")] }
];

/** Voices first; `tts.py` picks the first configured one in this order, with IndexTTS before OpenAI. */
export const VIDEO_MEDIA_SERVICES: readonly MediaService[] = [
  {
    id: "fish", name: "Fish Audio 配音", purpose: "给解说配音，可选音色", fields: [
      { names: ["FISH_API_KEY", "FISH_AUDIO_API_KEY"], label: API_KEY, needed: true, pages: [{ text: "去 Fish Audio 创建密钥", url: "https://fish.audio/app/api-keys/" }] },
      { names: ["FISH_VOICE_ID"], label: "音色", note: "填 Fish Audio 里的音色 ID。" },
      { names: ["FISH_MODEL", "FISH_TTS_MODEL"], label: MODEL, note: "不填就用默认模型。" },
      { names: ["FISH_TTS_URL"], label: API_URL, note: "不填就用 Fish Audio 官方地址。" }
    ]
  },
  {
    id: "openai-speech", name: "OpenAI 语音", purpose: "给解说配音", fields: [
      { names: ["OPENAI_API_KEY"], label: API_KEY, needed: true, note: "和 OpenAI 图片共用这个密钥。", pages: OPENAI_KEY_PAGES },
      { names: ["TTS_API_URL"], label: API_URL, needed: true, note: "官方地址是 https://api.openai.com/v1/audio/speech" },
      { names: ["TTS_MODEL"], label: MODEL, note: "不填就用默认模型。" }
    ]
  },
  {
    id: "index-tts", name: "IndexTTS", purpose: "用自己部署的配音服务", fields: [
      { names: ["INDEX_TTS_ENDPOINT"], label: API_URL, needed: true },
      { names: ["INDEX_TTS_VOICE"], label: "音色", needed: true, note: "不填的话，每次配音前要告诉 AI 用哪个音色。" }
    ]
  },
  {
    id: "asr", name: "语音转文字", purpose: "原片没有字幕时，把对白转成文字", fields: [
      { names: ["ASR_API_KEY"], label: API_KEY, needed: true },
      { names: ["ASR_API_URL"], label: API_URL, needed: true },
      { names: ["ASR_MODEL"], label: MODEL, note: "不填就用默认模型。" }
    ]
  }
];

export function isConfigured(field: MediaServiceField, settings: MediaSettingStates): boolean {
  return field.names.some((name) => settings[name]?.configured === true);
}

export interface MediaServiceState {
  readonly text: string;
  readonly tone: "ready" | "partial" | "idle";
}

export function mediaServiceState(service: MediaService, settings: MediaSettingStates): MediaServiceState {
  const needed = service.fields.filter((field) => field.needed === true);
  const missing = needed.filter((field) => !isConfigured(field, settings));
  // The first needed field is what connects the service: its key, or its address where it has no key.
  const [main] = needed;
  // The Host reports a source without `configured` for an address it refuses to send a key to.
  const refused = service.fields.find((field) => !isConfigured(field, settings) && field.names.some((name) => settings[name]?.source !== undefined));
  if (refused !== undefined) return { text: `${refused.label}不能用，请重新填写`, tone: "partial" };
  if (main !== undefined && missing.includes(main)) return { text: `未配置 ${main.label}`, tone: "idle" };
  const configured = main === undefined ? "已配置" : `${main.label}已配置`;
  if (missing.length === 0) return { text: configured, tone: "ready" };
  const rest = missing.map((field) => field.label).join("、");
  return { text: `${configured} · 还缺${rest.startsWith("API") ? " " : ""}${rest}`, tone: "partial" };
}

/** How many of the services need nothing more; every header that counts them uses this. */
export function readyServices(services: readonly MediaService[], settings: MediaSettingStates): number {
  return services.filter((service) => mediaServiceState(service, settings).tone === "ready").length;
}
