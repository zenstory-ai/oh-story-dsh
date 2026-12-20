# Agent Note: 创作工作台按项目内容打开，作者可以随时收起

Status: implemented

## Problem

早期插件会无条件改变 DSH 会话布局。安装后，编码与问答工作区也会被压入工作台的 Chat 一列，并受到保存快捷键与文件链接处理的影响。

## Decision

[工作台打开规则](../../../../packages/dsh-plugin/src/client/workbench-presence.ts) 以会话工作区的创作文件、游戏项目和视频项目判断是否自动打开。作者的显式选择优先，按工作区保存在浏览器 `localStorage`，无法持久化时沿用当前会话状态。收起后可通过角落的入口再打开。NovelToGame 的随包游戏示例已经移除，见 [示例分发决策](../simplification/2026-11-05-stop-bundling-game-example.md)。

没有项目且没有显式打开时保留原生会话布局，工作台打开时才接管保存快捷键与创作文件链接。空白会话可在原生 `conversation.hero.frame` 显示欢迎引导，开关及其持久化见 [欢迎引导笔记](../bug-fix/2026-11-15-welcome-guide-config-and-skill-boundary.md)。

## Alternatives considered

`3e1631d` 曾给出专用 profile 的安装方式，以便按用途加载插件。`d8898c8` 在同一个 profile 内按项目决定布局，加上可持久收起的选择。

## Consequences

用户可以在同一宿主下交替处理创作及其他任务。未主动收起时，Agent 写出首个可识别的创作文件会触发工作台打开。默认布局依赖工作区请求，偏好随当前浏览器保存。

来源：`3e1631d`（专用 profile）、`d8898c8`（项目识别与打开偏好）、`ddb64a2`（移除随包示例）、`0bb6c02`（可关欢迎引导）、`332d8c9`（欢迎 Slot）。
