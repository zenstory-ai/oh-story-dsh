/** Texts of the video workbench. */
export const zh = {
  "video.refresh": "刷新视频项目",
  "video.starter.footage": "我想做一条视频解说，原片是：{name}。"
} as const satisfies Record<string, string>;

export const en = {
  "video.refresh": "Refresh video projects",
  "video.starter.footage": "I want to make a video recap. The source video is: {name}."
} as const satisfies Record<keyof typeof zh, string>;
