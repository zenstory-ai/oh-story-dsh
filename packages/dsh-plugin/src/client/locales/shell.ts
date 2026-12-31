/** Texts of the workbench around the four studios, the novel workbench, the welcome guide and the tool cards. */
export const zh = {
  "shell.boundary.workbench": "创作工作台",
  "shell.boundary.title": "{label}渲染遇到问题",
  "shell.boundary.unknown": "发生了意外的界面错误。",
  "shell.boundary.reload": "重新加载视图",
  "shell.boundary.collapse": "收起工作台",

  "shell.session.unavailable": "DSH 会话当前不可用。",
  "shell.jobs.stopFailed": "没有停止成功：暂时联系不上 DSH 的后台任务，请稍后再试。",

  "shell.document.readFailed": "没能读到最新内容，请点刷新再试。",
  "shell.document.saveFailed": "没保存成功，你的改动还在，请再按一次保存。",
  "shell.document.removed": "文件已从工作区移除。本地草稿仍保留，可复制后放弃草稿。",

  "shell.shortcuts.save": "保存文稿",
  "shell.shortcuts.workbench": "展开或收起创作工作台",
  "shell.shortcuts.directory": "显示或隐藏目录",
  "shell.shortcuts.reading": "切换阅读与编辑",
  "shell.shortcuts.previousChapter": "上一章",
  "shell.shortcuts.nextChapter": "下一章",

  "shell.refresh": "刷新项目文件"
} as const satisfies Record<string, string>;

export const en = {
  "shell.boundary.workbench": "Workbench",
  "shell.boundary.title": "{label} could not be shown",
  "shell.boundary.unknown": "Something unexpected went wrong in the interface.",
  "shell.boundary.reload": "Reload view",
  "shell.boundary.collapse": "Close the workbench",

  "shell.session.unavailable": "The DSH session is not available right now.",
  "shell.jobs.stopFailed": "Not stopped: DSH's background jobs cannot be reached right now. Try again later.",

  "shell.document.readFailed": "The latest content could not be read. Refresh to try again.",
  "shell.document.saveFailed": "Not saved. Your changes are still here; save again.",
  "shell.document.removed": "The file was removed from the workspace. Your local draft is kept; copy what you need, then discard it.",

  "shell.shortcuts.save": "Save document",
  "shell.shortcuts.workbench": "Open or close the workbench",
  "shell.shortcuts.directory": "Show or hide the file list",
  "shell.shortcuts.reading": "Switch between reading and editing",
  "shell.shortcuts.previousChapter": "Previous chapter",
  "shell.shortcuts.nextChapter": "Next chapter",

  "shell.refresh": "Refresh project files"
} as const satisfies Record<keyof typeof zh, string>;
