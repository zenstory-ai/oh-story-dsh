/** Texts of the game workbench. */
export const zh = {
  "game.refresh": "刷新游戏项目"
} as const satisfies Record<string, string>;

export const en = {
  "game.refresh": "Refresh game projects"
} as const satisfies Record<keyof typeof zh, string>;
