# Agent Note: 客户端状态归属插件实例、窄 Chat 选择器与遮蔽 Skill 提示

Status: implemented

## Problem

架构评审的 M7、M8、H3（横幅部分）与客户端低优先级几行：

- **M8**：`workbenchModesStore`、`activeWelcomeGuideController`、`sessionHeroWelcomeState` 与 `workbenchMemoryBySession` 都是模块级单例。第二个插件实例、热重载或测试会共用它们。更实际的 bug 是：欢迎页的抑制状态在所有会话之间取「或」。只要任何一个会话的工作台要求隐藏引导（例如它已有创作文件），另一个空白会话里的引导也会一起消失。
- **M7**：桥接用 `useChat((snapshot) => snapshot)` 订阅整个 Chat 快照再自己算生产意图，Agent 每流出一个 token，整个工作台都要重渲染。
- **H3 横幅**：G3 已提供 `GET /api/oh-story/skill-shadows`，见 `.agents/notes/implemented/feature/2026-12-13-shadowed-skill-detection.md`，工作台还没有展示。
- **低优先级**：
  - 运行中的工具调用读自 `chat.legacy.runningCalls`，已结算的读自 `legacy.nodes`。
  - 警告与危险色写死为十六进制。
  - 四个工作室打在同一个 bundle 里。
  - 工作区每 4 秒全量轮询。

## Decision

- **插件实例作用域**：`client-runtime.ts` 的 `createClientRuntime()` 在每次 `apply` 中创建：
  - 欢迎表单控制器
  - 按工作区的模式标签 store
  - 按会话的 `HeroWelcomeRegistry`
  - 文件目标登记

  另有一个 `SessionMemoryCache` 保存每个会话的工作台记忆（最多 32 个）。`apply` 用 React Context 把它们包进每个注册的组件；组件在 Context 之外渲染会直接报错，不会静默退回全局状态。
- **欢迎页按会话**：`conversation.hero.frame` 的 props 在三条线上都只有 `{ hero }`。`HeroWelcomeFrame` 因此在自身渲染的位置读所在 Conversation 的 `data-conversation-session`（账本常量），并监听它的变化，只读取这个会话的抑制状态。工作台按会话写入或删除自己的条目，不再有跨会话的「或」。
- **窄选择器（M7）**：
  - `useChat(settledProductionIntents, sameSettledProductionIntents)`：结算后的意图不变，按 callId 序列比较。后来改读 Host 投影，见 [浏览器端改用 DSH 送达的状态](2026-12-31-client-reads-dsh-delivered-state.md)。
  - 运行中调用用 `runningToolCalls` 与 `sameRunningCalls`，按引用比较。
  - 文件改动在选择器内算好，按渲染所需字段（`sameFileMutations`）比较，只有改动的目标、阶段或已流出的参数变化时才重渲染。
  - 文件树 `FileTreeNodes` 改为 `memo`，配稳定回调（`useStableCallback`）与按目录记忆的树，与正在写的文件无关的 token 不再重绘所有文件行。
- **不再读 legacy 切片**：`toolCallRoots` 直接读 `chat.order` 中 tool-call 行的 root，`runningToolCalls` 与 `undispatchedCalls` 都由它派生。三条线的 `chat-snapshot-builder.ts`（`case 'tool-call'`）里，legacy 切片由全部 tool-call 节点构建，而 `order` 只含可见节点（`orderedVisibleChatNodes` / `isVisibleChatNode`）。两者并不完全相同：新读法会丢掉 legacy 保留的隐藏行，即中断后仍停在 `preparing` 的调用和状态里已丢失 root 的行。这些行在旧读法里是不会结束的「运行中」条目，丢掉它们正是想要的结果。三条线行为一致，不需要兼容分支。
- **遮蔽 Skill 提示（H3）**：
  - `skill-shadow-banner.tsx` 在会话不在运行时读取 G3 路由（会话 id 变化或一次运行结束后重读），只对插件自己的元素做防御性解析。
  - 打开的工作台左下角按 G3 建议的文案逐条显示：「`<name>` 将加载 `<path>` 处的副本……请重命名或删除 `<target>`」。`complete: false` 时注明结果可能不全。
  - 可关闭，关闭只对本次显示的条目生效。读取失败时不显示，工具调用前的审批仍会兜底。
- **颜色**：游戏与视频的 `--*-warning`、`--*-danger` 改为 `var(--dsw-alias-state-warn-primary, …)` 与 `var(--dsw-alias-state-error-primary, …)`；三条线的 `ui-theme/src/styles/design-platform.css` 都定义了这两个 token，原色值保留为回退。舞台底色、播放器与缩略图的深色衬底，以及其上的白色半透明控件，标为有文档说明的例外：它们在任何主题下都是固定的深色画布。

## Alternatives considered

- **M9：用 `sidebarRightTabs.register` 接管 DSH 文件链接，不做（保留现有捕获阶段点击接管）**。三条线的 API 相同：`tab-registry.ts` 支持 `patterns`、`canOpen`、`priority: 'extension'`，body 注册在 `sidebar.right.pane.tab`。核实后有三个障碍：
  1. 路由按地址统一分派。Chat 文件链接（`ui-chat/src/client/apply.ts` 的 `openFile`）、`@` 引用（`ui-reference`）、改动审阅（`ui-deliverables`）以及预览页内的文件导航（`PreviewFrame.tsx` 的 `replaceTab: true`）都调 `openResource`，而 `canOpen(address)` 只拿到地址，无法只接管 Chat 链接。
  2. 认领之后，`service.ts` `placeResource` 立即 `openContent`，`stores.ts` 会展开右栏并建立（会持久化的）tab 记录，插件的 body 没有机会在此之前拒绝。
  3. body 自行关闭时，只有当它是唯一停靠 tab 才会收起右栏（`stores.ts` `closeTab`）。用户右栏已有其他 tab 时，点一次文件链接会让右栏弹开且留着。

  后果是：右栏文件树与预览内导航会被工作台抢走，Chat 链接会让右栏闪开。这比现状更糟。上游需要的是「打开资源前的拦截钩子」，或者让 `canOpen` 拿到调用方。
- **四个工作室按需加载，本版不做，转为提案**（不是 DSH 能力缺失，是本版的风险取舍）。具体设计与风险见 [`proposed/architecture/2026-12-13-lazy-studio-chunks.md`](../../proposed/architecture/2026-12-13-lazy-studio-chunks.md)。核实结果：
  - 三条线都支持包内 chunk：`client-modules/src/client/system.ts` 的 `require.async("./client.<name>.js")`，文件名须匹配 `^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$`，chunk 用 `__ModuleLoader__.load({ id, chunk, factory })` 注册。
  - 三条线的协议不一样。alpha.4 与 rc.1 的注册多了 `deps`，同步 `require("./client.<name>.js")` 可以取已注册的同包 chunk（`requireChunk`）。rc.5 没有 `deps`，同步 require 相对路径会直接 miss。所以 rc.5 上共享模块只能每个 chunk 各带一份，或者 chunk 反过来 `require("@oh-story/dsh")` 取入口的导出。两种做法都要给 rc.5 单独写一条兼容路径。
  - 可省的量（本次用 esbuild metafile 实测，压缩后 JS 共 324 KB）：只属于工作室的模块约 135 KB，包括 `drama-production-view` 43 KB、`video-studio` 31 KB、`production-canvas` 13 KB、`video-documents` 10 KB、`game-documents` 7 KB 等，`index.tsx` 里的 `GameStudio` 还没算进去。
  - 代价：构建要从一个 cjs bundle 改为多次构建、各带注册头；`evaluateClientRegistration`、`clientViolations` 与包内文件清单都要支持多文件；三条线的打包冒烟都要加入「切换工作室时 chunk 到达」的断言。入口脚本在 400 KB 预算内，没有用户报告首屏慢，这项改动在 v0.1.33 发布前的收益抵不上三条线分别回归的风险。
- **4 秒轮询改用 `workspaceFiles.changes`，不做**：三条线 `api/workspace-files/README.md`「The change feed」都写明目录订阅只看直接子项（"directories watch only direct entries"），本地才用 Chokidar。创作目录有多层（`剧集/EP001/制作成果/…`、`game-adaptations/*/build/app`），需要逐目录各开一条流，并随目录增删维护订阅，还要新增 `remote` 注入。现有轮询只在会话运行且页面可见时进行。改换的收益不足以抵消这些订阅的复杂度。

## Consequences

- 插件重新 `apply`（例如它注入的服务重启）后，工作台标签设置、欢迎状态与会话记忆从空开始。同一实例内切换会话的草稿恢复不受影响。
- 每个空白会话的引导只受自己的工作台影响。
- 普通回复流式输出时，工作台不再整体重渲染；只有文件改动目标或参数变化时才重渲染。
- M7 只做到一部分：
  - `GameStudio` 与 `VideoStudio` 带大量内联回调 props，没有改成 `memo`。运行中调用的 root 身份变化、打开的 Turn 变化或已结算改动变化时，`CreativeWorkbench` 仍会整体重渲染。
  - `mutations` 选择器在每次 Chat 通知时都会跑一遍 `fileMutations`，开销与原来的 `useMemo` 相当。省下的是 React 重渲染，不是计算。
- 遮蔽 Skill 提示只在工作台打开时显示。收起工作台或在非创作工作区时看不到提示，只有工具调用前的审批兜底。

## Verification

- `tests/client-dom.test.tsx`（jsdom）：
  - 会话 A 抑制、B 不抑制时，只有 A 的引导消失；两者各自改变后互不影响。把 registry 改回跨会话取「或」时这条测试失败（本地做过变异验证）。
  - 两个 runtime 互不共享状态。
  - 在 runtime 之外渲染会报错。
  - 横幅的解析与文案，包括 `complete: false` 的提示与空报告不渲染。
- `tests/file-activity.test.ts`：运行中调用从 Chat 行读取（已结算 root 不算）；`sameRunningCalls`、`sameFileMutations` 的比较（只出现在一侧的键在两个方向上都算变化，只比左侧键时这条测试失败）；未派发调用的已结算判断改从 Chat 行读取。
- 打包冒烟三条线（`pnpm test:dsh`、`pnpm test:dsh:alpha`、`pnpm test:dsh:next`）。
