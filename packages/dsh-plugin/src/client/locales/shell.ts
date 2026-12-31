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
  "shell.document.saveFailed.unreachable": "没保存成功，你的改动还在。连不上 DSH，请确认它还在运行，再按一次保存。",
  "shell.document.saveFailed.notWritten": "没保存成功，你的改动还在。DSH 没能写入文件，请再按一次保存。",
  "shell.document.saveFailed.refused": "没保存成功，你的改动还在。DSH 没有接受这次保存，请先复制你的改动，再刷新页面。",
  "shell.document.saveFailed.reason": "没保存成功，你的改动还在。{reason}",
  "shell.passage": "选段",
  "shell.passage.untitled": "选中的文字",
  "shell.passage.from": "选自「{section}」：",

  "shell.shortcuts.save": "保存文稿",
  "shell.shortcuts.workbench": "展开或收起创作工作台",
  "shell.shortcuts.directory": "显示或隐藏目录",
  "shell.shortcuts.reading": "切换阅读与编辑",
  "shell.shortcuts.previousChapter": "上一章",
  "shell.shortcuts.nextChapter": "下一章",

  "shell.refresh": "刷新项目文件",
  "shell.words.document": "{words} 字",
  "shell.words.book": "全书 {words} 字",
  "shell.words.bookPartial": "全书 {words} 字（{count} 章未计入）",
  "shell.words.bookPartial.one": "全书 {words} 字（{count} 章未计入）",
  "shell.words.rule": "字数含标点，不含空格、换行和标题行",
  "shell.words.rule.book": "字数含标点，不含空格、换行和标题行。全书按已保存的 {count} 章合计",
  "shell.words.rule.book.one": "字数含标点，不含空格、换行和标题行。全书按已保存的 {count} 章合计",
  "shell.words.rule.bookPartial": "字数含标点，不含空格、换行和标题行。全书按已保存的 {count} 章合计，另有 {unread} 章读不出来，没有计入",
  "shell.words.rule.bookPartial.one": "字数含标点，不含空格、换行和标题行。全书按已保存的 {count} 章合计，另有 {unread} 章读不出来，没有计入"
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
  "shell.document.saveFailed.unreachable": "Not saved. Your changes are still here. Could not reach DSH: check that it is still running, then save again.",
  "shell.document.saveFailed.notWritten": "Not saved. Your changes are still here. DSH could not write the file; save again.",
  "shell.document.saveFailed.refused": "Not saved. Your changes are still here. DSH did not accept this save; copy your changes, then reload the page.",
  "shell.document.saveFailed.reason": "Not saved. Your changes are still here. {reason}",
  "shell.passage": "Passage",
  "shell.passage.untitled": "Selected text",
  "shell.passage.from": "From \"{section}\":",

  "shell.shortcuts.save": "Save document",
  "shell.shortcuts.workbench": "Open or close the workbench",
  "shell.shortcuts.directory": "Show or hide the file list",
  "shell.shortcuts.reading": "Switch between reading and editing",
  "shell.shortcuts.previousChapter": "Previous chapter",
  "shell.shortcuts.nextChapter": "Next chapter",

  "shell.refresh": "Refresh project files",
  "shell.words.document": "{words} characters",
  "shell.words.book": "Book: {words} characters",
  "shell.words.bookPartial": "Book: {words} characters ({count} chapters not counted)",
  "shell.words.bookPartial.one": "Book: {words} characters ({count} chapter not counted)",
  "shell.words.rule": "Punctuation counts; spaces, line breaks and the title line do not",
  "shell.words.rule.book": "Punctuation counts; spaces, line breaks and the title line do not. The book is the total of {count} saved chapters",
  "shell.words.rule.book.one": "Punctuation counts; spaces, line breaks and the title line do not. The book is the total of {count} saved chapter",
  "shell.words.rule.bookPartial": "Punctuation counts; spaces, line breaks and the title line do not. The book is the total of {count} saved chapters; {unread} more could not be read and are not counted",
  "shell.words.rule.bookPartial.one": "Punctuation counts; spaces, line breaks and the title line do not. The book is the total of {count} saved chapter; {unread} more could not be read and are not counted"
} as const satisfies Record<keyof typeof zh, string>;
