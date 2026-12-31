/** Texts of the media service settings, which the drama and video workbenches and the plugin's settings page show. */
export const zh = {
  "media.services.drama": "短剧的媒体服务"
} as const satisfies Record<string, string>;

export const en = {
  "media.services.drama": "Media services for short drama"
} as const satisfies Record<keyof typeof zh, string>;
