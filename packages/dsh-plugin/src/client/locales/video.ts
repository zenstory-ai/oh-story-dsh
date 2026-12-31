/** Texts of the video workbench. */
export const zh = {
  "video.refresh": "刷新视频项目"
} as const satisfies Record<string, string>;

export const en = {
  "video.refresh": "Refresh video projects"
} as const satisfies Record<keyof typeof zh, string>;
