# Agent Note: 客户端的 DSH DOM 契约账本、插件自有布局属性与样式表随注册下发

Status: implemented

## Problem

架构评审 H4 与 M2：

- 工作台的布局完全靠 DSH 的 DOM 结构。`plugin.css` 用祖先 `:has(> [data-slot="conversation.session"] > .oh-story-split-surface[data-open="true"])` 选中 DSH 的滚动容器，直接选 `[data-conversation-scroll]`、`[data-composer-seat]`、`[data-chat-flow]:not([data-step-process-content])`。桥接代码用 `[data-conversation-session]`、`:not([data-sidebar-chat] *)` 找主对话。窄屏切换还把 DSH 的 Chat 根节点改成 `role="tabpanel"` 并写入 id 与 `aria-labelledby`。
- 这些字面量散落在 `index.tsx`、两份 CSS 与打包冒烟里。DSH 改一个属性，要满仓库搜，也没有检查兜底。
- 工作台样式表靠 `/api/oh-story/workbench.css` 加 `webserver/index-inject` 的 `<link>` 送达。DSH 新线已经能从客户端注册直接安装样式。

## Decision

- **账本**：新建 `packages/dsh-plugin/src/client/dsh-dom-contract.ts`。插件与冒烟触碰的每个 DSH 选择器、`data-*` 属性、`--dsh-*` 变量都在这里登记，并注明三条线（`dsh-v0.2.2-rc.5`、`dsh-v0.2.3-alpha.4`、`dsh-v0.3.0-rc.1`）上渲染它的源文件与行号，以及是否为 DSH 文档化契约。后来改为按支持的线记录文件并自动核对，见 [浏览器端改用 DSH 送达的状态](2026-12-31-client-reads-dsh-delivered-state.md)。`src` 与 `scripts/native-dsh-smoke/`（G6 起冒烟拆成场景模块）只从这里导入常量；冒烟里在页面中执行的函数改用插件自有属性，或把账本常量作为参数传入。
- **边界检查**：`scripts/dsh-dom-literals.ts` 加进 `pnpm dsh:boundary`。插件 `src` 下的 `.ts/.tsx/.css` 与 `scripts/native-dsh-*.ts` 中，只要在账本之外出现以下字面量，`pnpm verify` 就失败：`data-slot=`、`data-chat*`、`data-conversation*`、`data-composer*`、`data-sidebar-chat`、`data-step-process*`、`--dsh-*`、`class*=`。插件自有的 `data-oh-*` 不受影响。CSS 只能读或覆盖账本登记过的 `--dsh-*` 变量：`--dsh-composer-height`，以及工作台打开时清零的 `--dsh-chat-end-inset`（见 [会话面板预留与真实模型 E2E 布局修复](../bug-fix/2026-12-13-real-model-e2e-layout-fixes.md)）。测试见 `scripts/dsh-dom-literals.test.ts`。
- **插件自有属性代替 `:has()`**：桥接在找到锚点后给 DSH 元素打标记，关闭或卸载时全部移除：
  - 滚动容器：`data-oh-story-scroller`；工作台打开时另加 `data-oh-story-open`
  - 会话槽锚点：`data-oh-story-session-slot`
  - Composer 座位：`data-oh-story-composer`，座位重挂载时由现有 MutationObserver 重新标记
  - 顶层对话流：`data-oh-story-chat-flow`，以 `isConnected` 判断是否需要重找，不在每个 token 上做查询

  `plugin.css` 与 `video-studio.css` 只选这些属性，祖先 `:has()` 全部去掉；剩下的 `:has()` 只作用于插件自己的元素。视频工作室原来的 `data-chat-open` 与 DSH 的 `data-chat*` 命名空间撞名，改为 `data-oh-chat-open`。
- **主对话识别**：`isMainConversation` 在有 `data-conversation-variant` 时读它。该属性在 alpha.4 与 rc.1 的 `ConversationContent.tsx:220` 渲染，并写进 `ui-conversation/README.md#end-reserve`。rc.5 不渲染它，退回「没有 `[data-sidebar-chat]` 祖先」（rc.5 `ui-subagent/src/client/sidebar-chat/index.tsx:156`）。退出条件：放弃 0.2.2 线时删掉第二个分支。`data-conversation-session` 在三条线上都没有文档，但 DSH 自己的 e2e（`assembled-boot.ts`）也读它，账本里标为 `documented: false`。
- **不再改写 DSH 的 Chat 根节点**：窄屏的「制作 / 对话」由 `tablist` 改为 `role="group"` 下两个带 `aria-pressed` 的按钮。「制作」的 `aria-controls` 指向插件自己的工作室元素，「对话」不指向任何 id。GameStudio、VideoStudio 与小说编辑区不再声明 `tabpanel`。删除给 Chat 根写 `id`/`role`/`aria-labelledby` 的 effect。冒烟的窄屏契约随之改为检查按下状态、`aria-controls` 只指向插件元素、DSH Chat 根上没有 `tabpanel`。
- **工作台模式标签的焦点**：改由插件自有的 `data-oh-story-mode-tabs` 定位，不再匹配 `aria-label="创作工作台"` 文本。
- **样式表随注册下发（M2）**：
  - alpha.4 与 rc.1 的 `ui-renderer/src/client/styles/document-styles.ts` 在模块物化时读取注册的 `meta().stylesheets`，同步插入 `<style data-plugin data-path>`（README 第 63 行）；包默认不开启样式隔离，CSS 不会被加 `@scope`。rc.5 的 `client-modules/src/client/system.ts` `register()` 只读 `id`、`chunk`、`factory`，忽略 `meta`。
  - 构建把压缩后的 `workbench.css` 写进入口注册的 `meta: () => ({ stylesheets: { "workbench.css": { text } } })`。`evaluateClientRegistration` 按 DSH 的方式产出样式文本，构建确认它与 `lib/workbench.css` 一致。脚本预算 580 KB 与样式预算 200 KB 分开计算。
  - 客户端看到 `style[data-plugin="@oh-story/dsh"][data-path="workbench.css"]` 时移除 index-inject 的 `<link>` 且不再补链。按本笔记最初的实现，index-inject 仍在三条线上都输出 `<link>`，alpha.4 与 rc.1 的页面在客户端移除它之前已经下载了一遍样式表；服务端随后改为只在 rc.5 输出，见 [按宿主能力决定是否注入工作台样式表](2026-12-13-index-inject-gated-by-host-capability.md)。
  - 退出条件：放弃 0.2.2 线时删除 `lib/workbench.css`、该路由、index-inject 与补链代码。
- **H4 中期（end-reserve）经核实不可行，不改代码**：
  - alpha.4 与 rc.1 的 `ui-conversation/README.md#end-reserve` 写明，`--dsh-chat-end-reserve` 只把**居中的 transcript 列连同 Composer 按原宽度**推向起始边。可给的上限 `--dsh-chat-end-reserve-max` 是「列保持自身宽度与侧边距时起始侧空白能给出的最大值」，超过则完全不给（"a larger request gets no inset"）；嵌入式对话恒为 0。transcript 宽度是 `clamp(680px, 64%, 880px)`。
  - 所以这套 API 最多在右侧留出「视口 − 列宽 − 边距」，对话列仍至少 680 px。工作台却需要把对话压成 320–440 px 的侧栏、左侧给出主创作区，无法用 reserve 表达。
  - rc.5 没有这套 API（README 无 end-reserve）。因此三条线都保留现有 grid 布局与「停在底部时跟随」的 scrollTop 接管，冒烟的布局断言仍是这条路径的闸门。
- **滚动容器标记核对**：alpha.4 与 rc.1 的 README#scrollport-marks 要求 View 不给滚动容器设样式，而在自己的元素上标 `data-conversation-overscroll="none"` 或 `data-conversation-scroll-anchor="none"`。核对结果：
  - `plugin.css` 没有在滚动容器上设 `overflow-anchor` 或 `overscroll-behavior`，唯一的 `overscroll-behavior: contain` 在插件自己的 `.oh-story-canvas-viewport` 上。
  - Composer 座位里没有插件的 fixed/sticky 元素。
  - grid 路径本身仍给座位设 `position: sticky`，给滚动容器设 `scroll-padding-bottom` 与 `scrollbar-gutter`。这是 grid 布局的一部分，与上一条同理保留。

## Alternatives considered

- **继续用 `:has()`，只把字面量集中**：样式仍依赖 DSH 的父子结构与 `data-open` 的组合；改为打标记后，CSS 只依赖桥接写入的属性，结构变化只影响 `findSessionSlot`、`composerSeatOf`、`topChatFlowOf` 三个函数。
- **保留 tablist，给 Chat 包一层插件元素当 tabpanel**：DSH 的 Chat 与 Composer 是 `conversation.session` 锚点下的兄弟节点，插件无法在不重排 DSH 结构的前提下包住它们。
- **样式放进按需 chunk 并用 `deps` 预载**：alpha.4+ 支持 `deps`，但 chunk 只在被 require 后才算 active。rc.5 又不能同步 require 相对 chunk，需要多一层运行时探测，收益只是入口脚本少约 150 KB。选择直接放在入口注册上。代价是 rc.5 用户会重复下载这份 CSS：一次在脚本里，一次经 `<link>`。
- **服务端按宿主线决定是否 index-inject**：Host 侧没有现成的「渲染器是否支持 meta 样式」判断，按版本号判断属于推测式分支。改由客户端在样式已安装时移除 link。（该取舍已反转：真实模型 E2E 发现链接照样被下载，见 [按宿主能力决定是否注入工作台样式表](2026-12-13-index-inject-gated-by-host-capability.md)。）

## Consequences

- DSH 改动任一登记过的 DOM 钩子时，只需在账本里按三条线重新核对；漏改的字面量会被 `pnpm verify` 拦住。
- 打开状态下 `[data-oh-story-open]` 的选择器特异性比原 `:has()` 低两级属性。打包冒烟的布局断言覆盖了 wide/medium/compact 与长回答尾部、流式 Todo 不被 Composer 遮住等场景。
- 读屏用户在窄屏听到的是「制作 / 对话，已按下」，不再是一组指向 DSH 元素的标签页；左右方向键不再切换。
- 在 alpha.4 与 rc.1 上，首屏样式与插件脚本同时就位，不再多一次请求，也不会先闪一下无样式的工作台。
- 样式隔离开关：alpha.4 与 rc.1 上，若操作者在本插件的 Loader 配置项设置 `__unstable_enable_client_isolation: style`（或 `scriptandstyle`），`ui-renderer/src/client/styles/style-scope.ts` 会把 `meta().stylesheets` 包进 `@scope (<本插件内容>) to ([data-plugin]:not(...))`。工作台 CSS 要布置的是 DSH 自有元素（打了 `data-oh-story-scroller`、`-composer`、`-session-slot` 的滚动区、Composer 座位与会话槽），这些元素落在 scope 之外，而客户端又已移除不受 scope 约束的 `<link>`，所以布局会失效。该开关是 DSH 文档中的测试开关（`client-modules/README.md` 第 103 行，「not security boundaries」），默认关闭，本仓库的 `cordis.patch.yml` 也不设置；对本插件开启样式隔离不受支持。

## Verification

- `scripts/dsh-dom-literals.test.ts`：账本外的 DSH 字面量判为违规；CSS 中登记过的变量、`data-oh-*` 与账本文件本身放行；TS 中即便是登记过的变量也必须导入常量。
- `scripts/dsh-packaging.test.ts`：`meta().stylesheets` 按 DSH 渲染器的方式产出文本；缺少文本产出函数时报错。
- `tests/client-dom.test.tsx`（jsdom）：用 variant 找主对话（alpha.4+）、用 sidebar-chat 祖先退回（rc.5）；渲染器已安装样式时移除 link、未安装时补链；模式标签带 `data-oh-story-mode-tabs`。
- 打包冒烟 `pnpm test:dsh`、`pnpm test:dsh:alpha`、`pnpm test:dsh:next`：全部选择器改为账本常量或插件自有属性，窄屏契约改为按下状态，布局断言不变。
