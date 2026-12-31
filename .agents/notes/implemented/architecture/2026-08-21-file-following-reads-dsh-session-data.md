# Agent Note: 文件跟随读取 DSH 提供的会话数据

Status: implemented

## Problem

工具参数在 Agent 写文件前逐步到达，编辑器需要尽早显示目标路径和可用的预览。`42ff167` 曾在 Host 折叠会话事件，增加一份进行中调用投影。

## Decision

[文件跟随模块](../../../../packages/dsh-plugin/src/client/agent-follow.ts) 用 `useChat` 选择 DSH 提供的 `timeline` 和工具调用数据。[文件活动模块](../../../../packages/dsh-plugin/src/client/file-activity.ts) 解析流式参数与调用树，据此跟随创作文件。调用落定后重新通过 `/api/oh-story/workspace` 和 `/api/oh-story/file` 读取项目及落盘版本。用户尚未保存的编辑缓冲优先，外部变更通过冲突提示呈现。

## Alternatives considered

`42ff167` 的 Host 投影可以从事件日志看到进行中的调用，但会与 DSH 浏览器已有的数据并存。`bd04916` 删掉 Host 投影，并从 DSH 的客户端数据恢复流式预览。

## Consequences

文件跟随依赖宿主 Chat 的数据结构。`b9427d8` 将读取入口移到 `useChat`，之后的 [客户端选择器调整](2026-12-13-client-runtime-and-chat-selectors.md) 用具体字段比较文件活动，并从 Chat 行读取调用，不再依赖 `legacy.runningCalls`。

来源：`42ff167`（Host 投影）、`bd04916`（切换原生数据源）、`b9427d8`（切换到 `useChat`）、`332d8c9`（细化选择器）。
