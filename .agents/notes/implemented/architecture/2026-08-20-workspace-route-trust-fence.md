# Agent Note: 工作区路由继承宿主信任边界，按会话访问文件

Status: implemented

## Problem

工作台需要从浏览器读写作者的创作文件。即使请求来自已打开的工作台，文件范围仍须由 DSH 会话及执行环境确定，写入也要防止覆盖后来保存的版本。游戏预览还要隔离生成的页面。

## Decision

[工作区路由](../../../../packages/dsh-plugin/src/workspace-route.ts) 通过 `connection.fetch.register` 注册 `/api/oh-story/*`，继承 DSH Connection 对请求来源和身份的校验。插件自己的 `trustedHosts` 配置于 0.1.34 移除，宿主侧仍可使用 `client-connection.trustedHosts`。见 [0.1.34 适配笔记](../process/2026-12-18-sync-oh-story-0.13.3-drama-0.14.2-dsh-0.3.0.md)。

工作区文件路由由请求中的 `sessionId` 定位 DSH Agent，使用 Agent 的 `FileSystem` 与 sandbox 策略。子 Agent 会话及旁支会话没有编辑入口，回退产生的会话可像普通会话一样打开。可写文件受创作路径及扩展名约束，保存以 `replaceIfVersion` 校验读到的版本。游戏预览由 `webServer.register` 与 `webserver/request` 单独处理，按短时令牌和 CSP 约束访问。隔离和错误响应见 [路由演变笔记](2026-12-13-routes-preview-isolation-and-error-contract.md)。

## Alternatives considered

`a79710d` 曾在插件内逐段核查文件路径。`42ff167` 改用 Agent 的文件系统，让编辑器和 Agent 在不同文件系统后端下看到同一工作区。`8736381` 说明只测请求校验函数会漏掉路由挂接问题，于是把校验移到打包后的实际 HTTP 路径。

## Consequences

切换宿主后端时，文件权限跟随 Agent。挂载和隔离仍在打包冒烟的 [routes 场景](../../../../scripts/native-dsh-smoke/scenarios/routes.ts) 验证。

来源：`a79710d`（会话文件路由）、`8736381`（挂载后验证）、`42ff167`（DSH 文件系统及版本写入）、`e6b76f3`（游戏预览）、`332d8c9`（分离路由）、`cd8e508`（移除插件信任配置）。
