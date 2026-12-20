# Agent Note: DSH 持有运行时，创作工作台由原生插件扩展

Status: implemented

## Problem

早期 Oh Story Studio 让独立 Host 管理项目，并将 DSH 事件映射到自有产品协议与 SQLite 投影。接入 DSH Web 时，原生会话、工具权限和会话界面已经覆盖了这层的大部分职责。

## Decision

Cordis 插件 `@oh-story/dsh` 是仓库唯一的产品包。DSH 持有 Workspace、Session、历史、Agent、模型、凭据、工具权限及原生 Chat、Trajectory、Todo 和 Composer。固定上游 Skills 与 Roles 定义创作流程，插件实现项目文件树、编辑器、生产视图、预览与文件跟随。各表面的归属见 [架构文档](../../../../docs/ARCHITECTURE.md)。

Browser 通过 `shell.overlay` 把工作台挂进 `conversation.session` 的布局，保留原生 Chat 与 Composer。还通过 `conversation.hero.frame`、`plugins.bundle.config` 与 `tool.call.toolview` 注册欢迎引导、插件配置和工具卡片。`oh_story_production` 表达生产界面的意图，媒体脚本执行由 `oh_story_media_run` 承担。

## Alternatives considered

重建前的蓝图 ADR-001 选用 `AgentRuntimePort` 与独立产品协议，以便替换运行时并用 Fake 测试。`d2ecd03` 删除这套 Host、投影库和协议，将会话与工具行为交回 DSH。原 ADR 也记录了 Fork DSH Web 的升级冲突，以及自研 Agent 会重复实现 DSH 组合能力的成本。

## Consequences

取消、审批与历史沿用宿主行为。工作台的布局接点仍需随 DSH 升级验证，见 [客户端 DOM 契约](2026-12-13-client-dsh-dom-contract.md)。运行路径的收敛另见 [移除独立 SDK](../simplification/2026-08-19-remove-standalone-sdk-runtime.md)。

来源：`d2ecd033dc0353bbe99074466d26744dbd5f8cfc`（原生重建及被移除的蓝图）、`a79710d`（main 根提交）。
