/** Texts of the short-drama workbench. */
export const zh = {
  "drama.draft.thisEpisode": "本集",
  "drama.draft.discuss": "我想继续调整 {episode} 的「{title}」。请先和我讨论思路，不生成任何素材。"
} as const satisfies Record<string, string>;

export const en = {
  "drama.draft.thisEpisode": "this episode",
  "drama.draft.discuss": "I want to keep working on \"{title}\" in {episode}. Discuss the approach with me first; do not generate any media."
} as const satisfies Record<keyof typeof zh, string>;
