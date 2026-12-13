# Agent Note: 会话面板预留与真实模型 E2E 布局修复

Status: implemented

## Problem

在 DSH `0.3.0-rc.1` 上用真实模型跑 0.1.33 的四个工作台，发现以下插件问题：

- **会话面板预留没有取消**：1440px 默认布局下，工作台右侧空出约 285px，对话栏被挤到 256–319px，问答卡片的提交按钮被截断。DSH 的会话面板默认停靠（`ui-session-panel/src/client/visibility.ts:38`，`dsh.sessionPanel.pinned` 未存值即为真），探针带 `data-session-panel-reserve`（alpha.4 `SessionPanel.tsx:266`，rc.1 `:289`）。`SessionPanel.module.css:58-60` 据此在 `[data-conversation-content]` 上请求 `--dsh-chat-end-reserve: 348px`。Conversation 主体（`ConversationRoot.module.css:574-586`）算出 `--dsh-chat-end-inset`，滚动容器 `.scrollBody` 用 `padding-inline-end: var(--dsh-chat-end-inset)` 让出空间（`:610`）。工作台把这个滚动容器改成三栏 grid，这段内边距于是成了空白，内容宽度变窄后布局还会退到 medium。alpha.4 与 rc.1 的这段代码相同；rc.5 没有 end-reserve。
- 窄屏「制作 / 文稿 / 对话」切换改为 `aria-pressed` 后，`plugin.css` 仍按 `[aria-selected="true"]` 设样式，按下的一项看不出来。
- 游戏试玩外壳是只写了 `grid-template-rows: 40px minmax(0,1fr)` 的 grid，却要放最多五个子元素。没有 `grid-template-columns`，带长链接的运行期错误把隐式列撑到 1703px，「载入新版本」等按钮被挤出屏幕。
- 视频成片舞台的高度来自 `aspect-ratio`，grid 轨道不会把它交给子元素的百分比高度。9:16 成片只露出上方三分之一。
- 其他：文稿正文继承 `flex: 1 1 0` 后被来源页脚压住；视频窄屏切换用 `position: absolute`，在「对话」里会滚走；小说与视频的切换按钮盖住对话首行；编辑器标题在出现保存状态时只剩一个字；同名 SRT 标签重复；预览 iframe 同时写 `allow="…fullscreen"` 与 `allowFullScreen`，控制台报警告；短剧环境说明仍写「Drama 0.13.0」。
- `apply_patch` 长篇门禁的修复（DSH 的参数名是 `input`）只有单测，打包冒烟没有覆盖；真实模型也没有触发到这条路径。

## Decision

- **取消 end inset**：`[data-oh-story-scroller][data-oh-story-open]` 加 `padding-inline-end: 0` 与 `--dsh-chat-end-inset: 0px`。后者是可继承的注册属性，Chat 侧栏层的负外边距随之归零。`--dsh-chat-end-inset` 与冒烟专用的 `[data-session-panel-reserve]` 都登记进 `dsh-dom-contract.ts`。不改 `--dsh-chat-end-reserve`：它不可继承，只在 `[data-conversation-content]` 上读取，而插件不给那个元素打标记。
- 按下状态改选 `.oh-game-mobile-switcher button[aria-pressed="true"]`，真正的标签页仍用 `aria-selected`。`forced-colors` 下加系统色描边。
- 游戏试玩外壳改为 flex 列：横幅不伸缩、`min-width: 0`；状态栏高度取 `--oh-game-status-height`（默认 40px，紧凑 46px，窄屏 72px），替代原来按 `data-update` / `data-runtime-error` 组合写的 `grid-template-rows`；舞台用 `flex: 1 1 0`。错误文本 `overflow-wrap: anywhere`。新版本已就绪且有运行期错误时，「载入新版本」放进错误栏，独立横幅不再重复显示；错误栏与按钮组可换行（`flex-wrap: wrap`，按钮组不再 `flex: none`），窄面板里四个按钮放不下时换行而不是挤掉报错文字。不自动载入，以免打断正在进行的试玩。
- 成片 `<video>` 绝对定位铺满舞台，`object-fit: contain`。
- 文稿正文 `flex: none; min-height: auto`。视频窄屏切换按小说的做法改为 sticky，「对话」中滚动容器可纵向滚动。两个工作台在「对话」里给顶层对话流加 52px 上内边距。编辑器文件名 `min-width: min(5em, 100%)`，标题行可换行。同名字幕在标签里带上父目录，父目录也同名时继续向上加段直到唯一。删除 `allowFullScreen`。环境说明去掉版本号。
- **测试**：新增 `tests/workbench-css-contract.test.ts`，固定以上样式契约。打包冒烟新增四项：
  - drama-layout：在 1440×900 下，alpha.4+ 必须存在发出预留请求的探针，滚动容器的 `padding-inline-end` 为 0，对话栏右缘到达内容区右缘，宽度不小于 320px。
  - 窄屏切换契约：按下与未按下两项的计算样式（背景、颜色、字重）必须不同。
  - video：「对话」里首行在切换按钮下方，滚到底后切换按钮仍在视口顶部。
  - 新场景 long-write-gate：仅 alpha.4+，因为 rc.5 的 Standard 预设 `applyPatch: false`。模拟模型用 `apply_patch` 的 `input` 新建 `正文/第099章_补丁越界.md`，该章没有细纲。要求工具结果为错误且含门禁原文，文件不落盘，模型收到的工具结果里有拒绝说明。

## Alternatives considered

- **在 Conversation 主体上把 `--dsh-chat-end-reserve` 设为 0**：需要给 DSH 的 `[data-conversation-content]` 再打一个插件标记，且只能在请求端取消。取消 inset 作用于真正移动的元素，三条线上都安全，rc.5 没有该变量也不受影响。
- **关闭会话面板停靠偏好**：那是用户在 DSH 里的选择，插件不应改写 DSH 的 localStorage。
- **游戏外壳保留 grid，按横幅数量写行模板**：原来就是这样做的，漏掉了全屏提示这一种组合。flex 列不依赖子元素个数。
- **出现运行期错误时自动载入新版本**：报错可能无害，自动刷新会丢掉试玩进度。

## Consequences

- 会话面板在工作台打开时仍会渲染。对话栏里放不下停靠面板，面板转为浮层，由 DSH 的开关打开。DSH 的列宽拖拽条仍按 inset 计算位置，但被工作台的创作栏（z-index 9）盖住，不受影响。
- 新的冒烟断言在 alpha.4 与 rc.1 上依赖会话面板默认停靠。DSH 若改了这个默认值，探针检查会失败并说明原因，不会静默放过。

## Verification

- `tests/workbench-css-contract.test.ts`、`tests/video-project.test.ts`（同名字幕）、`scripts/dsh-dom-literals.test.ts`（样式表可写 `--dsh-chat-end-inset`）。
- 打包冒烟 `pnpm test:dsh:next`、`pnpm test:dsh:alpha`、`pnpm test:dsh`。

来源：0dc39a2（fix: real-model E2E findings for 0.1.33）；评审修正随「fix: address review of E2E findings」提交。
