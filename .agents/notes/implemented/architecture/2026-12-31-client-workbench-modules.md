# Agent Note: 工作台客户端按职责拆成模块

Status: implemented

## Problem

`client/index.tsx` 有 2,775 行，插件注册、工作区轮询、文件缓冲、Agent 跟随、布局和四个工作台的工具条都在里面。`CreativeWorkbench` 一个组件持有几乎全部状态，两处互不相关的界面改动也会改到同一段代码。

## Decision

- `index.tsx` 只注册插件。`session-workbench.tsx` 选取 DSH 的 Session 数据，恢复工作台记忆，并把工作台放进 Session 槽位。
- `creative-workbench.tsx` 只负责组合：按顺序调用各个 hook，再把结果传给界面组件。每类行为一个模块，例如 `agent-follow.ts`、`document-save.ts`、`workbench-panes.ts`。完整清单见 [`docs/ARCHITECTURE.md`](../../../../docs/ARCHITECTURE.md) 的 Browser entry 一节。
- 状态放在使用它的 hook 里，模块之间传具体的参数。跨渲染保留的选择仍在 DSH Store（`workbench-memory.ts`）。没有新增 Context。
- `CreativeWorkbench` 里 hook 的调用顺序是行为的一部分。初始工作台、制作意图、回退选择和 Agent 跟随可能在同一次提交里写 `selected`，最后写入的生效。新 hook 要按这个顺序选位置。`useWritingScroll` 排在 `useReadingPosition` 之后，同一次提交里由它决定滚动位置。
- 创作者点开的文稿走 `choosePath`，它会暂停跟随 Agent；程序自己选的走 `revealPath`。新增的点击入口用 `choosePath`。
- DSH 分开挂载工作台和标题栏按钮，两者只通过 `client-runtime.ts` 里按 Session 存放的 `workbenchToggle` 共用状态，悬浮按钮读同一份。
- 顶栏提示（读取失败、Skill 覆盖、写作条）由 `CreativeWorkbench` 的 `notices` 统一渲染一次，游戏与视频工作室用属性接收。
- 服务状态只由 `mediaServiceState` 判断，清单和标题里的数量都取自它。
- 换界面时要留住的状态由父组件持有。例如追踪文件的解锁状态在 `useDocumentPaneState`，收起工作台后仍然保留。

## Alternatives considered

- **用一个 Context 提供全部工作台状态**：参数会少一些，但任何一处变化都会重渲染所有读取者，也看不出一个组件依赖什么。
- **每个工作台各自持有文稿缓冲**：同一个文件可以在不同工作台打开，未保存的草稿会分成几份。

## Consequences

`CreativeWorkbench` 仍有 400 多行，主要是给四个工作台传参数。读源码做断言的测试要写明模块文件名，移动代码时一起改。

## Verification

拆分前后的客户端在 jsdom 里跑同一组操作，覆盖四个工作台、三种宽度、保存与冲突、Agent 流式写入和随机点击，逐步比较 DOM、焦点、Store 与请求记录，结果一致。对照脚本没有入库。原有测试只改了读取的源码路径。
