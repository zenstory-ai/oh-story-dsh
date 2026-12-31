# Agent Note: 浏览器端改用 DSH 送达的投影、配置与访问结论

Status: implemented

## Problem

浏览器端有几处自己推断或自己请求 DSH 已经能给出的状态：

- 短剧生产意图从 Chat 已加载的行里重放。Chat 只加载最近一段，较早的 `set_sequence`、`track_job` 掉出窗口后，镜头顺序与任务卡片就丢了。
- 欢迎引导开关走一个专用请求 `/api/oh-story/config`，再与设置表单、工作区响应、浏览器存储排优先级。
- 共享会话的观众也会挂载工作台，而它的每个请求都会被 DSH 拒绝。
- 工作台的对话框没有标成模态，关闭它的 Escape 会被 DSH 算作「连按两次停止」的第一下。
- DOM 契约账本只记着已放弃的 `0.3.0-rc.4` 的行号，没有检查能发现它过期。

## Decision

- **生产意图由 Host 投影给出**：[`production-projection.ts`](../../../../packages/dsh-plugin/src/production-projection.ts) 注册会话投影 `ohStoryProduction`，从完整事件日志折叠出成功的意图；`open_section` 与 `focus_target` 只对当前 Turn 有意义，在 `turn/start` 时丢弃。浏览器用 `useProjection` 读取，并记住已应用到哪个序号。
- **`welcomeGuide` 由 DSH 送达**：`apply(context, config)` 的 `config.welcomeGuide` 是 DSH 同步的可订阅引用，未送达前不显示引导。设置表单只负责写入；浏览器存储只在没有可写 profile 时记录选择。
- **只对所有者挂载工作台**：工作台、欢迎引导与插件设置放在 `remoteAccess.whenAccess("workspaceFiles/list", …)` 里。观众只有工具卡片，它们只用会话数据，以及 DSH 允许观众读取的后台任务列表。
- **契约类型由提供方声明**：`connection/reset`、`plugins.bundle.config`、`configForms` 等改为类型导入，对应包列入 `dsh.client.inject`。
- **Escape**：插件对话框带 `role="dialog"` 与 `aria-modal="true"`，DSH 据此跳过；非模态面板用 `onEscape` 在 `document` 上先处理并 `preventDefault`。
- **账本自检**：来源按 `dsh-hosts.json` 的线 id 记录文件，不记行号。`pnpm dsh:boundary` 在线不一致，或已安装的 DSH 包不再在该文件里写出该属性时失败。`pnpm verify` 因此先跑 `typecheck:hosts`，把另一条线的包装好。

## Alternatives considered

- **让 Chat 加载更早的行再重放**：要改变用户看到的对话，长会话代价随历史增长。
- **意图另存一份文件**：会话日志已经是权威来源，多一份就要处理不一致。
- **文件跟随也改用投影**：不做。它需要的是正在流出的参数，Chat 行里就有，见 [文件跟随读取 DSH 提供的会话数据](2026-08-21-file-following-reads-dsh-session-data.md)。
- **在观众页面显示只读工作台**：DSH 不向观众开放工作区文件，没有内容可显示。

## Consequences

- 投影保存每个任务的完整提示词，会话里登记的任务越多，投影越大。
- 投影用 zod 描述，Host 包因此多打包一份 zod。
- 账本检查只覆盖插件开发依赖里的 DSH 包；`ui-session-panel` 与 `ui-settings-account` 的两个冒烟专用项没有安装，仍靠打包冒烟发现变化。

## Verification

- `tests/production-projection.test.ts`、`tests/client-apply.test.ts`、`tests/welcome-guide.contract.test.tsx`、`tests/escape.test.tsx`、`tests/tool-cards.test.tsx`、`scripts/dsh-dom-literals.test.ts`。
- `pnpm typecheck:hosts` 对两条线编译同一份源码。
- `agent-mode-writing` 冒烟场景在 Turn 运行中连按两次 Escape 关闭工作台设置，章节仍须写完。
