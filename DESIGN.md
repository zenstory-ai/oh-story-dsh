# Design

## Source of truth

Status: Active
Date: 2026-12-31
Surface: DSH 插件的四合一创作工作台（小说、短剧、游戏、视频）与共用工作台设置。

Oh Story 以原生 DeepSeek Harness（DSH）内置工作台的形式出现，沿用 DSH 宿主视觉语言（`--dsw-*` 设计系统）、原生会话流与主题切换；不另做独立品牌外壳、强制线性向导或第二套对话界面。设计边界遵循 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) 与[无限画布决策](.agents/notes/implemented/feature/2026-10-08-infinite-drama-canvas.md)。

## Brand

作品画面与正文是视觉重心，操作栏保持熟悉、克制。折叠态不在对话上放任何悬浮元素：开始后的会话由标题栏里的 `创作工作台` 按钮打开和收起（28px 高，按下底色与 DSH 会话面板开关一致，标题栏窄时只留图标和提示）；空白会话没有标题栏，才在对话区右上角保留一枚轻量启动芯片。作品没读到时，两处都写 `作品没读到，点此重试`，窄标题栏里也保留文字；展开态完全跟随宿主浅色 / 深色主题、圆角尺度、字体与幽灵按钮风格。

## Product goals

让创作者在同一 DSH 会话空间里完成小说写作、短剧制片、视频解说审看与互动游戏试玩：工作区里的本地文稿和媒体就是作品本身，右侧可按需展开原生 Chat 随时讨论改法与确认投产。

不新增后台数据库、第二套 Agent Runtime、独立凭据库或重型非线性剪辑器。

## Native DSH Design System Alignment

> 以下为 Oh Story DSH 插件的视觉与交互单一事实源，后续所有工作台迭代必须遵守。

### 1. Radius scale（与 DSH `0.3.0-rc.4` 宿主对齐）

圆角只用 DSH 的 token，不写像素值，也不写 `var(--…, 8px)` 这样的备用值。DSH 会把 token 再乘上超椭圆系数，同一个数字写成像素看起来会小一圈。

- **行内代码、小标签、时间轴块**：`--dsw-radius-xs`。
- **小控件、按钮、下拉框、缩略图与 `28×28` 图标按钮**：`--dsw-radius-sm`。
- **卡片、面板、媒体容器、文件树与菜单行**：`--dsw-radius-md`。
- **菜单、下拉浮层与 Chat 里的工具输出**：`--dsw-radius-lg`；**模态 `<dialog>`**：`--dsw-radius-panel`，无边框，底色 `--dsw-alias-bg-layer-2`，投影 `--dsw-elevation-prominent`，遮罩 `--dsw-alias-bg-mask-1`。
- **分段切换容器（segmented tray）**：外框 `--dsw-radius-md` 无描边浅底，内部选中胶囊 `--dsw-radius-sm` 加 `--dsw-elevation-soft`。选中只换底色和文字色，字重不变，与 DSH 相同；强制颜色模式下改用描边标出。
- **全圆角 `999px`**：仅用于紧凑状态徽章（高度 `22px`，如阶段状态 pill、就绪/进行中标签）。写 `999px` 或 `50%` 的规则必须同时写 `corner-shape: round`：DSH 给所有元素设了超椭圆圆角，不写就不是正圆。

### 2. Borderless-first chrome（去重边框化）

- 顶栏与次级工具栏操作（`目录`、`对话`、`生成任务`、`制作详情`、`打开文件`、图标按钮）统一采用**无边框幽灵按钮**：默认 `border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary); height: 28px;`，悬停呈现 `var(--dsw-alias-interactive-bg-hover)` 与主文字色，展开/激活态（`aria-expanded="true"` / `aria-pressed="true"`）呈现 `var(--dsw-alias-button-ghost-active-fill)`，绝不在顶栏堆叠方框套方框。
- 左右面板开关统一对称设计：左侧文件目录开关使用 `[SidebarIcon] 目录`，右侧原生对话开关统一使用 `[PanelRightIcon] 对话`（保留无障碍 `aria-label` 与中文悬停提示），替代中英混排的 `Chat` 与过长的 `文稿目录`。
- 图标按钮（`.oh-workbench-icon-btn`、`.oh-workbench-settings-toggle`）统一为 `28px × 28px`、`border: 0`、`background: transparent`、`border-radius: var(--dsw-radius-sm)`。
- 分段切换（`.oh-drama-workspace-views`、`.oh-video-tabs`、`.oh-game-tabs`、`.oh-story-editor-tabs`）使用无边框软底托盘（`background: var(--os-surface-subtle)`）+ 抬升激活态胶囊。所有选中胶囊共用 `--os-segment-active`，不要给单个工作台另设选中色。
- 卡片内部次要操作优先使用柔和底色（`--dsw-alias-bg-layer-1` / `var(--dsw-radius-sm)`）而非厚重边框矩形。

### 3. Unified linear SVG iconography

- 所有界面控件图标统一从 [`packages/dsh-plugin/src/client/workbench-icons.tsx`](packages/dsh-plugin/src/client/workbench-icons.tsx) 导出（或采用同规格内联 SVG）：默认 `16px`（下拉箭头 `14px`）、`viewBox="0 0 16 16"`、`class="oh-icon"`、`stroke="currentColor"`、`strokeWidth={1.3}`（关闭、小箭头与对勾为 `1`；`.oh-icon` 让线宽不随图标尺寸缩放）、`strokeLinecap="round"`、`strokeLinejoin="round"`、`fill="none"`、`aria-hidden="true"`。
- 禁止使用原始 Unicode 字符充当界面 chrome 图标（禁用 `↻`、`×`、`⚙`、`⛶`、`◧`、`☰`、`✓`、`›`、`+`、`−` 与各种箭头字符等），`<details>` 折叠行统一用共享的小箭头，不出现浏览器默认黑三角；每个纯图标按钮必须有清晰的中文 `aria-label`，悬停说明用共享的 `WorkbenchTooltip`（悬停 500ms 或键盘聚焦立即出现，可带快捷键），不写原生 `title`。`title` 只留给三种情况：被截断的名称、路径与错误原文，素材或来源条目的编号，以及按钮不能用的原因（禁用的按钮收不到悬停事件）。

### 4. Theme-adaptive surfaces, selects & WCAG AA contrast

- **字号层级**：主工具栏、分段页卡与主操作按钮统一 `13px`（对齐 DSH 宿主 `13–14px` chrome），次级元数据与状态信息 `12px`。工作台里的文字不小于 `12px`，不用半像素字号；只有三处沿用 DSH 自己的 `11px`：快捷键提示、错误条的「详情」、Chat 工具卡片（检查按钮与输出）。
- **字重**：标题、选中项与按钮用 `500`，不用 `600` 以上；文稿正文里的标题与加粗不受此限。
- **文稿字号**：阅读与编辑都是衬线 `16px`，并跟随 DSH「字号大小」（`calc(16px + var(--dsh-content-font-delta))`）。代码用 `--ds-font-family-code`。
- **颜色**：只用 DSH 的 token 与它们的混色。主题给不出的颜色写成有名字的变量，目前只有：品牌青 `--zs-brand-cyan`，游戏、视频与画面的深色底 `--game-stage`、`--video-stage`、`--os-media-frame`，画面上的标签底 `--os-media-label`，以及三个激活时间轴块的底色。画面与深色底上的字用 `--dsw-alias-label-on-color`，阴影与遮罩用 `--dsw-shadow-*`、`--dsw-elevation-*`、`--dsw-alias-bg-mask-1`。`tests/workbench-css-contract.test.ts` 会检查字号、圆角和颜色这几条。
- **浅色模式自适应表面底色（防止白底套白底）**：在官方 DSH 浅色主题下，`--dsw-alias-bg-base` 与 `--dsw-alias-bg-layer-1/2/3` 实测均为 `#ffffff`。因此分段托盘（`.oh-drama-workspace-views`、`.oh-video-tabs`、`.oh-game-tabs`、`.oh-story-editor-tabs`）、静默次级按钮底色、轨道槽底色与骨架屏不可依赖 `bg-layer-1` 与 `bg-base` 的色差，必须使用基于前景文字色的透明混色令牌：
  - `--os-surface-subtle` / `--video-surface-subtle`: `color-mix(in srgb, var(--dsw-alias-label-primary) 5.5%, transparent)`
  - `--os-surface-hover`: `color-mix(in srgb, var(--dsw-alias-label-primary) 9%, transparent)`
  确保在浅色与深色两种主题下都能自动呈现柔和、清晰的层次感。
- **语义状态文字对比度（全主题 WCAG AA `>= 4.5:1`）**：
  - 浅色模式下的成功/警告/错误状态文字（如 `● 已生成`、`● 待写提示词`、阶段胶囊、保留原声标签）不可直接使用亮绿/亮黄原色导致白底发灰，统一经 `color-mix` 与 `--dsw-alias-label-primary` 调和（成功 60%、警告 55%、错误与蓝色 72%），保证浅/深主题均达到 `>= 4.5:1`。蓝色文字放在蓝色浅底上时用 `--os-accent-text`。
  - 深色模式下亮蓝强调色（如 `#7AAAFF`）不可直接承载纯白文字；激活时间轴块等白字实心块必须使用深调安全色变量（`--os-timeline-active`、`--video-timeline-active`、`--video-success-fill`），保证对比度 `>= 4.5:1`。
- **主按钮与 DSH 相同**：底色 `--dsw-alias-button-primary-fill`（经 `--os-accent-solid`、`--video-accent-fill`），文字 `--dsw-alias-label-primary-foreground`，字重 `400`，禁用时不透明度 `.4`。蓝色只留给未保存圆点、AI 正在写作的标记、激活时间轴块、链接、下划线页卡与焦点环。
- **选中的文件行与 DSH 文件树相同**：主文字色加 `--dsw-alias-interactive-bg-active` 底色，不用蓝色文字。
- **共享反馈控件**：失败与状态用 `WorkbenchNotice`（一句话、一个操作、折叠的「详情」）；破坏性操作用 `ConfirmButton` 就地二次确认，确认状态不会自动取消，焦点先落在「取消」。
- **`WorkbenchSelect` 原生风格弹层选择器**：顶栏剧集/视频项目/游戏项目切换统一采用 [`packages/dsh-plugin/src/client/workbench-select.tsx`](packages/dsh-plugin/src/client/workbench-select.tsx) 替代浏览器原生 `<select>`：`30px` 高度 / `--dsw-radius-sm` 圆角 `role="combobox"` 触发器（含 `ChevronDownIcon`）、`--dsw-radius-lg` 圆角半透明浮动 `role="listbox"` 菜单（`--dsw-elevation-prominent`，无边框，`34px` 行高，与 DSH 设置页下拉一致）、选中项只加 `CheckIcon` 对勾，不变色也不加粗、支持分组与尾部动作项（如 `+ 新建视频项目`）、完整键盘导航（`ArrowUp/Down/Home/End/Escape`）与点外关闭；外层统一用 `<div>` 包裹（避免 `<label>` 转发点击导致弹层二次触发）。
- **骨架加载与桌面端窗口避让**：加载态（`.oh-loading-state`）用 DSH 的 `--dsw-alias-interactive-bg-hover` 提供柔和骨架闪烁反馈，并遵循 `prefers-reduced-motion: reduce`；macOS 桌面端（`html[data-platform="darwin"]`）感知 `--dsh-frame-leading-clearance` / `--dsh-frame-top-clearance`，防止折叠态顶栏元素与红绿灯控制按钮碰撞。

### 5. Unified 4-workbench `46px` horizontal toolbar contract

四个工作台共享同一套 `46px` 吸顶横向顶栏骨架，从左到右按固定语义排布：

```text
[Mode Switcher ▾ + Settings]  [Context / Object]  [Primary Tabs]  ...  [目录 / 制作详情]  [对话]  [Refresh]  [Collapse]
```

| 工作台 | Context / Object | Primary Tabs | Auxiliary | 对话栏默认态 |
| --- | --- | --- | --- | --- |
| **小说 (`story`)** | 字数（静默元信息） | （编辑器次级栏 `预览 \| 源码`） | `目录`（`SidebarIcon`，无小说文件时自动隐藏） | 默认展开（`PanelRightIcon` + `对话`，可一键收起） |
| **短剧 (`drama`)** | 剧集下拉选择器 | `制作 \| 文稿`（无剧集时隐藏） | `目录`（`SidebarIcon`，无文件时自动隐藏） | 默认收起（`PanelRightIcon` + `对话`，按需展开） |
| **视频 (`video`)** | 视频项目下拉 + 阶段胶囊 | `预览 \| 文稿` | `制作详情` | 默认收起（`PanelRightIcon` + `对话`，按需展开） |
| **游戏 (`game`)** | 游戏项目下拉（空态隐藏） | `试玩 \| 文稿` | — | 默认展开（`PanelRightIcon` + `对话`，可一键收起） |

- **极简空状态与零开发者黑话**：四个工作台空态统一采用极简四元素构图（48px 无边框软底线性图标 + 一句标题 + 一行短副标题 + 唯一主操作按钮），不堆砌多行说明或多排模板按钮；空目录栏、空编辑器顶栏与单选项下拉框自动隐藏，绝不向创作者暴露 `/story` 等斜杠命令（欢迎引导同样如此）；环境路径、Python/CLI 版本与原始 JSON 诊断统一默认折叠在「环境与开发诊断 / 高级制作记录」内，不干扰日常创作主流程。
- **界面用词**：面向创作者的可见文字里，地点叫「对话」，动作叫「讨论」，不出现 `Chat`、内部 ID、版本指纹或文件路径；技术原因放进折叠的「详情」或悬停提示。每项信息只在一处出现。无障碍名称与屏幕上的文字一致：面板开关叫 `目录` 和 `对话`，展开状态由 `aria-expanded` 表达；目录行、文稿和编辑器用文稿标题命名，状态用隐藏文字 `未保存`、`AI 正在写`、`已删除` 补在后面，不用文件路径。`带到 Chat 的讨论内容` 保留。
- **打开中、失败、空三种状态分开**：打开中先摆好上次的布局，骨架条用 DSH 的 `--dsw-alias-bg-skeleton` 与脉动节奏，延迟 300ms 出现；失败一律用 `WorkbenchNotice`，一句话加一个操作，技术原因放「详情」，有旧内容时保留旧内容，提示放在内容上方；真正读到空项目后才显示「开始一部新作品」这类空状态。
- **开头语**：欢迎卡片和空工作台的开头语统一写在 `creative-starters.ts`，是没写完的平常话，不以斜杠开头。
- **媒体服务**：只用服务商名称和平常的话（未配置 API 密钥、API 密钥已配置、还缺模型）。变量名只放在字段名的悬停提示、折叠的说明和诊断里。输入框高 32px、字号 14px，「保存」用主按钮填充。每个标题里的数量与清单取自同一份状态。
- **提示不挡内容**：提示不得浮在目录或文稿上。讨论内容无法自动填入时，提示卡放在对话列里、紧贴输入框上方，对话收起时一并隐藏，任何宽度都不盖住工作台。
- **工作台显隐设置**：模式切换器旁的设置图标打开原生模态 `<dialog>`，通过复选框控制四个工作台页卡的显示与隐藏（至少保留一项，支持「显示全部」，按浏览器内工作区路径持久化）；隐藏页卡不删文件、不停用 Skills、不丢草稿。

### 6. 列宽与窄屏（四个工作台相同）

- 目录不小于 180px，文稿或制作区不小于 320px，对话不小于 360px。三栏放不下时目录变成抽屉；对话区总宽小于 720px 时一次只显示一栏，用右上角的 `制作 / 对话`（小说为 `文稿 / 对话`）切换。
- 分隔线 `调整目录宽度`、`调整对话宽度` 支持拖动、方向键（每次 16px）、Home、End，双击还原；宽度保存在当前浏览器，四个工作台共用。
- DSH 侧边栏打开使工作台变窄时切到对话，空间恢复后切回。窗口本身变窄、创作者正在工作台里输入，或对话本来就收起时，不切换。
- 工具栏变窄时按顺序收缩：项目下拉缩短，隐藏视频阶段胶囊，`目录`、`对话`、`制作详情` 只留图标和提示。`制作 / 文稿`、`制作 / 对话` 始终保留文字，不把操作收进隐藏菜单。
- 窄屏最多两行工具栏，短剧另有一行分区页卡。

## Design principles

- **文件即真相**：工作区里的本地 Markdown、JSON 与媒体文件就是作品本身，界面只是实时投影；所有编辑走共享缓冲区与 CAS 版本号原子保存。
- **按需展开原生 Chat**：DSH 原生 Chat 与 Composer 始终保持挂载，收起只改布局（滚动容器上的 `data-oh-panes="both|studio|chat"`）；带上下文去 Chat 时绝不覆盖已有草稿与附件。文稿头部的 `讨论` 在四个工作台里做同一件事：展开对话、聚焦输入框、保留草稿，并把当前文件作为 DSH 的文件引用放进去，同一文件只放一次。输入框不接受引用时，退回填写提示语；已有草稿时把提示语留在对话列里供复制。
- **审慎投产与版本保留**：付费媒体生成先在对话里确认参数，不因误点直接扣费；视频与游戏新版本构建完成后由创作者主动点击「载入新版本」，避免打断当前试玩或审片进度。

## Novel workspace (`story`)

Status: Active。围绕小说项目目录与正文 / 大纲 / 设定 / 追踪文稿提供专注写作与 AI 协同体验（Plan A 统一顶栏架构）。

- **统一 `46px` 顶栏（`.oh-story-workspace-toolbar`）**：横跨文件树与编辑器上方（`grid-column: 1 / 3; grid-row: 1;`），内置 `[小说 ▾ + 设置]`、字数静默提示、以及右侧 `[目录] [对话] [刷新] [收起]`。取消旧版侧栏顶部的重复品牌头、折叠态二次导航与独立窄屏栏。
- **极简空状态引导**：当工作区尚无小说文件时，自动折叠空侧栏（`data-oh-story-tree="closed"`）并隐藏顶栏 `目录` 开关与空编辑器顶栏，居中呈现 `.oh-story-create-empty`（`BookSparkIcon` + 一句标题 + 一行简介 + 唯一主按钮 `和 AI 聊聊新故事`），不出现 `/story` 命令提示或多余按钮。
- **可收起原生对话与目录**：有小说文件时默认三栏（目录 + 正文 + 原生对话）保持开箱协同；点击 `对话` 可一键收起右侧对话列，让正文与大纲获得完整横向阅读与写作宽度；点击 `目录` 在放得下三栏时开关目录栏，放不下时开关抽屉。
- **纯净文件树与编辑栏**：`.oh-story-tree` 只有 `目录` 标题栏、搜索与 `<nav aria-label="小说项目文件">`，错误与元数据提示放在文稿上方；文件名显示为 `第012章 标题`（完整路径只留在 `title`）；`.oh-story-editor > header` 始终一行，仅保留路径面包屑、`已保存 / 保存`、`预览 | 源码` 分段页卡与固定在右缘的 `讨论`；上一章/下一章只在底部章节栏。
- **阅读位置**：`预览 / 源码` 与文件之间来回切换时回到原处；预览没有滚动过时，源码恢复精确的光标与滚动位置。文首的 YAML front matter 只在源码里显示。
- **目录搜索与键盘**：目录顶部的放大镜打开搜索框，按标题、路径或章节号筛选已载入的文件，保留所在分组，最多显示 200 个结果；Esc 清空并把焦点还给放大镜。上、下、Home、End 在可见行之间移动，到头即停。文件和真实文件夹的右键菜单来自 DSH，没有该服务时不显示。
- **保存**：`保存` 在保存期间保持原位和焦点，完成后焦点进入编辑器。
- **快捷键**：`保存文稿` 是 DSH 快捷键列表里的固定命令；展开或收起创作工作台、显示或隐藏目录、切换阅读与编辑、上一章、下一章默认不分配按键，由用户自己设置。
- **实时跟随与草稿保护**：Agent 流式写文件时编辑器实时预览增量，最新文字保持可见，写完恢复原来的预览或源码。写作条始终说明 Agent 正在写什么；创作者打开别的文稿、换工作台或往上翻时停止跟随，写作条右侧出现「回到正在写的文稿」。若创作者正聚焦本地未保存草稿，自动跟随仅在文件树打标而不抢走焦点。
- **两版选择**：文稿在未保存期间又被改过时，头部下方询问 `「标题」刚被改过，可能是 AI 写的。用哪一版？`，提供 `用新版本`、`留我的版本` 和只读的 `对比两版`。选择后显示 `已换成新版本` 或 `按保存后会替换新版本`，并可 `撤销`，直到该文件下一次编辑。提示里不出现路径或「磁盘」。四个工作台相同。

## Drama workspace (`drama`)

Status: Active。围绕 `剧集/<EP>/` 与 `交付/` 提供按集隔离的短剧制片工作台。

- **顶栏与二级制片栏**：顶栏提供 `[短剧 ▾ + 设置]`、剧集选择、`制作 | 文稿` 切换与 `[目录] [对话] [刷新] [收起]`；`制作` 视图内嵌 `36px` 二级栏，提供 **`概况 / 设定 / 分镜 / 成片 / 画布`** 五个核心视图，右侧常驻 `生成任务` 计数徽章与内联 `制作详情` 弹层（底层环境诊断默认折叠）。
- **概况（Overview）**：展示最新成片/首图舞台（徽章固定左上角，不遮挡原生 `<video>` 进度条）、剧集主信息、五阶段进度跳转列表（完成 / 进行中 / 未开始三态，只有该阶段清点的内容全部存在才打勾，数量始终可见）、分镜缩略网格、场次脉络与视觉设定卡片，并通过容器查询（`@container`）在 Chat 展开时自适应重排。
- **设定（Assets）与分镜（Shots）**：设定、分镜与画布里的静帧一律 `object-fit: contain` 居中，衬中性软底，横竖屏都完整不裁切（视频保留深色画框，媒体库与小缩略图仍裁切铺满）；清理原始 Markdown 语法噪声；空镜头写「还没有画面」，状态徽章只标已有的素材；分镜卡与 `VersionStrip` 选中态实时同步；已有素材的次要动作采用柔和 `重新生成` 样式。
- **成片（Sequence）**：居中 16:9 成片播放器 + 多轨时间轴（镜头 / 字幕 / 音频，`26px` 轨道高度、`20px` 标尺与下方起始的 `2px` 播放头），点击时间轴块可联动定位 `<video>` 与下方镜头序列，排序按钮使用共享 SVG 箭头图标。
- **无限画布（Canvas）**：浅色点阵画布展示故事、视觉设定与分镜节点连线，节点坐标与缩放视野按集保存在会话状态中；支持键盘选中、回车跳原文与按需滤镜；`+`、`-`、`0` 和取消选中的 `Esc` 在卡片、工具栏和选中栏上都有效。工具栏放不下时换行。
- **剧集切换**：切换剧集保持当前视图；在 `文稿` 里打开新一集的同名文稿，项目级文稿保持打开，未保存草稿留在各自文件。窄屏用 `制作 / 对话` 切换，与其他工作台一致。
- **文稿模式**：点击顶栏 `文稿` 进入纯 Markdown / JSONL 阅读与源码编辑，编辑器内不再重复显示多余的 `生产` 页卡。`制作 | 文稿` 与 `预览 | 源码` 控制同一个 `tabpanel`，它的名称取当前选中的标签。
- **付费按钮先查服务**：点生成时先读取对应类型的服务状态。没有可用服务就不发消息，在按钮旁用中性样式显示「还没连接图片生成服务」和「去连接」「仍然继续」；`去连接` 打开 `制作详情` 里的媒体服务清单。读不到状态时照常发送。按钮不在当前视图时，同一条提示显示在制片栏下方，写明哪一项还没发出，并多一个「取消」。批量生成按钮都用中性样式，不用强调色。
- **提交时锁住按钮**：所有会发出生成或合成消息的按钮，从点下到消息发出后一秒都不可用，生成按钮显示 `正在提交…`。锁按目标共用一份：同一镜头在画布、分镜和批量里一起锁住，批量跳过正在提交的镜头并说明数量。
- **发到对话的消息**：用创作者的口吻，不超过 200 字（镜头清单和创作者自选的参考图清单除外），不出现 Provider、adapter、source_entry、confirm、run。创作者同意可能重复扣费后，前面另加一段以前的任务清单和取回办法，这一段可以写命令。
- **可能重复扣费先问**：以前的生成看不到结局时，在制片栏下方用共享提示条询问，按钮为 `仍要重新生成`（危险色）和 `取消`，焦点先落在 `取消`，`Esc` 关闭。它和「还没连接服务」是两个问题，答应一个不算答应另一个。正在生成的内容不问，直接说明原因并拦下。
- **任务状态只用一套说法**：正在准备参数、排队中、等你确认、生成中、已完成、失败、已取消。「结果待核对」单独保留，表示可能已经扣费。
- **没有画面**时统一写「还没有画面」，同一张卡片只写一次。画布卡片文字不小于 13px，默认缩放 85%，屏幕上不小于 11px。

## Video workspace (`video`)

Status: Active。正式 `VideoStudio` 围绕 `video-recaps/<project>/` 提供 **`预览 / 文稿`** 两视图与原生 Chat 联动。

- **统一 `46px` 顶栏**：左侧 `[视频 ▾ + 设置]` + 项目下拉（无项目时隐藏）与紧贴其旁的阶段胶囊（如 `成片已就绪`），右侧 `预览 | 文稿` 分段页卡、`制作详情`、`对话`、刷新与收起按钮（全部对齐 `28–30px` 无边框幽灵控件与共享 SVG 图标）。
- **预览舞台与互动时间轴**：支持 `成片 / 剪后画面 / 原片` 切换；舞台栏提供 `解说稿`、`讨论当前画面`、`导出视频`（看原片时不提供）与 SVG 全屏切换；底部内置互动时间轴（`VideoTimelineRail`，`26px` 轨道、独立无裁切播放头轨道层、自动隐藏零计数图例、深色模式 WCAG AA 高对比度激活块），与右侧分段解说稿卡片联动跳转。
- **原片时间轴换算与原地同步**：剪辑模式下依据已校验映射（如 `clip_plan_validated.json`）换算原片时间点，缺失或跨多段时如实禁用跳转；`narration.json` 更新时原地同步解说侧栏而不重挂载 `<video>`，仅当视频文件本身更新时提示手动「载入新版本」。
- **文稿区与响应式**：文稿区支持逐段改写解说词与结构化阅读计划网格；窄屏工具栏最多两行，用 `制作 / 对话` 切换，保持零横向溢出。

## Game workspace (`game`)

Status: Active。正式 `GameStudio` 围绕 `game-adaptations/<project>/` 提供 **`试玩 / 文稿`** 两视图与原生 Chat 联动。

- **统一 `46px` 顶栏**：有项目时展示 `[游戏 ▾ + 设置]`、项目下拉、`试玩 | 文稿` 与 `[对话] [刷新] [收起]`；无项目空状态自动隐藏无意义下拉框，直接引导用自然语言聊玩法想法。
- **沙箱试玩（`GamePreview`）**：双回环隔离沙箱 iframe 试玩，支持桌面 / 手机（9:19.5）视口切换、`重玩`、运行期错误捕获与 `让 AI 修复`、全屏切换（在全屏里点 `讨论试玩` 会先退出全屏并把光标放进输入框）；后台构建新版本期间不打断当前试玩，完成后提示手动「载入新版本」。
- **文稿区（`GameDocuments`）**：按创作含义组织项目文稿的预览与源码编辑，可读笔记放在「更多项目文件」，代码与构建产物收进「游戏工程文件」；工作台不超过 `580px` 时改为单列，用下拉选择文稿；共享缓冲区与 CAS 原子保存。

## Accessibility

- 工具栏统一使用标准 `<button>`、`<select>`、`role="tablist"` 与 `role="menu"`（`menuitemradio`），键盘焦点清晰可见。
- 模式切换下拉支持 `ArrowDown` / `ArrowUp` / `Home` / `End` / `Escape`；分段页卡支持方向键与 `Home` / `End`；「工作台设置」使用原生 `<dialog>` 并防止框内拖选文本滑到遮罩时误关。
- 窄屏 `文稿 / 对话` 与 `制作 / 对话` 使用 `role="group"` + `aria-pressed`，保持 DSH 原生 Chat 根节点语义不被插件改写。
- 所有纯图标按钮（刷新、收起、设置、关闭、排序）具备完整中文 `aria-label`，SVG 图标标 `aria-hidden="true"`。

## Implementation constraints & architectural boundaries

- **宿主插槽边界（`shell.overlay` vs `rightbar.session`）**：Oh Story 以 `shell.overlay` 挂载会话级多栏主工作台（文件树 / 创作舞台 / 编辑器与原生 Chat 并排），以获得完整视口宽度与零重挂载 Chat 布局控制；DSH 官方 `rightbar.session` 插槽定位于窄幅辅助侧边栏（如子 Agent 轨迹、辅助检查器），不适合承载多轨时间轴、无限画布与 16:9 视频/游戏主舞台。未来若新增轻量会话级附属工具再评估接入 `rightbar.session`。
- **断线重连静默同步（`connection/reset`）**：客户端 `apply()` 扩展 `@deepseek-ai/cordis` 的 `connection/reset` 事件并在当前插件实例内广播，触发已挂载工作台静默刷新工作区文件与媒体状态（不闪烁加载态、不覆盖未保存本地草稿）。
- **样式预算与未来 CSS Modules 拆分路径**：当前遵循 React 19 与 DSH 单注册表样式注入契约（总样式表按压缩后内容严格控制在 `200 KB` 发布预算内，使用 `oh-*` 前缀隔离）。后续随工作台进一步演进，计划按工作台域逐步拆分为独立 CSS Modules（`story.module.css`、`drama.module.css`、`video.module.css`、`game.module.css` + 共享 `tokens.css`）以消除全局选择器的跨工作台耦合。
- **零外部 UI 依赖与验证闭环**：复用 Session Store、`ConversationController` 与既有文件/媒体路由，不加第三方图标库或 UI 框架依赖，不改固定上游知识资产；通过定向 Vitest 单测、`pnpm verify`（含 `eslint --max-warnings=0`、`tsc`、CSS 契约与多宿主检查）及打包 Chrome 的原生 DSH 集成测试验证。

## Open questions

- [ ] 是否为网页游戏定义可选的轻量试玩消息协议（如上报当前章节或读档点），留待后续需求明确时单独评审，当前不作默认假设。
